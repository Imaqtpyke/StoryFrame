import { VisualStyleFamily } from '../types';

/**
 * Normalizes unicode dashes and smart quotes without corrupting CLI-style aspect flags (--ar 9:16).
 */
export function normalizeUnicodeAndDashes(text: string): string {
  if (!text) return '';
  return text
    .replace(/[\u2014\u2013]/g, ', ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+--(?![a-z0-9])\s*/gi, ', ')
    .replace(/\s+--$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const PRESERVED_MIXED_CASE_TOKENS: Record<string, string> = {
  lidar: 'LiDAR',
  wifi: 'WiFi',
  ios: 'iOS',
  ipad: 'iPad',
  iphone: 'iPhone',
  imac: 'iMac',
  macos: 'macOS',
  ebay: 'eBay',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  openai: 'OpenAI',
  storyframe: 'StoryFrame',
};

/**
 * Converts internal snake_case or camelCase identifiers into clean human-readable names.
 */
export function formatEntityDisplayName(rawId: string): string {
  const repaired = (rawId || '')
    .replace(/\bLi\s+DAR\b/g, 'LiDAR')
    .replace(/\bWi\s+Fi\b/g, 'WiFi')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!repaired) return '';

  return repaired
    .split(' ')
    .flatMap((token) => {
      const preserved = PRESERVED_MIXED_CASE_TOKENS[token.toLowerCase()];
      if (preserved) return [preserved];
      return token
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .split(' ')
        .filter(Boolean)
        .map((word) => {
          const innerPreserved = PRESERVED_MIXED_CASE_TOKENS[word.toLowerCase()];
          if (innerPreserved) return innerPreserved;
          return word.length > 0 ? word[0].toUpperCase() + word.slice(1) : '';
        });
    })
    .join(' ');
}

/**
 * Classifies a requested visual style string into its native visual family
 * so Stickman / 2D / Stop-Motion / 3D styles never get unwanted photoreal camera lens jargon.
 */
export function classifyVisualStyleFamily(styleText = ''): VisualStyleFamily {
  const low = styleText.toLowerCase();
  if (
    /\b(?:stick\s*man|stick\s*figure|stickman|minimalist\s*flat|line\s*art|simple\s*vector|doodle|whiteboard)\b/.test(
      low
    )
  ) {
    return 'minimalist_flat';
  }
  if (
    /\b(?:clay|claymation|stop[\s-]*motion|felt|puppet|papercraft|origami)\b/.test(low) ||
    (/\b(?:diorama|miniature\s*set)\b/.test(low) &&
      !/\b(?:wes\s+anderson|live[\s-]*action|photography|photoreal|35mm|film\s+still|diorama[\s-]*like|miniature\s+aesthetic|cinematic\s+live|anime|watercolor|illustration)\b/.test(
        low
      ))
  ) {
    return 'stop_motion';
  }
  if (
    /\b(?:stylized\s*3d|ps1|low[\s-]*poly|pixelated\s*3d|blender|unreal|cgi|pixar|voxel|3d\s*animation|3d\s*render)\b/.test(
      low
    )
  ) {
    return 'stylized_3d';
  }
  if (
    /\b(?:anime|manga|2d|illustration|cartoon|rubber[\s-]*hose|watercolor|gouache|sketch|charcoal|ink\s*wash|comic|graphic\s*novel|oil\s*painting|woodcut|risograph|cel[\s-]*shaded)\b/.test(
      low
    )
  ) {
    return 'illustration_2d';
  }
  return 'photoreal';
}

/**
 * Detects cartoon / cel-animated / hand-drawn humorous styles requiring cartoon craft vocabulary.
 */
export function isCartoonOrAnimatedStyle(styleText = ''): boolean {
  const low = styleText.toLowerCase();
  return /\b(?:cartoon|rubber[\s-]*hose|cel[\s-]*animated|cel[\s-]*animation|2d\s+animation|animated\s+(?:series|short|comedy)|saturday\s+morning|slapstick|looney|fleischer|1930s\s+(?:animation|hand[\s-]*drawn))\b/.test(
    low
  );
}

/**
 * Returns positive craft wording native to each style family.
 */
export function getStyleNativeRenderCue(styleFamily: VisualStyleFamily, artStyle = ''): string {
  if (isCartoonOrAnimatedStyle(artStyle)) {
    return 'Bold cartoon outlines, squash and stretch, big expressive eyes, exaggerated poses, motion lines, and bouncy stance.';
  }
  switch (styleFamily) {
    case 'minimalist_flat':
      return 'Clean expressive ink-line drawing with bold silhouettes and crisp readable facial expressions.';
    case 'stop_motion':
      return 'Handcrafted tactile miniature surfaces, physical armature lighting, and tangible material textures.';
    case 'stylized_3d':
      return 'Cohesive stylized 3D shading and sculpted geometry faithful to the requested rendering aesthetic.';
    case 'illustration_2d':
      return 'Hand-drawn 2D linework and cohesive artistic brushwork faithful to the requested illustration medium.';
    case 'photoreal':
    default:
      return artStyle ? `Faithful to ${artStyle}.` : 'Grounded natural optics and tactile realism.';
  }
}

/**
 * Strips any stray video camera movement or audio directives from still Start Frames / Image prompts
 * without chopping or mangling surrounding character/scene prose.
 */
export function sanitizeMotionForStillFrame(text: string): string {
  if (!text) return '';
  return normalizeUnicodeAndDashes(
    text
      .replace(/\b(?:Audio|Sound\s*Design|SFX|Dialogue)\s*:\s*[^.\n]+(?:[.?!]|$)/gi, ' ')
      .replace(/\bcamera\s+(?:[a-z]+ly\s+)?(?:pans?|tilts?|tracks?|dollies|pushes?\s*in|pulls?\s*back|zooms?|glides?|rotates?|sweeps?)[^.,;]*[.,;]?\s*/gi, '')
      .replace(/\b(?:slow|smooth|subtle|dramatic)\s+(?:push[\s-]*in|pull[\s-]*back|pan|tilt|zoom|tracking\s+shot|dolly\s+shot)\b[.,;]?\s*/gi, '')
      .replace(/\b(?:motion\s+blur|directional\s+blur|cuts?\s+to\s+black|cuts?\s+to\s+absolute\s+darkness)\b[.,;]?\s*/gi, '')
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([.,;!?])/g, '$1')
      .trim()
  );
}

/**
 * Strips baked-in lighting clauses (e.g. "bright even lighting", "soft even lighting",
 * "dramatic chiaroscuro lighting") from an artStyle string without corrupting non-lighting style words.
 */
export function stripLightingFromArtStyle(style: string): string {
  if (!style) return '';
  return style
    .replace(
      /(?:,\s*|\s+)(?:with|under|in)\s+(?:[a-z0-9-]+\s+){0,4}(?:lighting|illumination|daylight|sunlight|moonlight|candlelight|chiaroscuro|rim\s+light(?:ing)?|key\s+light(?:ing)?|backlight(?:ing)?)\b(?=\s*(?:,|\.|;|$))/gi,
      ''
    )
    .replace(
      /(?:^|,\s*)(?:[a-z0-9-]+\s+){0,4}(?:lighting|illumination|chiaroscuro|rim\s+light(?:ing)?|key\s+light(?:ing)?|backlight(?:ing)?)\s*(?=,|\.|;|$)/gi,
      ''
    )
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/^[\s,;:.]+|[\s,;]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Returns true ONLY when the user explicitly requests a flat/minimalist solid-backdrop style
 * (e.g. stickman, stick figure, whiteboard, infographic, solid background, plain backdrop, diagram).
 */
export function userExplicitlyRequestsSolidBackdrop(style?: string): boolean {
  const low = (style || '').trim().toLowerCase();
  if (!low) return false;
  return /\b(?:stick\s*man|stick\s*figure|stickman|whiteboard|infographic|diagram|solid[\s-]*color\s+(?:background|backdrop)|solid\s+(?:background|backdrop)|plain\s+(?:background|backdrop)|blank\s+(?:background|backdrop|studio\s+background)|flat\s+solid\s+(?:background|backdrop))\b/.test(
    low
  );
}

/**
 * Strips solid-color / plain / blank backdrop phrases from artStyle and exterior location locks
 * unless the user explicitly requested a flat/solid-backdrop style.
 */
export function stripSolidBackdropPhrases(text: string, allowSolidBackdrop = false): string {
  if (allowSolidBackdrop || !text) return text;
  const solidPhrase =
    '(?:high[\\s-]*contrast,?\\s+)?(?:(?:vibrant|saturated|bright|bold|flat|stark|rich|deep|warm|cool|pastel|solid)\\s+){0,3}(?:(?:red|orange|yellow|green|blue|purple|violet|pink|teal|cyan|magenta|cobalt|indigo|crimson|amber|gold|golden|ochre|turquoise|black|white|grey|gray|brown|beige|cream)\\s+)?(?:solid[\\s-]*color\\s+(?:background|backdrop)(?:\\s+sky)?|solid\\s+(?:background|backdrop)\\s+sky|solid\\s+(?:background|backdrop)|plain\\s+(?:background|backdrop)|blank\\s+(?:studio\\s+)?(?:background|backdrop)|flat\\s+solid\\s+(?:background|backdrop))';
  const prepWithAndRe = new RegExp(
    `\\b(with)\\s+(?:(?:a|an|the)\\s+)?${solidPhrase}\\s+and\\s+`,
    'gi'
  );
  const prepClauseRe = new RegExp(
    `(?:,\\s*|\\s+)(?:with|against|on|under|beneath|in|set\\s+against)\\s+(?:(?:a|an|the)\\s+)?${solidPhrase}\\b`,
    'gi'
  );
  const standaloneRe = new RegExp(
    `(?:^|,\\s*|\\s+)${solidPhrase}(?:\\s+(?:above|behind|over|across|beyond))?\\b(?=\\s*(?:,|\\.|;|\\band\\b|$|\\w))`,
    'gi'
  );
  const cleaned = text
    // Preserve "with" when a solid-backdrop phrase is first in a "with <backdrop> and <feature>" pair
    .replace(prepWithAndRe, '$1 ')
    // Strip phrases like "beneath/under/against/on/with/in [a] [high-contrast, saturated <color>] solid[-color] background sky / backdrop"
    .replace(prepClauseRe, '')
    // Strip standalone clauses like "high-contrast, saturated solid-color background" or "solid-color background sky above rooftops"
    .replace(standaloneRe, (match, offset, full) => {
      const before = full.slice(0, offset);
      if (match.startsWith(',') && before.trim()) return ', ';
      return '';
    })
    // Clean up orphaned "and"/"with"/"against" (plus optional article "a"/"an"/"the") right before punctuation or end of string
    .replace(/(?:,\s*|\s+)\b(?:and|with|against|under|beneath)(?:\s+(?:a|an|the))?\s*(?=[,.;]|$)/gi, '')
    // Normalize repeated commas, spacing, and leading/trailing punctuation
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[\s,;:.]+|[\s,;]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned;
}

const ALLOWED_CONSECUTIVE_DUPLICATE_WORDS = new Set([
  'had',
  'that',
  'very',
  'so',
  'no',
  'bye',
  'ha',
  'yes',
  'well',
  'now',
  'there',
]);

/**
 * Collapses accidental consecutive duplicate words at location/noun boundaries
 * (case-insensitive, preserving the first token's casing), while keeping a
 * small allowlist of valid English doublings intact.
 */
export function collapseConsecutiveDuplicateWords(text: string): string {
  if (!text) return text;
  let current = text;
  while (true) {
    let changed = false;
    const next = current.replace(/\b([A-Za-z]{2,})\s+\1\b/gi, (match, word: string) => {
      if (ALLOWED_CONSECUTIVE_DUPLICATE_WORDS.has(word.toLowerCase())) {
        return match;
      }
      changed = true;
      return word;
    });
    current = next;
    if (!changed) break;
  }
  return current;
}

/**
 * Strips leaked graphic overlay / title-card / corner bar / upper-frame lettering
 * sentences or clauses that display or read a 4-digit year when year stamps are
 * disallowed. Leaves normal historical prose (e.g. "in 1971", "a 1971 propeller plane")
 * untouched.
 */
export function stripLeakedYearStampOverlay(text: string, allowYearStamp: boolean): string {
  if (allowYearStamp || !text) return text;

  const overlaySubject =
    '(?:(?:a|an|the)\\s+)?(?:[a-z0-9-]+\\s+){0,4}(?:title[\\s-]*card|year[\\s-]*stamp(?:\\s+overlay)?|corner\\s+(?:bar|badge|banner|label|stamp|card|overlay|text|lettering)|(?:upper|lower|top|bottom)[\\s-]*(?:frame|third|corner|edge|left|right)?\\s*(?:overlay|text|lettering|bar|banner|card|title)|foreground\\s+(?:overlay|text|lettering)|graphic\\s+overlay|text\\s+overlay|screen\\s+overlay|overlay\\s+(?:text|lettering|bar|card|banner)|on[\\s-]*screen\\s+(?:text|year|title|stamp|overlay|lettering)|date[\\s-]*stamp|time[\\s-]*stamp)';

  const overlayYearClause = `${overlaySubject}(?:\\s+(?:in|at|on|along|near|of|across|matching)\\s+[^.,;!?]{1,50}?)?\\s*(?::|displays?|displaying|displayed|reads?|reading|shows?|showing|shown|stating|states?|bearing|bears?|featuring|features?|with\\s+(?:the\\s+)?year)\\s*(?:the\\s+year\\s+)?["'“”]?\\b[12]\\d{3}\\b["'“”]?(?:\\s+(?:in|at|on|along|matching|styled)[^.,;!?]{0,40})?`;

  const sentenceRe = new RegExp(`(?:^|(?<=[.!?]\\s))\\s*${overlayYearClause}[.!?]*`, 'gi');
  const inlineClauseRe = new RegExp(
    `(?:(?:,\\s*|\\s+)(?:with|and|plus|featuring)\\s+)?${overlayYearClause}(?=\\s*(?:[.,;!?]|$))`,
    'gi'
  );

  return text
    .replace(sentenceRe, ' ')
    .replace(inlineClauseRe, (match, offset: number, full: string) => {
      const trimmed = match.trimStart();
      if (trimmed.startsWith(',') && offset > 0 && full.slice(0, offset).trim()) {
        return '';
      }
      return ' ';
    })
    .replace(/,\s*\./g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[\s,;:.]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function escapeRegExpLocal(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips leaked Continuity Sheet metadata tags and parenthetical sheet-echo dumps
 * from generated prompt prose while leaving normal prose (e.g. "exterior wall",
 * "interior design") and short legitimate parentheses untouched.
 */
export function stripLeakedSheetTagsAndParentheticalEchoes(
  text: string,
  knownEntityNames?: string[]
): string {
  if (!text) return '';

  let cleaned = text;

  // 1. Strip parenthetical sheet-echo dumps immediately following known entity names
  //    when the parenthetical starts with Exterior/Interior or is >= 5 words long.
  const entityNames = (knownEntityNames || [])
    .map((n) => (n || '').trim())
    .filter((n) => n.length >= 2)
    .sort((a, b) => b.length - a.length);

  if (entityNames.length > 0) {
    const escapedNames = Array.from(new Set(entityNames.map(escapeRegExpLocal))).join('|');
    const entityParenRe = new RegExp(`(\\b(?:${escapedNames}))\\s*\\(([^()]*)\\)`, 'gi');
    cleaned = cleaned.replace(entityParenRe, (match, entity: string, inner: string) => {
      const innerTrim = inner.trim();
      if (!innerTrim) return entity;
      const startsWithLocTag = /^(?:exterior|interior)\b/i.test(innerTrim);
      const wordCount = innerTrim.split(/\s+/).filter(Boolean).length;
      if (startsWithLocTag || wordCount >= 5) {
        return entity;
      }
      return match;
    });

    // 1b. Unwrap awkward "<description> (<Exact Entity Name>)" parenthetical echoes into clean prose.
    //     If the exact name already appears outside the parens, drop the redundant parenthetical;
    //     otherwise replace "(Exact Name)" with ", Exact Name" or natural inline phrasing.
    const reverseEntityParenRe = new RegExp(`\\s*\\(\\s*(${escapedNames})\\s*\\)`, 'gi');
    cleaned = cleaned.replace(reverseEntityParenRe, (match, entityName: string, offset: number, full: string) => {
      const outside = `${full.slice(0, offset)} ${full.slice(offset + match.length)}`;
      const alreadyNamed = new RegExp(`\\b${escapeRegExpLocal(entityName.trim())}\\b`, 'i').test(outside);
      if (alreadyNamed) return '';
      const before = full.slice(0, offset).trimEnd();
      if (!before || /[,;:—–]$/.test(before)) return ` ${entityName.trim()}`;
      return `, ${entityName.trim()}`;
    });
  }

  // 2. Strip any remaining standalone parenthetical starting with Exterior/Interior metadata
  cleaned = cleaned.replace(/\(\s*(?:exterior|interior)(?:\s*[:,\-]\s*|\s+)[^()]*\)/gi, '');
  cleaned = cleaned.replace(/\(\s*(?:exterior|interior)\s*\)/gi, '');

  // 3. Strip bracketed [Exterior] / [Interior] / [EXTERIOR] / [INTERIOR] tags anywhere
  cleaned = cleaned.replace(/\[\s*(?:exterior|interior)\s*\]/gi, '');

  // 4. Strip leaked capitalized/uppercase location metadata prefixes right after framing/setting
  //    prepositions (e.g. "Setting is Exterior dusty unpaved dirt road" -> "Setting is dusty unpaved dirt road").
  //    Leaves normal lowercase prose like "exterior wall" or "interior design" untouched.
  cleaned = cleaned.replace(
    /(\b(?:setting\s+is|setting|location|set\s+(?:at|in|on|inside|outside)|(?:(?:establishing|wide|medium|close[\s-]*up)\s+)?shot\s+of|view\s+of|at|in|inside|on|onto|into|of|outside|across|along|from|near|within|through|towards?|featuring|showing|depicting)\s*[:\-]?\s+)(exterior|interior)(?:\s*[:\-]\s*|\s+)(?=[A-Za-z])/gi,
    (match, prefix: string, tag: string) => {
      if (!/^(?:Exterior|Interior|EXTERIOR|INTERIOR)$/.test(tag)) {
        return match;
      }
      return prefix;
    }
  );

  // 5. Also strip explicit labeled metadata prefixes like "Exterior: " or "Interior: " at sentence/clause start
  cleaned = cleaned.replace(/(^|[.!?]\s+)(Exterior|Interior|EXTERIOR|INTERIOR)\s*[:\-]\s*/g, '$1');

  // 6. Clean up dangling punctuation and whitespace
  return cleaned
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/,\s*,+/g, ', ')
    .replace(/,\s*([.;!?])/g, '$1')
    .replace(/([;:])\s*,/g, '$1')
    .replace(/^\s*[,;]+\s*/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const DANGLING_TITLE_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'and',
  'but',
  'or',
  'as',
  'by',
  'from',
]);

function stripWrappingQuotes(text: string): string {
  let out = text.trim();
  while (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    const isQuotePair =
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === '\u201C' && last === '\u201D') ||
      (first === '\u2018' && last === '\u2019');
    if (isQuotePair) {
      out = out.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return out;
}

function stripDanglingTitleWords(words: string[]): string[] {
  const result = [...words];
  while (result.length > 1) {
    const lastClean = result[result.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (DANGLING_TITLE_WORDS.has(lastClean)) {
      result.pop();
    } else {
      break;
    }
  }
  return result;
}

/**
 * Condenses raw or synopsis-length story titles into a concise 2-6 word headline
 * while leaving valid short titles untouched.
 */
export function sanitizeStoryTitle(rawTitle: string | undefined, fallbackText?: string): string {
  const cleaned = stripWrappingQuotes((rawTitle || '').replace(/\s+/g, ' ').trim());

  if (!cleaned) {
    const fallbackClean = stripWrappingQuotes((fallbackText || '').replace(/\s+/g, ' ').trim());
    if (!fallbackClean) return 'Untitled Story';
    const fallbackFirstSentence = fallbackClean
      .split(/[.!?]\s+/)[0]
      .replace(/[.!?:;,]+$/g, '')
      .trim();
    const fallbackWords = fallbackFirstSentence.split(/\s+/).filter(Boolean).slice(0, 6);
    if (fallbackWords.length === 0) return 'Untitled Story';
    return stripDanglingTitleWords(fallbackWords).join(' ').replace(/[.!?:;,]+$/g, '').trim() || 'Untitled Story';
  }

  let title = cleaned.split(/[.!?]\s+/)[0].replace(/[.!?:;,]+$/g, '').trim();
  const words = title.split(/\s+/).filter(Boolean);

  if (title.length > 70 || words.length > 8) {
    const clauseParts = title.split(/\s*[:;\u2014\u2013]\s*/);
    if (clauseParts.length > 1) {
      const firstClause = clauseParts[0].trim();
      const firstClauseWords = firstClause.split(/\s+/).filter(Boolean);
      if (firstClauseWords.length >= 2 && firstClauseWords.length <= 6) {
        return stripDanglingTitleWords(firstClauseWords)
          .join(' ')
          .replace(/[.!?:;,]+$/g, '')
          .trim();
      }
    }
    const trimmedWords = stripDanglingTitleWords(words.slice(0, 6));
    title = trimmedWords.join(' ').replace(/[.!?:;,]+$/g, '').trim();
  }

  return title || 'Untitled Story';
}
