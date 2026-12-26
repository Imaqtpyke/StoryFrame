import {
  AllowedShotType,
  BeatViewMode,
  GenerateStoryRequest,
  ObjectLedgerStatus,
  StoryBible,
  StoryBibleBeatLedgerEntry,
  StoryBibleCastMember,
  StoryBibleColorScriptEntry,
  StoryBibleHeroObject,
  StoryBibleLocation,
  StoryBibleObjectStatusEntry,
  StoryBiblePaletteAccent,
  StoryBibleProp,
  StoryBibleStateTransition,
  StoryBibleStyleVocabulary,
  VisualStyleFamily,
} from "../../types";
import { PlannedClipScene } from "../groundedCheckpoint";
import { stage0PrepareNarration } from "../stage0Prepare";
import {
  hasInvalidSplitEnding,
  isStandaloneDatePhrase,
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
  verifySceneBeatsJoinToNarration,
} from "../beatSplitting";
import {
  formatEntityDisplayName,
  isCartoonOrAnimatedStyle,
  normalizeUnicodeAndDashes,
} from "../textSanitizers";
import {
  applyMinimumStampBeatDurations,
  extractYearStampFromText,
  resolveYearStampTargets,
  resolveYearStampTypography,
  type YearStampBeatTarget,
  type YearStampMatch,
} from "./yearStampHelpers";
export {
  extractYearStampFromText,
  resolveYearStampTargets,
  resolveYearStampTypography,
  type YearStampBeatTarget,
  type YearStampMatch,
};
import {
  analyzeStoryAdaptation,
  isCosmicOrPlanetaryBeatText,
  isOrbitalOrCosmicLocationName,
  isOrbitalOrCosmicTextAppropriate,
  scoreLocationForText,
  selectSmartDynamicLocation,
  StoryAdaptationProfile,
} from "../storyAdapter";
import {
  cleanCompleteLock,
  CURVED_PROP_NAME_RE,
  CURVED_SHAPE_BANNED_RE,
  CUTOFF_TAIL_WORDS_RE,
  dropMalformedLockFragments,
  ensureArchetypeClauseFirst,
  ENVIRONMENTAL_PLURAL_LOCK_NOUNS,
  fixBrokenArticleLockGrammar,
  hasFiniteOrActionVerb,
  hasMalformedLockFragment,
  hasVerbEndingInIng,
  isCastLockMalformedOrIncomplete,
  isCutoffTailClause,
  NON_VERB_ING_WORDS,
  sanitizeCurvedPropShapeWords,
  SINGLE_WORD_WEARABLE_ALLOWLIST,
  TRAILING_DANGLING_PREP_ADJ_RE,
} from "./lockGrammar";
export {
  cleanCompleteLock,
  CURVED_PROP_NAME_RE,
  CURVED_SHAPE_BANNED_RE,
  CUTOFF_TAIL_WORDS_RE,
  dropMalformedLockFragments,
  ensureArchetypeClauseFirst,
  ENVIRONMENTAL_PLURAL_LOCK_NOUNS,
  fixBrokenArticleLockGrammar,
  hasFiniteOrActionVerb,
  hasMalformedLockFragment,
  hasVerbEndingInIng,
  isCastLockMalformedOrIncomplete,
  isCutoffTailClause,
  sanitizeCurvedPropShapeWords,
  SINGLE_WORD_WEARABLE_ALLOWLIST,
  TRAILING_DANGLING_PREP_ADJ_RE,
};

export function resolveTargetVideoDuration(req: GenerateStoryRequest): number | undefined {
  if (req.generationMode !== 'video') return undefined;
  return req.targetVideoDuration || (typeof req.durationSeconds === 'number' && req.durationSeconds <= 15 ? req.durationSeconds : 5);
}

