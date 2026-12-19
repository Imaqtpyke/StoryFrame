import { StoryBibleYearStampTypography, VisualStyleFamily } from '../../types';
import { PlannedClipScene } from '../groundedCheckpoint';
import { isFullClauseText, isStandaloneDatePhrase } from '../beatSplitting';
import { classifyVisualStyleFamily, isCartoonOrAnimatedStyle } from '../textSanitizers';

const MONTH_ABBREV_MAP: Record<string, string> = {
  january: 'JAN',
  jan: 'JAN',
  february: 'FEB',
  feb: 'FEB',
  march: 'MAR',
  mar: 'MAR',
  april: 'APR',
  apr: 'APR',
  may: 'MAY',
  june: 'JUN',
  jun: 'JUN',
  july: 'JUL',
  jul: 'JUL',
  august: 'AUG',
  aug: 'AUG',
  september: 'SEP',
  sept: 'SEP',
  sep: 'SEP',
  october: 'OCT',
  oct: 'OCT',
  november: 'NOV',
  nov: 'NOV',
  december: 'DEC',
  dec: 'DEC',
};

export interface YearStampMatch {
  display: string;
  canonicalKey: string;
}

export interface YearStampBeatTarget {
  sceneIndex: number;
  beatIndex: number;
  year: string;
  canonicalKey: string;
}

const NUMBER_UNIT_VALUES: Record<string, number> = {
  a: 1,
  an: 1,
  zero: 0,
  one: 1,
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
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const NUMBER_SCALE_VALUES: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  million: 1_000_000,
  billion: 1_000_000_000,
};

