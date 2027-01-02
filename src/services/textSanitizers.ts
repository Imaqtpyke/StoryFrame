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