export const NON_ACTOR_PROPER_NOUNS = new Set([
  'The', 'On', 'In', 'After', 'When', 'They', 'This', 'That', 'These', 'Those', 'Despite', 'During', 'Surrounded', 'However',
  'Massive', 'Healthy', 'Survival', 'Evolution', 'Beneath', 'Inside', 'Outside', 'Without', 'Across', 'Beyond', 'Under', 'Above',
  'Many', 'Most', 'Some', 'Every', 'Both', 'Each', 'Such', 'Here', 'There', 'Now', 'Then', 'Today',
  'Apollo', 'Saturn', 'Kennedy', 'Kennedy Space Center', 'Space', 'Center', 'Sea', 'Sea Of Tranquility',
  'Tranquility', 'Moon', 'Earth', 'Pacific', 'Pacific Ocean', 'Ocean', 'Argonne', 'France', 'French',
  'German', 'American', 'Australian', 'Australia', 'Western', 'Western Australia', 'Lewis', 'Croix', 'Guerre', 'World', 'War', 'History',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Eagle', 'Columbia', 'United', 'United States', 'States', 'Attic', 'Cosmic',
  'Mission', 'Module', 'Lunar', 'Command', 'Dr', 'St', 'Venice', 'Geneva',
  'Fahrenheit', 'Celsius', 'Kelvin', 'Rankine', 'Watts', 'Volts', 'Amps', 'Hertz',
  'Joules', 'Newtons', 'Pascals', 'PSI', 'Pounds', 'Ounces', 'Grams', 'Kilograms',
  'Meters', 'Kilometers', 'Feet', 'Inches', 'Miles', 'Gallons', 'Liters',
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
    /\b((?:nearly|about|roughly|over|almost)?\s*(?:(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:hundred|thousand|million)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty[-\s]?five|thirty|forty|fifty|two\s+hundred|hundred|thousand|\d{1,3}(?:,\d{3})+|\d{2,4})\s+(?:(?:American|French|German|Allied|Australian)\s+)?(?:soldiers|men|troops|astronauts|humans|people|emus?|birds?|miles|kilometers|minutes|hours|days|weeks|years|tins|crates|shells|rounds))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = qtyRegex.exec(s)) !== null) {
    const candidate = m[1].replace(/\s+/g, ' ').trim();
    if (/^(?:October|July|1918|1932|1969)\b/i.test(candidate)) continue;
    const trailing = s.slice(m.index + m[0].length, m.index + m[0].length + 18);
    if (/\b(?:miles|kilometers|km|feet|meters)\b/i.test(candidate) && /^\s*(?:per\s+(?:hour|second|minute)|an?\s+hour|\/\s*(?:h|hr|s|sec))\b/i.test(trailing)) {
      continue;
    }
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

  const CONCEPT_ACTOR_PHRASE_RE =
    /^(?:fermi\s+paradox|rare\s+earth|kintsugi|dark\s+forest|great\s+silence|butterfly\s+effect|mandela\s+effect|dunning\s+kruger|drake\s+equation|simulation\s+theory|occam'?s\s+razor|schrodinger'?s\s+cat|wood\s+wide\s+web|dancing\s+plague|toba\s+catastrophe)$/i;
  const CONCEPT_ACTOR_WORD_RE =
    /\b(?:paradox|theory|hypothesis|effect|principle|equation|philosophy|phenomenon|doctrine|concept|syndrome|fallacy|algorithm|theorem|law|fermi|kintsugi|mandela)\b/i;
  const isConceptOrTheoryActor = (raw: string): boolean => {
    const clean = raw.trim().replace(/[.,;:!?]+$/, '');
    if (!clean) return true;
    return CONCEPT_ACTOR_PHRASE_RE.test(clean) || CONCEPT_ACTOR_WORD_RE.test(clean);
  };

  const actorSet = new Set<string>();
  // 1. Multi-word person names
  const twoWordNames = s.match(/\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/g) || [];
  for (const name of twoWordNames) {
    const parts = name.split(/\s+/);
    if (
      !NON_ACTOR_PROPER_NOUNS.has(name) &&
      !parts.some((part) => NON_ACTOR_PROPER_NOUNS.has(part)) &&
      !isConceptOrTheoryActor(name)
    ) {
      actorSet.add(name);
    }
  }
  // 2. Standalone proper names or known cast/crew/flock groups (skip figurative "army of <animals/objects>")
  const sForGroupActors = s.replace(
    /\barmy\s+of\s+(?:[a-z-]+\s+){0,2}(?:squirrels?|crows?|birds?|pigeons?|geese|ducks?|cats?|mice|rats?|ants?|bees?|insects?|bugs?|bugs|dogs?|wolves?|emus?|animals?|creatures?|robots?|drones?|toys?|dolls?|books?|plants?|clouds?|shadows?)\b/gi,
    ' '
  );
  const groupMatches =
    sForGroupActors.match(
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
      if (!isSentenceStart && !NON_ACTOR_PROPER_NOUNS.has(cap) && !isConceptOrTheoryActor(cap)) {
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

  const plannedScenes: PlannedClipScene[] = [];

  if (isVideo) {
    // For video clips (especially 3s Google Flow cuts), cap spoken words per clip so TTS fits comfortably
    const maxWordsPerClip =
      targetClipSec <= 3
        ? 8
        : targetClipSec === 4
          ? 11
          : targetClipSec === 5
            ? 13
            : Math.max(8, Math.round(targetClipSec * 2.5));

    // Phrase-safe packing: split each sentence at real phrase boundaries first,
    // then pack consecutive phrases into balanced clips fitting targetClipSec.
    const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length;
    const minWordsPerClip = Math.max(4, Math.floor(maxWordsPerClip * 0.55));

    const packPhrasesIntoVideoClips = (sentence: string): string[] => {
      const totalWords = countWords(sentence);
      if (totalWords <= maxWordsPerClip) return [sentence];

      // Split on unspaced em/en dashes first (while preserving exact visible text)
      const dashParts = sentence
        .split(/(?<=\S)(?=[—–])|(?<=[—–])(?=\S)/)
        .reduce<string[]>((acc, chunk) => {
          const trimmed = chunk.trim();
          if (!trimmed) return acc;
          if (/^[—–]+$/.test(trimmed) && acc.length > 0) {
            acc[acc.length - 1] = `${acc[acc.length - 1]}${trimmed}`;
          } else {
            acc.push(trimmed);
          }
          return acc;
        }, []);

      // Also break before general contrast phrases ("instead of", "rather than") when not already after punctuation
      const refinedParts = (dashParts.length > 1 ? dashParts : [sentence]).flatMap((part) =>
        part
          .split(/\s+(?=(?:instead\s+of|rather\s+than)\b)/i)
          .map((p) => p.trim())
          .filter(Boolean)
      );

      // Build phrase units and avoid stranding short "X and Y" modifiers across a split when a later clause break exists
      const rawPhrases = refinedParts.flatMap((part) => splitSentenceIntoPhraseBeats(part));
      const phrases: string[] = [];
      for (const ph of rawPhrases) {
        const sub = ph.split(/\s+(?=and\s+\S+\s+\S+\s+\S+)/i).map((p) => p.trim()).filter(Boolean);
        // Merge a lone trailing "gas" onto the following "and electric heating" fragment so the coordinate pair stays together
        if (
          phrases.length > 0 &&
          sub.length >= 2 &&
          /^and\s+[a-z-]+\s+[a-z-]+$/i.test(sub[0])
        ) {
          phrases[phrases.length - 1] = `${phrases[phrases.length - 1]} ${sub[0]}`.trim();
          phrases.push(...sub.slice(1));
        } else {
          phrases.push(...sub);
        }
      }
      const splitLongSinglePhrase = (text: string): string[] => {
        const cap =
          targetClipSec <= 3
            ? Math.min(maxWordsPerClip, 8)
            : targetClipSec === 5
              ? Math.min(maxWordsPerClip, 13)
              : maxWordsPerClip;
        const words = text.trim().split(/\s+/).filter(Boolean);
        if (words.length <= cap) return [text.trim()];
        const mid = Math.floor(words.length / 2);
        let bestIdx = mid;
        let bestScore = Number.POSITIVE_INFINITY;
        const GOOD_PREPS = /^(?:in|with|from|across|into|on|at|to|over|under|through|against|beside|around|for|by|as|before|after|until|while|that|which|where|and|but)$/i;
        const HARD_STRAND_END_RE = /^(?:a|an|the|of|to|in|on|at|for|with|from|into|onto|by|as|his|her|its|their|our|my|your)$/i;
        for (let k = Math.max(2, words.length - cap); k <= Math.min(cap, words.length - 2); k++) {
          const left = words.slice(0, k).join(' ');
          const right = words.slice(k).join(' ');
          const lastWordClean = (words[k - 1] || '').replace(/[^a-z0-9'-]/gi, '').toLowerCase();
          const prevRaw = (words[k - 1] || '').replace(/[^a-z0-9.]/gi, '');
          const nextRaw = (words[k] || '').replace(/[^a-z0-9]/gi, '');
          let score = Math.abs(k - mid) * 2;
          if (/^\d{4}$/.test(nextRaw) && (/^(?:model|series|type|mark|mk|version|ver|no\.?|number|num|code|unit)$/i.test(prevRaw) || (/^[A-Z]{2,6}$/.test(prevRaw) && !/^(?:IN|ON|AT|BY|OF|TO|AS|FROM|INTO|NEAR|OVER|PAST|YEAR|THE|AND|BUT|FOR|NOR|YET|SO)$/.test(prevRaw)))) {
            score += 300;
          } else if (HARD_STRAND_END_RE.test(lastWordClean)) {
            score += 260;
          } else if (hasInvalidSplitEnding(left, right).invalid) {
            score += 120;
          }
          if (GOOD_PREPS.test(words[k])) score -= 10;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = k;
          }
        }
        return [
          ...splitLongSinglePhrase(words.slice(0, bestIdx).join(' ')),
          ...splitLongSinglePhrase(words.slice(bestIdx).join(' ')),
        ];
      };

      if (phrases.length <= 1) return splitLongSinglePhrase(sentence);

      // Balanced DP over phrase indices so every cut prefers real punctuation & clause boundaries
      const n = phrases.length;
      const targetWords = Math.max(minWordsPerClip, Math.round(maxWordsPerClip * 0.85));
      const dp: number[] = new Array(n + 1).fill(Number.POSITIVE_INFINITY);
      const nextIdx: number[] = new Array(n + 1).fill(n);
      dp[n] = 0;

      const ATTACHMENT_HEAD_RE =
        /^(?:of|to|for|with|from|at|in|on|by|as|called|named|known|designed|built|made|used|into|across|between)\b/i;
      const CLAUSE_CONJ_RE =
        /^(?:but|so|yet|while|when|before|after|because|which|who|although|though|however)\b/i;
      const MANNER_ADVERB_HEAD_RE = /^[a-z]{4,}ly\b/i;

      const hardMaxWords = targetClipSec <= 3 ? 8 : maxWordsPerClip + 3;
      for (let i = n - 1; i >= 0; i--) {
        let words = 0;
        for (let j = i + 1; j <= n; j++) {
          words += countWords(phrases[j - 1]);
          if (j > i + 1 && words > hardMaxWords) break;
          let cost = Math.pow(words - targetWords, 2);
          if (words > maxWordsPerClip) {
            cost += (words - maxWordsPerClip) * (targetClipSec <= 3 ? 300 : 45);
          }
          if (j < n && words < minWordsPerClip) {
            cost += (minWordsPerClip - words) * 28;
          }
          if (j === n && n > 1 && words < 4) {
            cost += 120;
          }
          if (j < n) {
            const lastText = phrases[j - 1].trim();
            const nextText = phrases[j].trim();
            const endsStrongPunct = /[;:—–]["'”’)\]]*$/.test(lastText);
            const endsComma = /,["'”’)\]]*$/.test(lastText);
            if (endsStrongPunct) {
              cost -= 36;
            } else if (endsComma) {
              cost -= 22;
            } else {
              if (hasInvalidSplitEnding(lastText, nextText).invalid) {
                cost += 180;
              }
              if (ATTACHMENT_HEAD_RE.test(nextText)) {
                cost += 80;
              }
              if (MANNER_ADVERB_HEAD_RE.test(nextText)) {
                cost += 80;
              }
              if (CLAUSE_CONJ_RE.test(nextText)) {
                cost -= 10;
              } else if (/^and\b/i.test(nextText)) {
                // Only slightly avoid splitting mid-noun-phrase "gas | and electric heating"
                cost += 18;
              }
            }
          }
          const total = cost + dp[j];
          if (total < dp[i]) {
            dp[i] = total;
            nextIdx[i] = j;
          }
        }
      }

      const packed: string[] = [];
      let cursor = 0;
      while (cursor < n) {
        const end = nextIdx[cursor];
        let joined = phrases[cursor];
        for (let k = cursor + 1; k < end; k++) {
          const prevEndsDash = /[—–]$/.test(joined.trim());
          joined = prevEndsDash ? `${joined.trim()}${phrases[k].trim()}` : `${joined.trim()} ${phrases[k].trim()}`;
        }
        const cleanedJoined = joined.replace(/\s+/g, ' ').trim();
        packed.push(...splitLongSinglePhrase(cleanedJoined));
        cursor = end;
      }
      return packed.filter(Boolean);
    };

    const mergeTinyFragmentsInSentence = (rawClips: string[]): string[] => {
      const merged: string[] = [];
      const hardMaxMerge =
        targetClipSec <= 3 ? 8 : targetClipSec === 5 ? 13 : maxWordsPerClip + 3;
      for (const clip of rawClips) {
        const cw = countWords(clip);
        if (merged.length > 0 && cw <= 3) {
          const prev = merged[merged.length - 1];
          const prevEndsSentence = /[.!?]["'”’)\]]*$/.test(prev.trim());
          const pw = countWords(prev);
          if (!prevEndsSentence && pw + cw <= hardMaxMerge) {
            merged[merged.length - 1] = `${prev} ${clip}`.trim();
            continue;
          }
        }
        merged.push(clip);
      }
      return merged;
    };

    // Group video clips by sentence so each Scene holds Beat 1, Beat 2, Beat 3... like Text-to-Image
    sentences.forEach((sentence, sIdx) => {
      const sentenceClips = mergeTinyFragmentsInSentence(packPhrasesIntoVideoClips(sentence));
      if (sentenceClips.length === 0) return;
      const beats = sentenceClips.map((line, bIdx) => ({
        beatIndex: bIdx + 1,
        textSpan: line,
        estimatedSeconds: targetClipSec,
      }));
      plannedScenes.push({
        index: sIdx + 1,
        narratorLine: sentence.trim(),
        estimatedSeconds: beats.length * targetClipSec,
        beats,
      });
    });
  } else {
    // Text to Image: each sentence is 1 scene, unless a mega-sentence (e.g. single-sentence multi-clause explainer)
    // spans 26+ words across distinct causal/participial/comma clauses that belong in separate scenes.
    const splitLongMultiClauseSentenceForScenes = (sent: string, totalSentences: number): string[] => {
      const words = sent.split(/\s+/).filter(Boolean);
      const minThreshold = totalSentences === 1 ? 24 : 42;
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

const STYLE_DEFINING_CAST_TRAIT_RE =
  /\b(decaying|rotting|decomposing|skeletal|corpse-like|mechanical|clockwork|robot|cybernetic|wooden|clay|stick-figure|translucent|stitched)\b/i;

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

const CAST_DEMOGRAPHIC_ANCHOR_RE =
  /\b(?:woman|women|man|men|girl|girls|boy|boys|female|male|lady|ladies|gentleman|child|children|teen(?:ager)?|elderly|older|young|year[-\s]?old|human\s+figure|figure|astronaut|pilot|officer|soldier|knight|sailor|farmer|detective|doctor|scientist|baker|clockmaker|tailor|chef|keeper|botanist\s+(?:woman|man)|robot|android|automaton|cyborg)\b/i;

const COLLECTIVE_OR_NONHUMAN_CAST_RE =
  /\b(?:soldiers?|crowds?|pedestrians?|collectors?|neighbors?|tourists?|people|commuters?|villagers?|guards?|crew|workers?|musicians?|audience|spectators?|researchers?|barons?|warriors?|citizens?|travelers?|visitors?|robot|android|automaton|cyborg|voyager|probe|spacecraft|ghost|phantom|shadow|monster|creature|specter|skeleton)\b/i;

const GARMENT_COLOR_OR_SHADE_RE =
  /\b(?:olive|moss(?:y)?|green|emerald|sage|forest|jade|blue|navy|slate|cobalt|azure|cyan|teal|indigo|red|crimson|scarlet|maroon|ruby|burgundy|brown|tan|khaki|beige|cream|ivory|white|off-white|black|ebony|jet|charcoal|gray|grey|dark|light|pale|faded|yellow|amber|ochre|gold|golden|orange|rust|russet|purple|violet|lavender|muddy|mud-streaked|stained|earth(?:en)?|earth-toned|soot-stained|ash|walnut|mahogany|tattered)\b/i;

export function enrichCastDemographicAndGarmentColors(
  lock: string | undefined,
  member: Pick<StoryBibleCastMember, 'name' | 'role' | 'visualLock' | 'shortLock'>,
  fullNarration = '',
  bible?: Pick<StoryBible, 'worldStyle' | 'colorPalette' | 'styleFamily'> & { cast?: StoryBibleCastMember[] },
  maxWords = 15
): string {
  const raw = (lock || '').trim();
  if (!raw) return '';
  if (COLLECTIVE_OR_NONHUMAN_CAST_RE.test(`${member.name || ''} ${member.role || ''} ${member.visualLock || ''}`)) {
    return raw;
  }

  let out = raw;
  const isMono = bible ? isMonochromeWorldStyle(bible) : false;

  if (!isMono) {
    const paletteLow = `${bible?.colorPalette || ''} ${bible?.worldStyle || ''}`.toLowerCase();
    const apronColor = /\bolive\b/.test(paletteLow)
      ? 'olive'
      : /\b(?:brown|tan|earth)\b/.test(paletteLow)
        ? 'tan'
        : 'olive';
    const sweaterColor = /\bcharcoal\b/.test(paletteLow)
      ? 'charcoal'
      : /\b(?:moss|forest\s+green|deep\s+(?:forest\s+)?green)\b/.test(paletteLow)
        ? 'moss-green'
        : 'charcoal';
    const shirtColor = /\b(?:cream|ivory|white)\b/.test(paletteLow) ? 'cream' : 'faded grey';
    const coatColor = /\bnavy\b/.test(paletteLow) ? 'navy' : 'dark brown';

    const garmentRules: Array<{ rx: RegExp; colorFor: (matched: string) => string }> = [
      { rx: /\b(?:thick\s+|worn\s+|heavy\s+)?canvas\s+apron\b|\bapron\b/gi, colorFor: () => apronColor },
      { rx: /\b(?:wool|knit|cable-knit)\s+sweater\b|\bsweater\b|\bcardigan\b/gi, colorFor: () => sweaterColor },
      { rx: /\b(?:cotton|linen|flannel)\s+shirt\b|\bshirt\b|\bblouse\b/gi, colorFor: () => shirtColor },
      { rx: /\b(?:trench\s+coat|overcoat|wool\s+coat|coat|jacket)\b/gi, colorFor: () => coatColor },
      { rx: /\b(?:work\s+)?trousers\b|\bpants\b|\bjeans\b/gi, colorFor: () => 'dark' },
      { rx: /\bhoodie\b/gi, colorFor: () => 'dark grey' },
      { rx: /\b(?:tunic|dress|vest)\b/gi, colorFor: () => 'muted brown' },
    ];

    for (const rule of garmentRules) {
      out = out.replace(rule.rx, (matched, offset: number, full: string) => {
        const beforeSlice = full.slice(Math.max(0, offset - 34), offset);
        const sameClauseSlice = beforeSlice.split(/[,;]/).pop() || '';
        const priorTokens = sameClauseSlice
          .split(/\s+/)
          .filter(Boolean)
          .slice(-3)
          .join(' ');
        if (GARMENT_COLOR_OR_SHADE_RE.test(priorTokens) || GARMENT_COLOR_OR_SHADE_RE.test(matched)) {
          return matched;
        }
        const chosenColor = rule.colorFor(matched);
        if (/\b(?:dark|charcoal|olive|brown|tan|moss|grey|gray|cream)\b/i.test(chosenColor) && new RegExp(`\\b${chosenColor}\\b`, 'i').test(sameClauseSlice)) {
          return matched;
        }
        const loweredMatch = matched.charAt(0).toLowerCase() + matched.slice(1);
        return `${chosenColor} ${loweredMatch}`;
      });
    }
  }

  if (!CAST_DEMOGRAPHIC_ANCHOR_RE.test(out)) {
    const selfText = `${member.visualLock || ''} ${member.shortLock || ''} ${member.name || ''}`;
    const singularCastCount = (bible?.cast || []).filter(
      (c) => !COLLECTIVE_OR_NONHUMAN_CAST_RE.test(`${c.name || ''} ${c.role || ''}`)
    ).length;
    const clueText = singularCastCount <= 1 ? `${selfText} ${fullNarration}` : selfText;
    const hasFemale = /\b(?:woman|girl|female|lady|she|her|hers|mother|sister|daughter|wife|queen|maya|clara|elena)\b/i.test(clueText);
    const hasMale = /\b(?:man|boy|male|gentleman|he|him|his|father|brother|son|husband|king|elias|arthur|silas)\b/i.test(clueText);
    if (hasFemale && !hasMale) {
      const agePrefix = /\belderly\b/i.test(selfText)
        ? 'elderly woman'
        : /\byoung\b/i.test(selfText)
          ? 'young woman'
          : 'woman';
      out = `${agePrefix}, ${out}`;
    } else if (hasMale && !hasFemale) {
      const agePrefix = /\belderly\b/i.test(selfText)
        ? 'elderly man'
        : /\byoung\b/i.test(selfText)
          ? 'young man'
          : 'man';
      out = `${agePrefix}, ${out}`;
    }
  }

  return deduplicateLockClauses(cleanCompleteLock(sanitizePoseNeutralLock(out, maxWords), maxWords));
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
    .replace(/\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/gi, '$1')
    .replace(/\b([a-z]{3,}),\s+\1\b/gi, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .replace(/(?:^|[.;]\s*)(?:he|she|they)\s+(?:with|in|on|at|from)\s+(?:a|an|the)?\s*/gi, ', ')
    .replace(/\b(?:he|she|they)\s+with\b/gi, '')
    .replace(/^(?:and|or|with|of)\s+/i, '')
    .replace(/^(?:is|are)\s*,\s*/i, '')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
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
  if (/\b(?:trench\s+coat|space\s*suit|pressure\s+suit|jumpsuit|hoodie|coat|jacket|tunic|apron|shirt|sweater|suit)\b/.test(clauseLower)) return 'garment';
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
    { key: 'hoodie', rx: /\bhoodie\b/ },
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
      const SPECIFIC_SHADE_RX = /\b(?:navy|charcoal|crimson|burgundy|emerald|olive|khaki|slate|indigo|amber|cobalt|ivory|cream|maroon|forest|ochre|teal|bronze|mahogany)\b/i;
      const shouldReplace =
        cl.length > kept[existingIdx].length + 2 ||
        (cl.length >= kept[existingIdx].length && SPECIFIC_SHADE_RX.test(cl) && !SPECIFIC_SHADE_RX.test(kept[existingIdx]));
      if (shouldReplace) {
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
    // Strip LLM meta-commentary prefixes (e.g., "as this is an exterior, the pond floor is...")
    .replace(/\b(?:as|since|because)\s+this\s+is\s+(?:an?\s+)?(?:exterior|interior)(?:\s+(?:location|setting|scene|space))?[,:\s]*/gi, '')
    .replace(/\b(?:not\s+applicable|n\/a\s*[-:]?)\s*(?:for\s+(?:an?\s+)?(?:exterior|interior))?[,:\s]*/gi, '')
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
      /\b(?:under|in|beneath|by|with|illuminated\s+by|reflecting)\s+(?:an?|the)?\s*(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|abyssal|cyan|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit|pale|muted|yellowed|diffuse|ghost[-\s]?white|ghostly)?\s*(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light(?!\s+(?:blue|gr[ae]y|brown|green|red|yellow|pink|purple|orange|tan|beige|wood|oak|pine|olive|cyan|teal|lavender|cream|ivory|toned|colored|coloured|weight|bulb|bulbs|fixture|fixtures|switch|switches)\b)|glow|hue|flashes?|pulse|rays?|beams?|sky|skies|daylight|sunlight|moonlight|bioluminescence)\b[^,.]*/gi,
      ''
    )
    .replace(
      /\b(?:flat|harsh|soft|warm|cold|cool|dim|bright|directional|amber|golden|blue|overcast|clearing|intermittent|rhythmic|bioluminescent|moonlit|yellowed|diffuse|ghost[-\s]?white|ghostly|muted)\s+(?:beam\s+|lantern\s+|amber\s+|blue\s+|gray\s+|grey\s+)?(?:lighting|light(?!\s+(?:blue|gr[ae]y|brown|green|red|yellow|pink|purple|orange|tan|beige|wood|oak|pine|olive|cyan|teal|lavender|cream|ivory|toned|colored|coloured|weight|bulb|bulbs|fixture|fixtures|switch|switches)\b)|glow|hue|flashes?|sky|skies|daylight|sunlight|moonlight|shadows?)\b(?:\s+on\s+[a-z]+)?/gi,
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
    .replace(/,\s*(?:light|glow|glare|brightness|lighting)\s*(?=[,.;!?]|$)/gi, '')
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

export const ARGUMENT_WORDING_RE =
  /\b(?:proving|confirming|showing\s+that|demonstrating|signifies|signifying|highlights|highlighting|emphasizing|emphasizes)\b/i;

const LIGHTING_HIGHLIGHTS_MODIFIER_RE =
  /\b(?:cyan|blue|cold|cool|warm|amber|golden|gold|white|pale|soft|harsh|rim|specular|overhead|cel-shaded|subtle|bright|sharp|crisp|dramatic|geometric|angled|linear|luminous|vivid|intense|clean|faint|edge|surface|silver|crimson|red|green|yellow|orange|violet|pink|diffuse|directional|neon|frame|frames|brass|metal|metallic|glass|chrome|hair|eye|cheek|skin|wood|marble|stone|leather|fabric|velvet|silk|satin|matte|brushed|polished|charcoal|water|mahogany|carved)\s+highlights\b/gi;

export function maskLightingHighlightsNoun(text: string): string {
  return (text || '')
    .replace(/\bunder\s+[^,.]{1,55}\bhighlights\b/gi, (m) => m.replace(/\bhighlights\b/gi, 'lighting_accent'))
    .replace(LIGHTING_HIGHLIGHTS_MODIFIER_RE, (m) => m.replace(/\bhighlights\b/gi, 'lighting_accent'));
}

export function hasArgumentWording(text: string): boolean {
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

export const ALWAYS_EXTERIOR_LOC_NAME_RE =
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
    /\b(?:interior|inside|internal|cross[-\s]?section|cutaway|alcove|recess|niche|room|bedroom|living\s+room|dining\s+room|bathroom|restroom|hallway|foyer|closet|pantry|nursery|laundry\s+room|playroom|den|parlor|convenience\s+store|grocery\s+store|supermarket|diner|cafe|restaurant|bakery|cabin|cockpit|attic|hall|carriage|compartment|waiting\s+room|shop\s+interior|store\s+interior|trailer|tent|bunker|laboratory|vault|chamber|cellar|basement|study|office|library|kitchen|workshop|warehouse|corridor|tunnel|cave|(?:subway|underground|metro)\s+(?:platform|station|tunnel))\b/i.test(
      name
    )
  ) {
    return 'interior';
  }
  return 'exterior';
}

export function harmonizeLocationMaterials(loc: StoryBibleLocation): StoryBibleLocation {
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

export function isCabinOrInteriorActionText(text: string): boolean {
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

export function extractNamedShortCodes(fullNarration: string): string[] {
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

export function stripUnlistedWearableAccessories(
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


const DANGLING_PREP_CONJ_RE =
  /\b(?:a|an|the|and|or|but|in|on|at|with|of|to|from|by|into|onto|toward|towards|for|as|around|against|beneath|beside|between|behind|near|upon|his|her|their|its)\s*$/i;

const BROKEN_INTERNAL_CLAUSE_RE =
  /\b(?:in|on|at|with|by|from|to|for|into|onto|around|against|under|beneath|beside|upon)\s+(?:a|an|the|his|her|their|its)(?:\s+[a-z-]+){0,3}\s*$/i;

const BROKEN_INTERNAL_UNDER_ADJ_RE =
  /\b(?:under|beneath)\s+(?:(?:a|an|the|his|her|their|its)\s+)?(?:[a-z-]+\s+){0,2}(?:bright|dark|dim|faint|pale|cold|warm|soft|harsh|flat|sharp|stark|diffuse|spectral|glowing|flickering|shimmering|fading|dying|intense|vibrant|hazy|muted|dull|overcast|clear|golden|amber|neutral)\s*$/i;

const DANGLING_ADJ_OF_NOUN_RE =
  /^(?:the|a|an)\s+(?:[a-z-]+,\s*)*(?:faint|distant|soft|low|muffled|spectral|pale|cold|muddy|heavy)\s+of\b/i;

const BARE_PREP_DET_END_RE =
  /\b(?:in|on|at|with|by|from|to|for|into|onto|around|against|under|beneath|beside|upon)\s+(?:a|an|the|his|her|their|its)\s*$/i;

function endsWithCutoffTailWord(seg: string): boolean {
  return isCutoffTailClause(seg);
}

function isValidNounPhraseContinuation(nextSeg: string | undefined): boolean {
  const s = (nextSeg || '').replace(/[.!?]+$/, '').trim();
  if (!s || !/[a-z]{2,}/i.test(s)) return false;
  if (
    /^(?:and|or|but|while|when|where|as|with|in|on|at|from|to|by|for|into|onto|around|against|under|over|through|across|the|a|an|his|her|their|its|he|she|they|it|there|here|foreground|midground|background|gazing|looking|staring|peering|facing|angled|standing|sitting|seated|kneeling|crouching|leaning|holding|gripping|grasping|clutching|carrying|extending|reaching|pointing|walking|running|moving|casting|framing|showing|illuminating|reflecting|hovering|floating|drifting|waiting|watching|pressing|turning|stepping|opening|closing|raising|lowering|tilting)\b/i.test(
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
    const hasUnderAdjCutoff = BROKEN_INTERNAL_UNDER_ADJ_RE.test(s);
    const hasBrokenPrepClause =
      hasTrailingBareDet || hasUnderAdjCutoff || (BROKEN_INTERNAL_CLAUSE_RE.test(s) && endsWithCutoffTailWord(s));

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
      const stripped = (hasUnderAdjCutoff
        ? s.replace(BROKEN_INTERNAL_UNDER_ADJ_RE, '')
        : s.replace(BROKEN_INTERNAL_CLAUSE_RE, '')
      ).trim();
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
  out = out.replace(
    /,\s*(?:maintained|kept|left|framed|bathed|lit|wrapped|held|set|arranged|dressed|rendered)\s+(?:in|on|at|with|under|by)\s+(?:a|an|the)\s+(?:[a-z-]+\s*,\s*)+(?:clean|bright|sterile|dark|pale|cold|warm|soft|harsh|empty|quiet|dim|sharp|wide|narrow|tall|small|large|heavy|thin|thick|smooth|rough|still|calm|crisp|stark|faint|muted|dull|clear|fresh|dusty|open|closed)\s*\.?$/i,
    ''
  ).trim();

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
  if (/\b(?:occupies|fills|spans|anchors)\s+the\s+(?:of|with|in|at|on|under|from|by)\b/i.test(s)) return true;
  if (/\bcreating\s+a\s+(?:solid|dense|large|small|dark|bright|heavy|thin|thick|sharp|deep|wide|narrow)\s*[.!?]*$/i.test(s)) return true;
  if (/\b(?:in|into|through|across|amid|around)\s+the\s+(?:vast|dark|empty|deep|cold|wide|silent|dense)\s+(?:He|She|They|It|The|A|An)\b/.test(s)) return true;
  if (/\b(?:in|into|through|across|amid|around|from|to)\s+the\s+[a-z]+\s+The\s+[a-z]/.test(s)) return true;
  if (/\b(?:focusing\s+on|gazing\s+at|toward|towards)\s+The\s+[a-z]/.test(s)) return true;
  if (/\b(?:foreground|midground|background)\s+(?:left|right|center),\s+(?:He|She|They)\s+[a-z]/.test(s)) return true;
  if (/\b(?:in|into|of|for|despite|amid|with)\s+(?:a|an|the)\s+(?:rich|clear|bright|dark|pale|soft|warm|cold|deep|vast|harsh|heavy|quiet|still|sharp|dense|crisp|thick|thin|brilliant|glowing|golden|silver|grey|gray|green|blue|red|white|black)\s*[.!?]*$/i.test(s)) return true;
  if (/\bwith\s+(?:brilliant|vibrant|soft|warm|cold|dark|bright|pale|deep|harsh|heavy|golden|glowing|flickering),\s+[a-z]/i.test(s)) return true;
  if (/\b(?:rigid|cozy|soft|warm|cold|dark|bright|smooth|sharp|dense|heavy|pale|hollow|blank|empty),\s+(?:of|with|in|on|at|to|from)\b/i.test(s)) return true;
  if (/\bpositioned\s+in\s+the\s+[A-Z]/.test(s)) return true;
  if (/\b(?:gazing\s+at|towards?|toward|background|foreground|midground)\s+The\s+[a-z]/.test(s)) return true;
  if (/\bmaintains?\s+(?:a|an)\s+[a-z]+-[a-z]+\s*[.!?]*$/i.test(s)) return true;
  if (/\bthe\s+focusing\s+on\b/i.test(s)) return true;
  if (/,\s*visually\s*[.!?]*$/i.test(s)) return true;
  if (/\bbehind\s+(?:him|her|them)\s+distance\s*[.!?]*$/i.test(s)) return true;
  if (/\bwearing\s+(?:a|an|the)\s+(?:dark|light|pale|bright|deep|heavy|worn|old|red|blue|green|black|white|gray|grey|brown),\s/i.test(s)) return true;
  if (/\b([A-Z][a-z]{2,})\s+facing\s+the\s+\1\b/.test(s)) return true;
  // Detect bare lock-fragment sentence with no verb (e.g. "pale skin, salt-and-pepper hair, glasses, green vest, white shirt.")
  if (
    /^(?:pale|fair|tan|olive|dark|brown|aged|\d+-year-old)\s+(?:skin|male|female|man|woman)\b/i.test(s) &&
    s.split(',').length >= 3 &&
    !/\b(?:is|are|was|were|stands?|standing|sits?|sitting|floats?|floating|drifts?|drifting|holds?|holding|looks?|looking|gazes?|gazing|peers?|peering|watches?|watching|walks?|walking|reaches?|reaching|wears?|wearing)\b/i.test(s)
  ) {
    return true;
  }
  const sansPunct = s.replace(/[.!?]+$/, '').trim();
  if (DANGLING_PREP_CONJ_RE.test(sansPunct)) return true;
  if (TRAILING_DANGLING_PREP_ADJ_RE.test(s)) return true;
  if (isCutoffTailClause(sansPunct)) return true;
  if (/\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*(?:faint|distant|soft|pale|cold|muddy|heavy)\s+of\b/i.test(s)) return true;
  if (/\b(?:for|of|into|toward|from|behind)\s+(?:a|an|the)\s+(?:unheard|unchanging|unseen|unmoving|unspoken|unanswered)\s*[.!?]*$/i.test(s)) return true;
  if (/\b(?:the|a|an)\s+[a-z-]+,\s+(?:unchanging|unseen|unmoving|unheard|motionless|static)\s*[.!?]*$/i.test(s)) return true;
  if (/\bwhile\s+(?:the|a|an)\s+(?:[a-z-]+\s+){1,4}(?:lighting|light|glow|shadows?|atmosphere|mist|fog|rain|darkness)\s*[.!?]*$/i.test(s)) return true;
  if (/\bto\s+(?:ripples|strains|sags|vibrates|surges)\b/i.test(s)) return true;
  const segs = s.split(',').map((seg) => seg.trim());
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg) continue;
    const isBrokenSeg =
      BARE_PREP_DET_END_RE.test(seg) ||
      BROKEN_INTERNAL_UNDER_ADJ_RE.test(seg) ||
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

export function clampStyleTag(rawTag: string | undefined, fallbackWorldStyle: string): string {
  const source = normalizeUnicodeAndDashes(String(rawTag || fallbackWorldStyle || 'Cohesive visual storytelling'));
  const isRetroLowPolyStyle = /\b(?:playstation\s*1?|ps1|psx|n64|low[-\s]?poly|voxel|retro\s+3d|pixel\s+art)\b/i.test(source);
  let cleaned = source
    .replace(/\s*--ar\s+[0-9:]+/gi, '')
    .replace(/\s*\b(?:focusing on|tactile textures of)\b[^.]*/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+(?:[a-z0-9-]+-heavy\s+)?(?:(?:blocky|rectangular|prismatic|jagged)\s+)?geometry\b(?=\s*(?:[,.;]|$))/gi, '');
  if (!isRetroLowPolyStyle) {
    cleaned = cleaned.replace(/\b(?:blocky|rectangular|prismatic|jagged)\b,?\s*/gi, '');
  }
  cleaned = cleaned
    .replace(/,?\s*\bgeometry\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of)\s+[a-z0-9]+-(?:heavy|shaded|textured|styled|resolution|detail)\s*$/gi, '')
    .replace(/,?\s*\b(?:with|and|featuring|of|in|on)\s*$/gi, '')
    .replace(/[.]+$/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/^,\s*|\s*,$/g, '')
    .trim();
  // Preserve explicit "PlayStation 1" / "PS1" era token even if source clause ordering is tight
  const ps1Match = source.match(/\b(PlayStation\s*1|PS1|PSX|N64)\b/i);
  const ensureVersionToken = (val: string): string => {
    if (!ps1Match) return val;
    if (/\b(?:PlayStation\s*1|PS1|PSX|N64)\b/i.test(val)) return val;
    if (/\bPlayStation\b/i.test(val)) {
      return val.replace(/\bPlayStation\b/i, ps1Match[1]);
    }
    return val;
  };
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 12) return ensureVersionToken(words.join(' '));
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
    return ensureVersionToken(kept.join(', ').replace(/[,;:]+$/, '').trim());
  }
  return ensureVersionToken(cleaned);
}

export const INTERIOR_EXTERIOR_NOISE_RE =
  /\b(?:four\s+spindly\s+(?:landing\s+)?legs?|spindly\s+(?:landing\s+)?legs?|landing\s+legs?|landing\s+struts?|tall\s+rocket\s+body|vertical\s+white\s+hull|exterior\s+heat\s+shield|star[-\s]?filled\s+void)\b/gi;

export function sanitizeInteriorLockText(rawLock: string | undefined): string | undefined {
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

export function normalizePaletteWithAccents(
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

export function deriveSignatureFromCast(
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
  const narrationForMilitaryCheck = fullNarrationText
    .replace(
      /\bmilitary\s+(?:communications?|satellites?|history|technology|grade|time|background|spending|intelligence\s+agenc(?:y|ies)|contract(?:s|ors?)?)\b/gi,
      ' '
    )
    .replace(
      /\barmy\s+of\s+(?:[a-z-]+\s+){0,2}(?:squirrels?|crows?|birds?|pigeons?|geese|ducks?|cats?|mice|rats?|ants?|bees?|insects?|bugs?|dogs?|wolves?|emus?|animals?|creatures?|robots?|drones?|toys?|dolls?|books?|plants?|clouds?|shadows?|volunteers?|tourists?|fans?|kids?|children|ants|spiders?|crabs?|frogs?|fish|penguins?)\b/gi,
      ' '
    );
  const hasPluralSoldierGroup = cast.some((c) =>
    /\b(?:soldiers|troops|squad|platoon|company|ranks|infantry|gunners)\b/i.test(`${c.id} ${c.name} ${c.role}`)
  );
  const hasMilitaryNarrationContext =
    /\b(?:soldiers?|military|army|troops?|battalion|regiment|platoon|infantry|artillery|gunners?|war(?:fare)?|battle|trench(?:es)?|frontline|commander|general|major|officer|rifles?|muskets?|barons?|knights?)\b/i.test(
      narrationForMilitaryCheck
    );
  if (
    (/\b(?:soldiers?|military|army|troops?)\b/i.test(narrationForMilitaryCheck) ||
      (/\b(?:thousands|hundreds)\s+of\s+(?:soldiers?|troops?|men|fighters?|warriors?)\b/i.test(narrationForMilitaryCheck)) ||
      (hasMilitaryNarrationContext && /\b(?:thousands|hundreds|men|in\s+some\s+areas)\b/i.test(narrationForMilitaryCheck))) &&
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
  const isEmuContext =
    /\b(?:emus?|flightless\s+birds?)\b/i.test(fullNarrationText) ||
    cast.some((c) => /\b(?:emu|ostrich|flightless)\b/i.test(`${c.name} ${c.role} ${c.visualLock}`));
  if (
    isEmuContext &&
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
  /\b(?:tea\s*cup|cup|mug|saucer|teapot|kettle|furniture|chair|table|desk|sofa|couch|clipboard|folder|folders|manila|envelope|map|note|slip|bag|satchel|case|suitcase|parachute|backpack|money|cash|banknote|weapon|gun|radio|lantern|scroll|bottle|box|helmet|watch|ring|tablet|screen|spreadsheet|briefcase|chart|board|graph|broom|key|acorn|nuts?|book|paper|pen|pencil|lever|switch|door|knob|handle|tool|wrench|edges?|smartphone|phone|camera|flashlight|torch|lighter)\b/i;

export function stripBareTraitNounsFromLock(value: string): string {
  const bareNounRe = /^(?:hair|eyes?|skin|nose|mouth|face|eyebrows?|ears?|lips?|chin|jaw|neck|hands?|feet|boots?|shoes?|clothing|outfit)$/i;
  return (value || '')
    .split(/\s*,\s*/)
    .map((part) => part.trim())
    .filter((part) => Boolean(part) && !bareNounRe.test(part))
    .join(', ')
    .replace(/,\s*,+/g, ',')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
}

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
    .filter(
      (c) =>
        Boolean(c) &&
        !HAND_LOCK_PROP_LEAK_RE.test(c) &&
        !/^(?:no|without|zero)\s+(?:rings?|jewelry|accessories|watch(?:es)?|gloves?|bracelets?)\b/i.test(c) &&
        !/^(?:with|holding|carrying|clutching|gripping)\s+(?:a\s+|an\s+|the\s+)?/i.test(c)
    );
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
  out = out
    .replace(
      /,?\s*(?:[a-z]+\s+textures?\s+)?visible\s+in\s+the\s+(?:tight,?\s*)?(?:dark,?\s*)?claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?/gi,
      ''
    )
    .replace(
      /,?\s*\b(?:the\s+)?tight,?\s*dark,?\s*claustrophobic\s+frame(?:,\s*deep,?\s*muted\s+(?:color\s+)?tones?)?/gi,
      ''
    )
    .replace(/,?\s*\bdeep,?\s*muted\s+(?:color\s+)?tones?\b/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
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
  sceneColor?: StoryBibleColorScriptEntry,
  protectedHues?: string[]
): string {
  if (!text || !sceneColor || !Array.isArray(sceneColor.forbiddenHues) || sceneColor.forbiddenHues.length === 0) {
    return text || '';
  }
  const sceneAllowedLow = `${sceneColor.palette || ''} ${sceneColor.lightHue || ''} ${(protectedHues || []).join(' ')}`.toLowerCase();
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

export const DOUBLE_COLOR_MODIFIER_COLOR_RE =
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

export const GENERIC_ALT_LIFE_RE = /\b(?:golden[-\s]?hued\s+city(?:\s+scene)?|golden\s+city(?:\s+scene)?|city\s+scene|generic\s+city|different\s+city)\b/i;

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

export function getObjectPhaseWindow(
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

export const OCCASION_NAME_RE =
  /\b(christmas(?:\s+eve|\s+morning|\s+day)?|easter|thanksgiving|halloween|hanukkah|new\s+year(?:'s)?|festival|carnival|ceremony|wedding|funeral|solstice|parade|harvest\s+feast)\b/i;

export const OCCASION_VISUAL_CUE_RE =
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
  for (const p of props) {
    const fixInnerPages = (s?: string): string | undefined =>
      s
        ? s.replace(
            /\b(?:black|dark|ebony|charcoal)\s+((?:parchment|vellum|paper)\s+pages?)\b/gi,
            'aged $1'
          )
        : s;
    p.shortLock = fixInnerPages(p.shortLock) || p.shortLock;
    if (p.exteriorLock) p.exteriorLock = fixInnerPages(p.exteriorLock);
    if (p.interiorLock) p.interiorLock = fixInnerPages(p.interiorLock);
    if (p.detailLock) p.detailLock = fixInnerPages(p.detailLock);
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
    const nounCleaned = stripBareTraitNounsFromLock(monoCleaned);
    return nounCleaned || undefined;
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
    const synthesizedFromTraits = member.traits ? synthesizeLocksFromTraits(member) : undefined;
    const baseVisualInput = synthesizedFromTraits?.visualLock || member.visualLock;
    const cleanedVisualRaw = rebuildCastLockWithTraits(cleanCastStr(baseVisualInput) || baseVisualInput, baseVisualInput, 16);
    const cleanedVisualBase = stripLateHandheldProps(cleanedVisualRaw, memberFirstScene) || cleanedVisualRaw;
    const cleanedVisual = enrichCastDemographicAndGarmentColors(cleanedVisualBase, member, fullNarration, bible, 16);
    const cleanedShortRaw = rebuildCastLockWithTraits(cleanCastStr(synthesizedFromTraits?.shortLock || member.shortLock) || cleanedVisual, baseVisualInput, 14);
    const cleanedShortBase = stripLateHandheldProps(cleanedShortRaw, memberFirstScene) || cleanedVisual;
    const cleanedShort = enrichCastDemographicAndGarmentColors(cleanedShortBase, member, fullNarration, bible, 14);
    const reconcileFacialHairWithBase = (subLock: string | undefined, baseLock: string): string | undefined => {
      if (!subLock) return subLock;
      const baseHasSideburns = /\bsideburns\b/i.test(baseLock);
      const baseHasMustache = /\bmustach(?:e|es)\b/i.test(baseLock);
      const baseHasBeard = /\bbeards?\b/i.test(baseLock);
      let out = subLock;
      if (baseHasSideburns && !baseHasMustache && /\bmustach(?:e|es)\b/i.test(out)) {
        out = out.replace(/\b(?:thin\s+|thick\s+|trimmed\s+|dark\s+|brown\s+)?mustach(?:e|es)\b/gi, 'sideburns');
      } else if (baseHasMustache && !baseHasSideburns && /\bsideburns\b/i.test(out)) {
        out = out.replace(/\b(?:long\s+|thick\s+|trimmed\s+|dark\s+|brown\s+)?sideburns\b/gi, 'mustache');
      }
      if (!baseHasBeard && /\b(?:shaggy\s+|full\s+|thick\s+)?beards?\b/i.test(out) && baseHasMustache) {
        out = out.replace(/\b(?:shaggy\s+|full\s+|thick\s+)?beards?\b/gi, 'mustache');
      }
      return deduplicateLockClauses(out.replace(/,\s*,+/g, ',').replace(/^[\s,;]+|[\s,;]+$/g, '').trim()) || undefined;
    };

    const cleanedExteriorRaw = (synthesizedFromTraits?.exteriorLock || member.exteriorLock)
      ? rebuildCastLockWithTraits(cleanCastStr(synthesizedFromTraits?.exteriorLock || member.exteriorLock), baseVisualInput, 14)
      : undefined;
    const cleanedExteriorBase = reconcileFacialHairWithBase(
      stripLateHandheldProps(cleanedExteriorRaw, memberFirstScene),
      cleanedVisual
    );
    const cleanedExterior = cleanedExteriorBase
      ? enrichCastDemographicAndGarmentColors(cleanedExteriorBase, member, fullNarration, bible, 14)
      : undefined;
    const cleanedInteriorRaw = (synthesizedFromTraits?.interiorLock || member.interiorLock)
      ? rebuildCastLockWithTraits(cleanCastStr(synthesizedFromTraits?.interiorLock || member.interiorLock), baseVisualInput, 14)
      : undefined;
    const cleanedInteriorBase = reconcileFacialHairWithBase(
      stripLateHandheldProps(cleanedInteriorRaw, memberFirstScene),
      cleanedVisual
    );
    const cleanedInterior = cleanedInteriorBase
      ? enrichCastDemographicAndGarmentColors(cleanedInteriorBase, member, fullNarration, bible, 14)
      : undefined;
    const cleanedDetail = (synthesizedFromTraits?.detailLock || member.detailLock)
      ? reconcileFacialHairWithBase(
          rebuildCastLockWithTraits(cleanCastStr(synthesizedFromTraits?.detailLock || member.detailLock), baseVisualInput, 12),
          cleanedVisual
        )
      : undefined;
    const combinedLock = [cleanedVisual, cleanedShort, cleanedDetail, cleanedExterior, cleanedInterior]
      .filter(Boolean)
      .join(', ');
    const clauses = combinedLock
      .split(/,|;|\./)
      .map((c) => sanitizePoseNeutralLock(c, 8))
      .filter(Boolean);

    let faceLock = cleanCastStr(member.faceLock)
      ? stripBareTraitNounsFromLock(deduplicateLockClauses(sanitizePoseNeutralLock(cleanCastStr(member.faceLock), 15)))
      : '';
    if (!faceLock) {
      const faceClauses = clauses.filter(
        (c) =>
          !/\b(?:hands?|fingers?|gloves?|gloved|boots?|shoes?|trousers|pants|leggings|floor|ring|key)\b/i.test(c) &&
          /\b(?:hair|skin|cel|eyes?|face|glasses|spectacles|beard|mustache|hollow|tired|anxious|sorrow|pale|elderly|woman|man|girl|boy|collar|sweater|shirt|coat|jacket|apron)\b/i.test(c)
      );
      if (faceClauses.length > 0) {
        faceLock = stripBareTraitNounsFromLock(deduplicateLockClauses(cleanCompleteLock(faceClauses.slice(0, 4).join(', '), 15)));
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
    // Drop redundant substring or singular/plural fixed elements (e.g. "console" when "central console panel" is listed, or "window" when "windows" is listed)
    const mergedFixed = rawMergedFixed.filter(
      (item) =>
        !rawMergedFixed.some(
          (other) =>
            other !== item &&
            (other === `${item}s` ||
              other === `${item}es` ||
              (other.length > item.length + 2 &&
                new RegExp(`\\b${escapeRegExp(item)}\\b`, 'i').test(other)))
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

  // Snap any whereabouts entry referencing a room missing from bible.locations to the best matching declared location (preserving inside/outside zone)
  if (Array.isArray(whereabouts) && whereabouts.length > 0 && locations.length > 0) {
    whereabouts = whereabouts.map((w) => {
      const exactMatch = locations.find(
        (l) =>
          (w.locationId && l.id === w.locationId) ||
          (w.place && l.name.toLowerCase() === w.place.toLowerCase())
      );
      if (exactMatch) {
        return {
          ...w,
          locationId: exactMatch.id,
          place: exactMatch.name,
        };
      }
      const sameZonePool =
        w.insideOutside === 'inside' || w.insideOutside === 'outside'
          ? locations.filter((l) => inferLocationType(l, bible) === (w.insideOutside === 'inside' ? 'interior' : 'exterior'))
          : [];
      const candidatePool = sameZonePool.length > 0 ? sameZonePool : locations;
      const hintText = `${w.place || ''} ${plannedScenes.find((s) => s.index === w.sceneIndex)?.narratorLine || ''}`;
      let bestLoc = candidatePool[0];
      let bestScore = -1;
      for (const cand of candidatePool) {
        const sc = scoreLocationForText(cand, hintText);
        if (sc > bestScore) {
          bestScore = sc;
          bestLoc = cand;
        }
      }
      if (!bestLoc) return w;
      return {
        ...w,
        locationId: bestLoc.id,
        place: bestLoc.name,
      };
    });
  }

  // Part 15 Req 5: Concrete alternateLife when narration mentions life chosen not to live
  const alternateLife = isConcreteAlternateLife(bible.alternateLife)
    ? bible.alternateLife!.trim()
    : buildAlternateLifeFallback(plannedScenes, finalCast) || bible.alternateLife;

  // Part 15 Req 3: Filter out standing prop clauses and static baseline traits from stateTimeline
  const cleanedTimeline = (bible.stateTimeline || []).filter(
    (st) => !isInvalidStateTimelineEntry(st.condition, st.visibleMarkers || [])
  );

  // Cross-dedupe props against locations by normalized name (e.g. "Wooden Stage" belongs in Locations OR Props, never both)
  const locationNameKeys = new Set(
    locations.map((l) => (l.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '')).filter(Boolean)
  );
  // Strip undeclared chromatic colors on props in monochrome stories
  const sanitizedProps = props
    .filter((p) => {
      const pKey = (p.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      return !pKey || !locationNameKeys.has(pKey);
    })
    .map((p) => ({
      ...p,
      shortLock: stripUndeclaredColorsInMonochrome(p.shortLock, bible) || p.shortLock,
      ...(p.exteriorLock ? { exteriorLock: stripUndeclaredColorsInMonochrome(p.exteriorLock, bible) || p.exteriorLock } : {}),
      ...(p.interiorLock ? { interiorLock: stripUndeclaredColorsInMonochrome(p.interiorLock, bible) || p.interiorLock } : {}),
      ...(p.detailLock ? { detailLock: stripUndeclaredColorsInMonochrome(p.detailLock, bible) || p.detailLock } : {}),
    }));

  // Replace meta-label location locks (e.g. "Thematic/Metaphorical") with concrete detailLock or visual fallback
  const META_LOC_LOCK_RE =
    /^(?:thematic|metaphorical|abstract|symbolic|conceptual|unknown|n\/a|none|tbd)(?:\s*[/,;-]\s*(?:thematic|metaphorical|abstract|symbolic|conceptual))*\.?$/i;
  const sanitizedLocations = locations.map((loc) => {
    const cleanDetail = loc.detailLock && !META_LOC_LOCK_RE.test(loc.detailLock.trim()) ? loc.detailLock.trim() : '';
    const fallbackLock =
      cleanDetail ||
      (/\b(?:forest|woods|woodland|grove)\b/i.test(loc.name)
        ? 'dense dark shadowed woodland under low starlight'
        : loc.name);
    const fixLock = (val?: string) => (val && META_LOC_LOCK_RE.test(val.trim()) ? fallbackLock : val);
    return {
      ...loc,
      visualLock: fixLock(loc.visualLock) || fallbackLock,
      ...(loc.exteriorLock ? { exteriorLock: fixLock(loc.exteriorLock) } : {}),
      ...(loc.interiorLock ? { interiorLock: fixLock(loc.interiorLock) } : {}),
    };
  });

  const preMergeEnriched: StoryBible = {
    ...bible,
    cast: finalCast,
    props: sanitizedProps,
    locations: sanitizedLocations,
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

export function analyzeOppositeSidesNarrative(plannedScenes: PlannedClipScene[]): {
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

export function detectTimePhraseShift(narration: string): string | null {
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
    const hasExplicitSceneExitOutside =
      /\b(?:steps?|stepped|walks?|walked|runs?|ran|exits?|exited|heads?|headed|goes|went)\s+out(?:side)?(?:\s+(?:onto|into|to))?\b/i.test(
        sceneLine
      );
    const explicitlyOutside =
      isArrivalExterior ||
      hasExplicitSceneExitOutside ||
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
      const sidePoolLocs = enrichedBible.locations.filter((l) => locMatchesSceneSide(l));
      let bestSideScoredLoc: StoryBibleLocation | undefined;
      let bestSideScoredVal = 0;
      for (const candidate of sidePoolLocs) {
        const sc = scoreLocationForText(candidate, ps.narratorLine || '');
        if (sc > bestSideScoredVal) {
          bestSideScoredVal = sc;
          bestSideScoredLoc = candidate;
        }
      }
      scenePrimaryLocationId =
        (matchedSceneLoc ? matchedSceneLoc.id : undefined) ||
        (wbPrimaryLocObj && locMatchesSceneSide(wbPrimaryLocObj) ? wbPrimaryLocObj.id : undefined) ||
        (bestSideScoredVal >= 2 && bestSideScoredLoc ? bestSideScoredLoc.id : undefined) ||
        (entryPrimaryLocObj && locMatchesSceneSide(entryPrimaryLocObj) ? entryPrimaryLocObj.id : undefined) ||
        (prevEventLocObj && locMatchesSceneSide(prevEventLocObj) ? prevEventLocObj.id : undefined) ||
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
          const beatContextText = beatSpanStr;
          const currentIsInterior = Boolean(currentLocObj && inferLocationType(currentLocObj, enrichedBible) === 'interior');
          const targetIsExterior = Boolean(bestBeatLoc && inferLocationType(bestBeatLoc, enrichedBible) === 'exterior');
          const hasExplicitOutdoorExit =
            /\b(?:steps?\s+out(?:side)?|walks?\s+out(?:side)?|runs?\s+out(?:side)?|exits?\s+(?:onto|into)|leaves?\s+the\s+(?:house|room|building|studio|apartment|office|store))\b/i.test(
              beatContextText
            );
          const hasIndoorAnchorInBeat =
            !hasExplicitOutdoorExit &&
            /\b(?:table\s+edge|conference\s+table|meeting\s+room|office\s+(?:desk|floor|chair)|desk|keyboard|ballroom\s+floor|floorboards?|corridor\s+wall|balcony\s+door|sofa|couch|window\s*(?:pane|glass|sill)?|blank\s+wall|mirror|closet|counter(?:top)?|sink|bed\s+frame|nightstand|bookshelf)\b/i.test(
              beatContextText
            );
          const blocksIndoorToOutdoorCutaway =
            currentIsInterior && targetIsExterior && hasIndoorAnchorInBeat && !hasExplicitBeatLocShift;
          const isTargetSkySurface = Boolean(
            bestBeatLoc && /\b(?:cumulus|cloud\s+surface|sky\s+layer|upper\s+atmosphere)\b/i.test(bestBeatLoc.name)
          );
          const isCurrentGrounded = Boolean(
            currentLocObj && !/\b(?:cumulus|cloud\s+surface|sky\s+layer|upper\s+atmosphere)\b/i.test(currentLocObj.name)
          );
          const beatEntersCloudSurface =
            /\b(?:climb(?:s|ing)?|ascend(?:s|ing)?|step(?:s|ping)?\s+onto|lie(?:s|ing)?\s+down|nap(?:s|ping)?|sleep(?:s|ing)?|contour(?:s|ing)?|atop\s+the\s+cloud|on\s+the\s+cloud\s+surface|foam\s+surface)\b/i.test(
              beatSpanStr
            );
          const blocksGlobalSkySurfaceHijack =
            isCurrentGrounded && isTargetSkySurface && !beatEntersCloudSurface;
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
          const isCutawayRequest = Boolean(adaptation.allowsBeatLocationCutaways && beatPlan?.preferCutawayLocation);
          const cutawayImprovesMatch =
            Boolean(bestBeatLoc) &&
            bestScore >= 2 &&
            (bestScore >= 3 || (isCutawayRequest && bestScore >= currentScore + 1));
          const shouldSwitchToBeatLoc =
            Boolean(bestBeatLoc) &&
            (currentIsInvalidOrbital ||
              (!isScene1HookHold &&
                !isMidSentenceContinuationHold &&
                !blocksIndoorToOutdoorCutaway &&
                !blocksGlobalSkySurfaceHijack &&
                cutawayImprovesMatch &&
                (isCutawayRequest
                  ? bestBeatLoc!.id !== locationId && bestScore >= Math.max(2, currentScore + 1)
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

export function locationMatchesPlaceName(locName: string, placeCandidate: string): boolean {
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
    const venueMatch = line.match(/\b(?:to|toward|towards|at|in|inside|into)\s+(?:the|my|his|her|their|a|an)\s+(?:\w+\s+)?(park|bookstore|thrift\s+store|office|hospital|school|classroom|grocery\s+store|cafe|coffee\s+shop|restaurant|bakery|pharmacy|library|museum|theater|mall|gym|courtroom|police\s+station)\b/i);
    if (venueMatch) {
      const venueRaw = venueMatch[1].trim();
      const venueName = venueRaw.replace(/\b\w/g, (ch) => ch.toUpperCase());
      const isExteriorVenue = /^(?:park)$/i.test(venueRaw);
      const alreadyHasVenue = bible.locations.some((l) => new RegExp(`\\b${venueRaw.replace(/\s+/g, '\\s+')}\\b`, 'i').test(l.name));
      if (!alreadyHasVenue) {
        queueMissing(`loc_${venueRaw.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, venueName, !isExteriorVenue, line);
      }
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
    if (
      /\b(?:trees?\s+begin\s+to\s+shift|shifting\s+trees?|labyrinth)\b/i.test(line) &&
      bible.locations.some((l) => inferLocationType(l, bible) === 'interior') &&
      !bible.locations.some((l) => inferLocationType(l, bible) === 'exterior' && /\b(?:forest|woods|trees?|grove|exterior|labyrinth)\b/i.test(l.name))
    ) {
      queueMissing('surrounding_forest', 'Surrounding Forest', false, line);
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

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    ...(target.locationScale ? {} : dup.locationScale ? { locationScale: dup.locationScale } : {}),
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

export const PROP_ONLY_ROLE_RE = /\b(?:prop|object|artifact|item|device|relic|beacon|envelope|letter)\b/i;

export function buildPropNameRegex(propName: string, allProps: StoryBibleProp[]): RegExp {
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

export const ALLOWED_SHOT_TYPES: AllowedShotType[] = [
  'Wide Establishing',
  'Wide Shot',
  'Medium Shot',
  'Close-Up',
  'Extreme Close-Up',
];

/**
 * Deterministically synthesizes consistent view-specific lock strings from a
 * character's single-source-of-truth structured `traits` object so facial hair,
 * hair color, skin tone, and outfit colors cannot drift across views.
 */
export function synthesizeLocksFromTraits(member: StoryBibleCastMember): {
  visualLock: string;
  shortLock: string;
  exteriorLock: string;
  interiorLock: string;
  detailLock: string;
} | undefined {
  const t = member.traits;
  if (!t) return undefined;
  const ageGender = [t.age, t.gender].map((v) => (v || '').trim()).filter(Boolean).join(' ');
  const faceParts = [t.skin, t.hair, t.facialHair]
    .map((v) => (v || '').trim())
    .filter((v) => v && !/^(?:none|clean[-\s]?shaven|n\/?a)$/i.test(v));
  const outfitParts = (Array.isArray(t.outfit) ? t.outfit : []).map((v) => (v || '').trim()).filter(Boolean);
  const accParts = (Array.isArray(t.accessories) ? t.accessories : []).map((v) => (v || '').trim()).filter(Boolean);
  const fullParts = [ageGender, ...faceParts, ...accParts, ...outfitParts].filter(Boolean);
  if (fullParts.length < 2) return undefined;
  const visualLock = deduplicateLockClauses(fullParts.join(', '));
  const shortLock = deduplicateLockClauses(
    [ageGender, t.skin, t.hair, t.facialHair && !/^(?:none|clean[-\s]?shaven)$/i.test(t.facialHair) ? t.facialHair : '', ...accParts.slice(0, 1), ...outfitParts.slice(0, 2)]
      .map((v) => (v || '').trim())
      .filter(Boolean)
      .join(', ')
  );
  const detailParts = [t.skin, t.hair, t.facialHair && !/^(?:none|clean[-\s]?shaven)$/i.test(t.facialHair) ? t.facialHair : '', ...accParts.slice(0, 1)]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  const detailLock = deduplicateLockClauses(detailParts.join(', ')) || shortLock;
  return {
    visualLock,
    shortLock: shortLock || visualLock,
    exteriorLock: shortLock || visualLock,
    interiorLock: shortLock || visualLock,
    detailLock,
  };
}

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

export function isAnimalOrBirdEntity(member: StoryBibleCastMember): boolean {
  return /\b(?:pigeon|bird|emus?|ostrich(?:es)?|cassowar(?:y|ies)|flightless\s+birds?|flock|wildlife|dog|hound|horse|wolf|cat|fox|owl|eagle|hawk|raven|crow|animal|falcon)\b/i.test(
    `${member.name} ${member.role} ${member.visualLock} ${member.shortLock || ''}`
  );
}

export function fillMissingColorScriptEntries(
  entries: StoryBibleColorScriptEntry[],
  totalScenes: number,
  basePalette: string,
  baseLighting: string
): StoryBibleColorScriptEntry[] {
  const count = Math.max(0, Math.floor(totalScenes));
  if (count === 0) return entries;
  const byScene = new Map<number, StoryBibleColorScriptEntry>();
  for (const entry of entries) {
    if (entry && typeof entry.sceneIndex === 'number' && entry.palette) {
      byScene.set(Math.floor(entry.sceneIndex), {
        sceneIndex: Math.floor(entry.sceneIndex),
        palette: entry.palette,
        ...(entry.lightHue ? { lightHue: entry.lightHue } : {}),
        forbiddenHues: Array.isArray(entry.forbiddenHues) ? [...entry.forbiddenHues] : [],
      });
    }
  }
  const fallbackPalette = (basePalette || '').trim() || 'Natural cohesive tones matching story mood';
  const fallbackLight = (baseLighting || '').trim() || undefined;
  const filled: StoryBibleColorScriptEntry[] = [];
  let prev: StoryBibleColorScriptEntry | undefined;
  for (let i = 1; i <= count; i++) {
    const existing = byScene.get(i);
    if (existing) {
      const next: StoryBibleColorScriptEntry = {
        sceneIndex: i,
        palette: existing.palette || prev?.palette || fallbackPalette,
        ...(existing.lightHue || prev?.lightHue || fallbackLight
          ? { lightHue: existing.lightHue || prev?.lightHue || fallbackLight }
          : {}),
        forbiddenHues: Array.isArray(existing.forbiddenHues)
          ? [...existing.forbiddenHues]
          : prev?.forbiddenHues
            ? [...prev.forbiddenHues]
            : [],
      };
      filled.push(next);
      prev = next;
    } else {
      const carried: StoryBibleColorScriptEntry = {
        sceneIndex: i,
        palette: prev?.palette || fallbackPalette,
        ...(prev?.lightHue || fallbackLight ? { lightHue: prev?.lightHue || fallbackLight } : {}),
        forbiddenHues: prev?.forbiddenHues ? [...prev.forbiddenHues] : [],
      };
      filled.push(carried);
      prev = carried;
    }
  }
  return filled;
}