function parseEnglishNumberWords(rawNum: string): number | null {
  const trimmed = (rawNum || '').trim();
  if (!trimmed) return null;
  const digitOnly = trimmed.replace(/,/g, '');
  if (/^\d+$/.test(digitOnly)) {
    const val = Number(digitOnly);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  const tokens = trimmed
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/\band\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let parsedAny = false;

  for (const tok of tokens) {
    if (NUMBER_UNIT_VALUES[tok] !== undefined) {
      current += NUMBER_UNIT_VALUES[tok];
      parsedAny = true;
    } else if (tok === 'hundred') {
      current = (current || 1) * 100;
      parsedAny = true;
    } else if (NUMBER_SCALE_VALUES[tok] !== undefined) {
      total += (current || 1) * NUMBER_SCALE_VALUES[tok];
      current = 0;
      parsedAny = true;
    } else {
      return null;
    }
  }

  const result = total + current;
  return parsedAny && result > 0 ? result : null;
}

function formatRelativeTimeStamp(numVal: number, rawUnit: string): string {
  const unitLow = rawUnit.toLowerCase();
  const unitUpper =
    unitLow.startsWith('centur')
      ? numVal === 1
        ? 'CENTURY'
        : 'CENTURIES'
      : unitLow.startsWith('decade')
        ? numVal === 1
          ? 'DECADE'
          : 'DECADES'
        : numVal === 1
          ? 'YEAR'
          : 'YEARS';

  const fullFormatted = `${numVal.toLocaleString('en-US')} ${unitUpper} AGO`;
  if (fullFormatted.length <= 16) return fullFormatted;

  if (numVal >= 1_000_000 && numVal % 1_000_000 === 0) {
    const mStr = `${numVal / 1_000_000}M ${unitUpper} AGO`;
    if (mStr.length <= 16) return mStr;
  }
  if (numVal >= 1_000 && numVal % 1_000 === 0) {
    const kStr = `${numVal / 1_000}K ${unitUpper} AGO`;
    if (kStr.length <= 16) return kStr;
  }
  const compactDigits = `${numVal} ${unitUpper} AGO`;
  if (compactDigits.length <= 16) return compactDigits;
  return fullFormatted.slice(0, 16).trim();
}

/**
 * Deterministic year / short-date / relative-time opener detector:
 * - Relative-time openers ("Thirty thousand years ago" -> "30,000 YEARS AGO", "a century ago" -> "1 CENTURY AGO", <= 16 chars)
 * - 3- or 4-digit year preceded by in/by/since/until/of or at clause start ("1215", "800")
 * - Year with era marker ("44 BC", "AD 800", "44 BCE", "800 CE")
 * - Month + year ("October 1918" -> "OCT 1918")
 * Excludes decades ("the 1920s") and non-ago centuries ("the 15th century").
 */
export function extractYearStampFromText(text: string): YearStampMatch | null {
  const raw = (text || '').trim();
  if (!raw) return null;

  // 0. Relative-time opener ("Thirty thousand years ago,", "30,000 years ago,", "A century ago,", "Two centuries ago,")
  const relRx =
    /(?:^|[.!?;:—–]\s*)(?:(?:about|nearly|almost|over|around|roughly|more\s+than|some)\s+)?((?:a|an|\d[\d,]*|[a-z-]+(?:\s+(?:and\s+)?[a-z-]+){0,4}))\s+(years?|centur(?:y|ies)|decades?)\s+ago(?=$|[\s,.;:!?—–])/i;
  const relMatch = raw.match(relRx);
  if (relMatch) {
    const parsedNum = parseEnglishNumberWords(relMatch[1]);
    if (parsedNum !== null) {
      const display = formatRelativeTimeStamp(parsedNum, relMatch[2]);
      return { display, canonicalKey: `REL:${display}` };
    }
  }

  // Mask decades ("the 1920s", "1930s") and ordinal centuries ("the 15th century") so they are never stamped
  const masked = raw
    .replace(/\b(?:the\s+)?\d{2,4}s\b/gi, ' __DECADE__ ')
    .replace(/\b(?:the\s+)?(?:\d+(?:st|nd|rd|th)|[a-z-]+)\s+century\b/gi, ' __CENTURY__ ');

  // 1. Month + optional day + 3- or 4-digit year (e.g. "October 1918" -> "OCT 1918", "August 15, 1977" -> "AUG 15, 1977")
  const monthYearRx =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?:\s+(\d{1,2}),?)?\s+(\d{3,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const mm = masked.match(monthYearRx);
  if (mm) {
    const abbr = MONTH_ABBREV_MAP[mm[1].toLowerCase()] || mm[1].slice(0, 3).toUpperCase();
    const day = mm[2];
    const yr = mm[3];
    const display = (day ? `${abbr} ${day}, ${yr}` : `${abbr} ${yr}`).slice(0, 12).trim();
    return { display, canonicalKey: display };
  }

  // 2. Era-marked year: "AD 800" / "CE 800" or "44 BC" / "44 BCE" / "800 AD" / "800 CE"
  const prefixEraRx = /\b(AD|CE)\s+(\d{1,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const pe = masked.match(prefixEraRx);
  if (pe) {
    const marker = pe[1].toUpperCase();
    const num = pe[2];
    const display = `${marker} ${num}`.slice(0, 12).trim();
    return { display, canonicalKey: `${marker} ${num}` };
  }

  const suffixEraRx = /\b(\d{1,4})\s*(BCE|BC|CE|AD)\b/i;
  const se = masked.match(suffixEraRx);
  if (se) {
    const num = se[1];
    const marker = se[2].toUpperCase();
    const display = `${num} ${marker}`.slice(0, 12).trim();
    return { display, canonicalKey: `${num} ${marker}` };
  }

  // 3. 3- or 4-digit year preceded by in/by/since/until/of/on/during/from/around/circa (with optional early/mid/late/season qualifier) OR at clause start
  const barePrepositionRx =
    /(?:^|[.!?;:—–,\s])(?:in|by|since|until|of|on|during|from|around|circa)\s+(?:(?:the\s+)?(?:early|mid|late|summer|winter|spring|autumn|fall)[-\s]+(?:(?:summer|winter|spring|autumn|fall)\s+)?(?:of\s+)?)?(\d{3,4})\b(?!s\b|\s*(?:st|nd|rd|th)\b|\s+(?:centur|years?|months?|days?|hours?|minutes?|miles?|feet|meters?|kilometers?|rounds?|ships?|soldiers?|barons?|knights?|men|women|people|troops?|books?|scrolls?|pages?))/i;
  const bp = masked.match(barePrepositionRx);
  if (bp) {
    const numVal = Number(bp[1]);
    if (numVal >= 100 && numVal <= 2999) {
      return { display: bp[1], canonicalKey: bp[1] };
    }
  }

  const clauseStartYearRx =
    /(?:^|[.!?;:—–-]\s*)(\d{3,4})(?=\s*[,:\-—]|\s+(?:was|were|saw|marked|brought|began|ended|became)\b)(?!s\b|\s*(?:st|nd|rd|th)\b)/i;
  const cs = masked.match(clauseStartYearRx);
  if (cs) {
    const numVal = Number(cs[1]);
    if (numVal >= 100 && numVal <= 2999) {
      return { display: cs[1], canonicalKey: cs[1] };
    }
  }

  return null;
}

export function resolveYearStampTargets(
  plannedScenes: Array<{ index: number; beats?: Array<{ beatIndex: number; textSpan?: string }> }>,
  yearStampEnabled = true
): YearStampBeatTarget[] {
  if (!yearStampEnabled) return [];
  const targets: YearStampBeatTarget[] = [];
  let lastCanonicalKey = '';
  for (const sc of plannedScenes) {
    for (const b of sc.beats || []) {
      const m = extractYearStampFromText(b.textSpan || '');
      if (!m) continue;
      if (m.canonicalKey === lastCanonicalKey) continue;
      lastCanonicalKey = m.canonicalKey;
      targets.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        year: m.display,
        canonicalKey: m.canonicalKey,
      });
    }
  }
  return targets;
}

export function applyMinimumStampBeatDurations(
  plannedScenes: PlannedClipScene[],
  yearStampEnabled: boolean
): PlannedClipScene[] {
  if (!yearStampEnabled) return plannedScenes;
  const targets = resolveYearStampTargets(plannedScenes, true);
  if (targets.length === 0) return plannedScenes;
  const targetKeys = new Set(targets.map((t) => `${t.sceneIndex}:${t.beatIndex}`));

  return plannedScenes.map((sc) => {
    const beats = sc.beats ? sc.beats.map((b) => ({ ...b })) : [];
    if (beats.length < 2) return sc;

    for (let i = 0; i < beats.length - 1; i++) {
      if (!targetKeys.has(`${sc.index}:${beats[i].beatIndex}`)) continue;
      const cur = beats[i].estimatedSeconds || 0;
      if (cur >= 1.8) continue;

      let needed = Math.round((1.8 - cur) * 10) / 10;
      for (let j = i + 1; j < beats.length && needed > 0; j++) {
        const donor = beats[j].estimatedSeconds || 0;
        const floor =
          isFullClauseText(beats[j].textSpan || '') || isStandaloneDatePhrase(beats[j].textSpan || '')
            ? 0.6
            : 1.0;
        const spare = Math.max(0, Math.round((donor - floor) * 10) / 10);
        if (spare <= 0) continue;
        const borrow = Math.min(needed, spare);
        beats[j].estimatedSeconds = Math.round((donor - borrow) * 10) / 10;
        beats[i].estimatedSeconds = Math.round((beats[i].estimatedSeconds + borrow) * 10) / 10;
        needed = Math.round((needed - borrow) * 10) / 10;
      }
    }

    return {
      ...sc,
      beats,
      estimatedSeconds: Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10,
    };
  });
}

function pickPaletteColorForPlate(
  colorPalette: string | undefined,
  preferDarkInkOnLightPlate: boolean
): string {
  const raw = (colorPalette || '').trim();
  const candidates = raw
    .split(/,|;|\band\b|\bwith\b|\bplus\b/i)
    .map((s) =>
      s
        .replace(/\b(?:tones?|hues?|shades?|palette|accents?|muted|soft|rich|cohesive|natural|primarily|base)\b/gi, '')
        .replace(/[^a-zA-Z\s-]/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    )
    .filter((s) => s.length >= 3 && s.split(/\s+/).length <= 3);

  const isLightInk = (c: string): boolean =>
    /\b(?:cream|ivory|parchment|gold|amber|yellow|silver|whites?|off-white|bone|ochre|champagne|sand|frost|snow)\b/i.test(c) &&
    !/\b(?:dark|deep|charcoal|black|mud|muddy|grey|gray|ash|dull|muted|mid|brown|rusty|sepia)\b/i.test(c);
  const isDarkInk = (c: string): boolean =>
    /\b(?:black|charcoal|obsidian|ink|slate|dark|deep|brown|sepia|crimson|burgundy|navy|iron|bronze|umber|soot)\b/i.test(c) &&
    !/\b(?:pale|light|cream|ivory|white|silver|off-white|bone|champagne|sand|frost|snow|bright)\b/i.test(c);

  if (preferDarkInkOnLightPlate) {
    return candidates.find(isDarkInk) || 'deep charcoal ink';
  }
  return candidates.find(isLightInk) || 'warm ivory';
}

/**
 * Code-only typography lookup table mapped from story era and art style (never shown to the model).
 */
export function resolveYearStampTypography(bible: {
  era?: string;
  worldStyle?: string;
  styleFamily?: VisualStyleFamily;
  colorPalette?: string;
  yearStampTypography?: StoryBibleYearStampTypography;
}): StoryBibleYearStampTypography {
  if (
    bible.yearStampTypography?.fontStyle &&
    bible.yearStampTypography?.color &&
    bible.yearStampTypography?.plate &&
    !/era-matched/i.test(bible.yearStampTypography.fontStyle)
  ) {
    const existingPlate = bible.yearStampTypography.plate;
    const isLightExistingPlate = /\b(?:cream|parchment|stone|limestone|deckled|ivory|paper|light|tan)\b/i.test(existingPlate);
    const fixedColor = pickPaletteColorForPlate(
      `${bible.yearStampTypography.color}, ${bible.colorPalette || ''}`,
      isLightExistingPlate
    );
    return {
      ...bible.yearStampTypography,
      color: fixedColor,
    };
  }

  const ws = (bible.worldStyle || '').toLowerCase();
  const era = (bible.era || '').toLowerCase();
  const fam = bible.styleFamily || classifyVisualStyleFamily(ws);

  const yearNumMatch = era.match(/\b(\d{3,4})\b/);
  const eraYear = yearNumMatch ? Number(yearNumMatch[1]) : null;
  const isPrehistoric =
    /\b(?:years?\s+ago|paleolithic|upper\s+paleolithic|ice\s+age|stone\s+age|pleistocene|neolithic|prehistoric)\b/.test(era);
  const isAntiquity =
    !isPrehistoric &&
    (/\b(?:bc|bce|ancient|antiquity|classical|roman|greek|hellenistic|egypt|pharaoh|babylon|mesopotamia|bronze\s+age)\b/.test(era) ||
      (eraYear !== null && eraYear < 500 && !/\bad\s*[5-9]\d{2}\b/.test(era)));
  const isMedieval =
    !isPrehistoric &&
    !isAntiquity &&
    (/\b(?:medieval|middle\s+ages|feudal|knight|baron|magna\s+carta|king\s+john|crusade|dark\s+ages|illuminated)\b/.test(era) ||
      (eraYear !== null && eraYear >= 500 && eraYear < 1500));
  const isRenaissanceEarlyModern =
    !isPrehistoric &&
    !isAntiquity &&
    !isMedieval &&
    (/\b(?:renaissance|tudor|elizabethan|baroque|enlightenment|georgian|colonial|1[5-7]\d{2}|18[0-4]\d)\b/.test(era) ||
      (eraYear !== null && eraYear >= 1500 && eraYear < 1850));
  const isEarlyPhotoDoc =
    !isPrehistoric &&
    !isAntiquity &&
    !isMedieval &&
    !isRenaissanceEarlyModern &&
    (/\b(?:victorian|edwardian|wwi|ww1|world\s+war|wwii|ww2|18[5-9]\d|19[0-6]\d|apollo|space\s+race|archival|documentary)\b/.test(
      `${era} ${ws}`
    ) ||
      (eraYear !== null && eraYear >= 1850 && eraYear <= 1969));

  let fontStyle = 'clean sans serif lettering';
  let plate = 'a dark matte banner';
  let lightPlate = false;

  if (/\b(?:ps1|low[-\s]?poly|retro\s+3d|pixel|n64|90s\s+game)\b/.test(ws)) {
    fontStyle = 'blocky pixel lettering';
    plate = 'a beveled dark slate frame';
  } else if (isCartoonOrAnimatedStyle(ws) || /\b(?:cartoon|rubber[-\s]?hose|193\ds\s+animation)\b/.test(ws)) {
    fontStyle = 'bold hand-lettered display type';
    plate = 'a crisp cream-tinted flat ribbon plaque';
    lightPlate = true;
  } else if (/\b(?:anime|manga|ghibli|cel[-\s]?shaded)\b/.test(ws)) {
    fontStyle = 'clean brush script';
    plate = 'a slender matte charcoal banner';
  } else if (fam === 'minimalist_flat') {
    fontStyle = 'clean geometric sans serif';
    plate = 'a dark flat matte bar';
  } else if (fam === 'stop_motion') {
    fontStyle = 'embossed tactile block lettering';
    plate = 'a dark stitched matte strip';
  } else if (fam === 'illustration_2d') {
    if (isMedieval) {
      fontStyle = 'hand-lettered uncial script';
      plate = 'a worn parchment strip';
      lightPlate = true;
    } else if (isAntiquity || isPrehistoric) {
      fontStyle = isPrehistoric ? 'rough carved stone capitals' : 'carved Roman capitals';
      plate = 'a weathered stone slab';
      lightPlate = true;
    } else {
      fontStyle = 'bold ink serif lettering';
      plate = 'a deckled cream strip';
      lightPlate = true;
    }
  } else if (isPrehistoric) {
    fontStyle = 'rough carved serif capitals';
    plate = 'a weathered limestone slab';
    lightPlate = true;
  } else if (isAntiquity) {
    fontStyle = 'carved serif capitals';
    plate = 'a weathered limestone slab';
    lightPlate = true;
  } else if (isMedieval) {
    fontStyle = 'hand-lettered gothic script';
    plate = 'a worn parchment strip';
    lightPlate = true;
  } else if (isRenaissanceEarlyModern) {
    fontStyle = 'engraved classic serif';
    plate = 'an aged vellum ribbon strip';
    lightPlate = true;
  } else if (isEarlyPhotoDoc) {
    fontStyle = 'plain typewriter serif';
    plate = 'a dark archival banner';
  } else {
    fontStyle = 'crisp archival sans serif';
    plate = 'a dark matte slate banner';
  }

  return {
    fontStyle,
    color: pickPaletteColorForPlate(bible.colorPalette, lightPlate),
    plate,
  };
}
