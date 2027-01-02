import {
  Beat,
  GenerateStoryRequest,
  GenerationMode,
  StoryBible,
  StoryFormat,
} from '../../types';
import { PlannedClipScene } from '../groundedCheckpoint';
import { stage0PrepareNarration } from '../stage0Prepare';
import {
  hasInvalidSplitEnding,
  isStandaloneDatePhrase,
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
  verifySceneBeatsJoinToNarration,
} from '../beatSplitting';
import {
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from '../textSanitizers';
import { applyMinimumStampBeatDurations } from './yearStampHelpers';

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function resolveTargetVideoDuration(req: GenerateStoryRequest): number | undefined {
  if (req.generationMode !== 'video') return undefined;
  return (
    req.targetVideoDuration ||
    (typeof req.durationSeconds === 'number' && req.durationSeconds <= 15
      ? req.durationSeconds
      : 5)
  );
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
  'Fahrenheit', 'Celsius', 'Kelvin', 'Rankine', 'Watts', 'Volts', 'Amps', 'Hertz',
  'Joules', 'Newtons', 'Pascals', 'PSI', 'Pounds', 'Ounces', 'Grams', 'Kilograms',
  'Meters', 'Kilometers', 'Feet', 'Inches', 'Miles', 'Gallons', 'Liters',
]);

function isAbstractNarrationSentence(sentence: string): boolean {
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

function extractQuantityCuesAndAgents(sentence: string): {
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
    if (
      /\b(?:miles|kilometers|km|feet|meters)\b/i.test(candidate) &&
      /^\s*(?:per\s+(?:hour|second|minute)|an?\s+hour|\/\s*(?:h|hr|s|sec))\b/i.test(trailing)
    ) {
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
  if (
    /\b(?:soldiers?|military|army|troops?)\b[^.]{0,60}\b(?:deploy(?:ed|ing)?|withdr[eo]w|retreat(?:ed|ing)?|armed\s+with)\b|\b(?:australian\s+military|humanity\s+lost\s+a\s+war)\b/i.test(
      s
    )
  ) {
    impliedAgents.push('soldiers');
  }
  if (/\b(?:cull|thousands\s+of\s+rounds|ammunition\s+being\s+fired)\b/i.test(s)) {
    impliedAgents.push('gunners');
  }
  if (
    /\b(?:19\d\d|20\d\d)\b[^.]{0,40}\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b|\bNASA\s+launch(?:ed|es)?\b/i.test(
      s
    )
  ) {
    impliedAgents.push('nasa launch pad');
    requiresCauseBeforeEffect = true;
  }

  return { quantityCues, impliedAgents, requiresCauseBeforeEffect };
}

function extractSceneKeyActionAndActors(sentence: string): {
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
  const sForGroupActors = s.replace(
    /\barmy\s+of\s+(?:[a-z-]+\s+){0,2}(?:squirrels?|crows?|birds?|pigeons?|geese|ducks?|cats?|mice|rats?|ants?|bees?|insects?|bugs?|dogs?|wolves?|emus?|animals?|creatures?|robots?|drones?|toys?|dolls?|books?|plants?|clouds?|shadows?)\b/gi,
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
    /\b(wrote\s+a\s+note[^,.;]*)/i,
    /\b(attached\s+the\s+note[^,.;]*)/i,
    /\b(spotted\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?[^.;]*)/i,
    /\b(shot\s+in\s+the\s+chest[^,.;]*)/i,
    /\b(flew\s+twenty-five\s+miles[^,.;]*)/i,
    /\b(194\s+soldiers\s+were\s+rescued[^,.;]*)/i,
    /\b(awarded\s+the\s+brave\s+bird[^,.;]*)/i,
    /\b((?:the\s+)?(?:Australian\s+)?military\s+declared\s+war[^,.;]*)/i,
    /\b(devastating\s+wheat\s+crops[^,.;]*)/i,
    /\b((?:were\s+)?deployed\s+to\s+cull[^,.;]*)/i,
    /\b(scattered\s+into\s+small\s+groups[^,.;]*)/i,
    /\b(survived\s+despite\s+thousands\s+of\s+rounds[^,.;]*)/i,
    /\b((?:the\s+)?military\s+withdrew[^,.;]*)/i,
    /\b(won\s+the\s+conflict[^,.;]*)/i,
    /\b(humanity\s+lost\s+a\s+war[^,.;]*)/i,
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
  if (
    isHistoricalStory &&
    laterMarkersRe.test(s) &&
    !/\b(?:in\s+the\s+\d{1,2}(?:st|nd|rd|th)\s+century|during\s+the\s+\d{1,2}(?:st|nd|rd|th)\s+century|arrived\s+in)\b/i.test(
      s
    )
  ) {
    timeFrame = 'later time';
  } else if (
    (isAbstractNarration || /\b(?:considered\s+the\s+most|in\s+history)\b/i.test(s)) &&
    !/\b(?:\d{4}|\d{1,2}(?:st|nd|rd|th)\s+century|arrived|launched|landed|stepped|built|wrote)\b/i.test(
      s
    )
  ) {
    timeFrame = 'timeless';
  }

  let eraOfPeople = 'contemporary event-era figures matching narration';
  if (timeFrame === 'later time') {
    eraOfPeople =
      'later-era / modern scholars and researchers across diverse backgrounds (never earlier-era robes or costumes)';
  } else if (timeFrame === 'timeless') {
    eraOfPeople =
      'timeless study setting (avoid anachronistic or era-mismatched background crowd figures)';
  } else {
    const centuryMatch =
      s.match(/\b(\d{1,2}(?:st|nd|rd|th)\s+century)\b/i) ||
      full.match(/\b(\d{1,2}(?:st|nd|rd|th)\s+century)\b/i);
    const yearMatch = s.match(/\b(1[5-9]\d{2}|20\d{2})\b/) || full.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    const arrivalMatch = full.match(/\bby\s+the\s+time\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+arrived\b/i);
    const arrivalScenePos = arrivalMatch
      ? allSentences.findIndex((ln) =>
          new RegExp(`\\b${escapeRegExp(arrivalMatch[1])}\\b`, 'i').test(ln)
        ) + 1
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
 * Deterministic narration split calibrated to clip duration or image beat cadence.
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
      const tf = inferSceneTimeFrameAndEra(
        cs.narratorLine,
        customAllLines,
        cs.sceneIndex || sIdx + 1,
        meta.isAbstractNarration
      );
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

  const sentences = splitTextIntoSentences(prepared.cleanNarration);
  if (sentences.length === 0 && prepared.cleanNarration.trim()) {
    sentences.push(prepared.cleanNarration.trim());
  }

  const plannedScenes: PlannedClipScene[] = [];

  if (isVideo) {
    const maxWordsPerClip =
      targetClipSec <= 3
        ? 8
        : targetClipSec === 4
          ? 11
          : targetClipSec === 5
            ? 13
            : Math.max(8, Math.round(targetClipSec * 2.5));

    const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length;
    const minWordsPerClip = Math.max(4, Math.floor(maxWordsPerClip * 0.55));

    const packPhrasesIntoVideoClips = (sentence: string): string[] => {
      const totalWords = countWords(sentence);
      if (totalWords <= maxWordsPerClip) return [sentence];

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

      const refinedParts = (dashParts.length > 1 ? dashParts : [sentence]).flatMap((part) =>
        part
          .split(/\s+(?=(?:instead\s+of|rather\s+than)\b)/i)
          .map((p) => p.trim())
          .filter(Boolean)
      );

      const rawPhrases = refinedParts.flatMap((part) => splitSentenceIntoPhraseBeats(part));
      const phrases: string[] = [];
      for (const ph of rawPhrases) {
        const sub = ph
          .split(/\s+(?=and\s+\S+\s+\S+\s+\S+)/i)
          .map((p) => p.trim())
          .filter(Boolean);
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
        const GOOD_PREPS =
          /^(?:in|with|from|across|into|on|at|to|over|under|through|against|beside|around|for|by|as|before|after|until|while|that|which|where|and|but)$/i;
        const HARD_STRAND_END_RE =
          /^(?:a|an|the|of|to|in|on|at|for|with|from|into|onto|by|as|his|her|its|their|our|my|your)$/i;
        for (let k = Math.max(2, words.length - cap); k <= Math.min(cap, words.length - 2); k++) {
          const left = words.slice(0, k).join(' ');
          const right = words.slice(k).join(' ');
          const lastWordClean = (words[k - 1] || '').replace(/[^a-z0-9'-]/gi, '').toLowerCase();
          const prevRaw = (words[k - 1] || '').replace(/[^a-z0-9.]/gi, '');
          const nextRaw = (words[k] || '').replace(/[^a-z0-9]/gi, '');
          let score = Math.abs(k - mid) * 2;
          if (
            /^\d{4}$/.test(nextRaw) &&
            (/^(?:model|series|type|mark|mk|version|ver|no\.?|number|num|code|unit)$/i.test(prevRaw) ||
              (/^[A-Z]{2,6}$/.test(prevRaw) &&
                !/^(?:IN|ON|AT|BY|OF|TO|AS|FROM|INTO|NEAR|OVER|PAST|YEAR|THE|AND|BUT|FOR|NOR|YET|SO)$/.test(
                  prevRaw
                )))
          ) {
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
          joined = prevEndsDash
            ? `${joined.trim()}${phrases[k].trim()}`
            : `${joined.trim()} ${phrases[k].trim()}`;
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
      const phraseChunks = splitSentenceIntoPhraseBeats(sentence, {
        shortForm: req.format !== 'long',
      });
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

export function isConfinedSingleSettingStory(text: string): boolean {
  const low = (text || '').trim().toLowerCase();
  const hasGlobalScope =
    /\b(?:around\s+the\s+world|across\s+the\s+world|around\s+the\s+globe|every\s+(?:human|person|city|country)\b|millions\s+of|humanity|civilization|planet\s+earth|earth\s+stopped|moon\s+vanished|alien\s+mothership|hurtling\s+toward\s+earth|upon\s+your\s+city|across\s+the\s+country|society\s+would)\b/i.test(
      low
    );
  if (hasGlobalScope) return false;
  if (
    /\b(?:trapped\s+(?:in|inside)\s+(?:an?\s+)?(?:elevator|lift|room|closet|bunker|cave|car|submarine|novel|book|mystery)|behind\s+the\s+wheel\s+of\s+(?:a\s+)?car|circling\s+you\s+in\s+the\s+open\s+ocean|breaks?\s+into\s+your\s+house|crashes?\s+through\s+your\s+roof|chased\s+by\b[^.?!]{0,40}\b(?:wolves|bear|predator)|stalks?\s+you|swarmed\s+by\b[^.?!]{0,40}\b(?:bees|wasps|hornets)|swallowed\s+(?:whole\s+)?by\s+(?:a\s+|an\s+)?(?:giant\s+)?whale|swallows?\s+you\s+whole|plummeting\s+from\s+(?:a\s+)?skyscraper|free[-\s]?falling\s+down\s+(?:the\s+side\s+of\s+)?(?:a\s+)?(?:massive\s+)?waterfall|trip\s+into\s+(?:a\s+)?(?:raging\s+)?volcano|sinking\s+into\s+(?:deep\s+)?quicksand|floating\s+in\s+deep\s+space|harassing\s+you\s+in\s+real\s+life)\b/i.test(
      low
    )
  ) {
    return true;
  }
  const startsAsPersonalIfScenario =
    /^(?:if\s+you(?:\s+(?:find\s+yourself|happen\s+to|are|get|trip|fall|sink|float|ever))?|if\s+your\s+(?:[a-z-]+\s+){1,2}[a-z-]+|if\s+(?:a|an)\s+(?:[a-z-]+\s+){1,3}(?:breaks?|begins?|starts?|charges?|swarms?|crashes?|stalks?|attacks?|chases?|swallows?|lands?|enters?|approaches?|appears?|stops?|gets?|tries?|wants?))\b/i.test(
      low
    );
  const hasSecondPersonDirective =
    /\b(?:do\s+not|don't|instead|simply|make\s+sure|never|pull\s+out\s+your|hand\s+them|demand\s+a|your)\b/i.test(
      low
    );
  return startsAsPersonalIfScenario && hasSecondPersonDirective;
}

export type ZackDVisualPattern =
  | 'cold_open_anomaly'
  | 'wide_world_scale'
  | 'macro_mechanism_cutaway'
  | 'contrast_environment_cut'
  | 'everyman_reaction'
  | 'payoff_revelation_frame'
  | 'loop_bridge_to_hook'
  | 'narrative_continuity';

export type ScaleTier =
  | 'global_scale'
  | 'environment_wide'
  | 'everyman_reaction'
  | 'macro_xray_cutaway'
  | 'contrast_environment'
  | 'loop_payoff';

export interface BeatAdaptationPlan {
  sceneIndex: number;
  beatIndex: number;
  pattern: ZackDVisualPattern;
  scaleTier: ScaleTier;
  visualMetaphorHint?: string;
  suggestedEnvironmentCue?: string;
  preferCutawayLocation: boolean;
}

export function buildBeatPatternDirective(
  plan?: BeatAdaptationPlan,
  openingHookReference?: string
): string {
  if (!plan || plan.pattern === 'narrative_continuity') return '';
  switch (plan.pattern) {
    case 'cold_open_anomaly':
      return ' [ZACK-D HOOK: Cold-open anomaly - immediate striking scale/paradox visual caught mid-action with foreground depth, zero generic filler]';
    case 'wide_world_scale':
      return ' [SCALE SHIFT: Wide global/city-wide environmental scale with foreground/background parallax depth showing collective impact]';
    case 'macro_mechanism_cutaway':
      return ' [ZACK-D CUTAWAY: Macro/cross-section/physical-detail plunge showing exact cause-and-effect mechanism or sensory physics]';
    case 'contrast_environment_cut':
      return ` [CUTAWAY LOCATION: Jump to contrasting environment (${plan.suggestedEnvironmentCue || 'distinct setting'}) with distinct scale and silhouette clarity matching this beat phrase]`;
    case 'everyman_reaction':
      return ' [EVERYMAN REACTION: Grounded human physical reaction with concrete micro-expression, anchored eye gaze, and silhouette-clear posture]';
    case 'payoff_revelation_frame':
      return ' [PAYOFF FRAME: Memorable closing visual revelation with decisive framing echoing the opening premise]';
    case 'loop_bridge_to_hook':
      return ` [LOOP BRIDGE TO HOOK: Echo Scene 1 Beat 1 visual symmetry and motif${openingHookReference ? ` (${openingHookReference.slice(0, 70)})` : ''} so the ending loops seamlessly back into the cold open]`;
    default:
      return '';
  }
}

export function stripTrailingArFlag(text: string): string {
  return (text || '').replace(/\s*--ar\s+\d+:\d+\b/gi, '').replace(/\s{2,}/g, ' ').trim();
}

export function validateAndSanitizeBeat(
  rawBeat: {
    imagePrompt?: string;
    startFramePrompt?: string;
    i2vMotionPrompt?: string;
    shotType?: string;
    cameraAngle?: string;
    cameraMovement?: string;
    soundCue?: string;
  },
  plannedBeat: {
    beatIndex: number;
    textSpan: string;
    estimatedSeconds: number;
  },
  _bible: Partial<StoryBible> | undefined,
  opts: {
    format?: StoryFormat;
    generationMode?: GenerationMode;
    isI2V?: boolean;
    targetVideoDuration?: number;
  } = {}
): Beat {
  const arFlag = opts.format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const isVideo = opts.generationMode === 'video' || Boolean(opts.isI2V);
  const cleanPunct = (text: string): string =>
    normalizeUnicodeAndDashes(text)
      .replace(/,\s*,+/g, ',')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();

  const rawStart = (rawBeat.startFramePrompt || rawBeat.imagePrompt || '').trim();
  const cleanStartBase = stripTrailingArFlag(
    cleanPunct(sanitizeMotionForStillFrame(rawStart))
  );
  const finalStartFrame = cleanStartBase
    ? `${cleanStartBase.replace(/[.,;:\s]+$/, '')}. ${arFlag}`
    : '';

  const rawMotion = (rawBeat.i2vMotionPrompt || (!isVideo ? '' : rawBeat.imagePrompt || '')).trim();
  const cleanMotion = stripTrailingArFlag(cleanPunct(rawMotion));

  const rawImage = (rawBeat.imagePrompt || '').trim();
  const cleanImageBase = stripTrailingArFlag(cleanPunct(isVideo ? rawImage : sanitizeMotionForStillFrame(rawImage)));
  const finalImagePrompt = isVideo
    ? (cleanMotion || cleanImageBase)
    : cleanImageBase
      ? `${cleanImageBase.replace(/[.,;:\s]+$/, '')}. ${arFlag}`
      : '';

  return {
    beatIndex: plannedBeat.beatIndex,
    textSpan: plannedBeat.textSpan,
    estimatedSeconds: plannedBeat.estimatedSeconds,
    imagePrompt: finalImagePrompt,
    ...(finalStartFrame && isVideo ? { startFramePrompt: finalStartFrame } : {}),
    ...(cleanMotion && isVideo ? { i2vMotionPrompt: cleanMotion } : {}),
    shotType: (rawBeat.shotType || 'Medium Shot').trim(),
    cameraAngle: (rawBeat.cameraAngle || 'eye-level').trim(),
    cameraMovement: (rawBeat.cameraMovement || (isVideo ? 'Smooth Push-In' : 'Static Crisp Frame')).trim(),
    ...(rawBeat.soundCue ? { soundCue: rawBeat.soundCue } : {}),
  };
}
