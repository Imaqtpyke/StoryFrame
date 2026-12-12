import {
  Beat,
  Scene,
  StyleProfile,
  StoryFormat,
  GenerationMode,
  ThumbnailData,
  CtaPlatform,
  CtaModality,
  CtaEngagementType,
  CtaPromptData,
  VisualStyleFamily,
} from '../types';
import { extractGeographicAnchor } from './beatSplitting';
import {
  buildCompactCharacterAnchor,
  buildSharedContextIgnoreTokens,
  CHARACTER_ANCHOR_MAX_WORDS,
  classifyVisualStyleFamily,
  computeVisualPromptSimilarity,
  expandEntityKeysInPrompt,
  hasDistinctMontageFocalSubject,
  isMonochromeStyle,
  normalizeUnicodeAndDashes,
  sanitizeAudioFromLighting,
  sanitizeMonochromeLighting,
  sanitizePromptGrammarAndTypos,
  sanitizeSharedVisualStyle,
  sanitizeStyleForEra,
  stripLeadingOrientationPrefixes,
  stripTransientExpressionsAndPoses,
} from './beatProgressionEngine';

export { classifyVisualStyleFamily };

export type TargetModel = 'universal' | 'midjourney' | 'kling' | 'runway' | 'luma';

export interface CompiledPrompt {
  targetModel: TargetModel;
  promptText: string;
  negativePrompt?: string;
  parameters?: Record<string, string>;
  budgetWordCount: number;
  wordCount: number;
}

export interface LintIssue {
  id: string;
  severity: 'warning' | 'info';
  message: string;
  suggestion?: string;
  sceneIndex: number;
  beatIndex?: number;
}

// classifyVisualStyleFamily is canonically defined in beatProgressionEngine.ts and re-exported above.

/**
 * Returns style-native rendering cues tailored to the medium and modality.
 */
export function getStyleNativeRenderCue(
  styleFamily: VisualStyleFamily,
  isVideoMode: boolean,
  explicitOptics?: string,
  artStyle?: string
): string {
  switch (styleFamily) {
    case 'stop_motion':
      return isVideoMode
        ? 'Render Craft: matte polymer clay texture with subtle thumbprints, tabletop miniature depth, 12fps stop-motion cadence.'
        : 'Render Craft: matte sculpted miniature texture, subtle handcrafted surface marks, shallow tabletop depth of field.';
    case 'stylized_3d':
      return isVideoMode
        ? 'Render Craft: clean stylized 3D shading, crisp material specular highlights, smooth directional motion blur.'
        : 'Render Craft: clean stylized 3D surface shading, crisp bevels and material reflections, balanced depth.';
    case 'illustration_2d': {
      const lowerArt = (artStyle || '').toLowerCase();
      if (
        !/\b(?:anime|cel\s+animation|film\s+cel|cartoon)\b/.test(lowerArt) &&
        /\b(?:watercolor|aquarelle|gouache|storybook\s+wash)\b/.test(lowerArt)
      ) {
        return isVideoMode
          ? 'Render Craft: translucent layered watercolor pigment washes, subtle cold-press paper texture, luminous hand-painted keyframe motion.'
          : 'Render Craft: translucent layered watercolor pigment washes, subtle cold-press paper texture, luminous hand-painted edges.';
      }
      if (/\b(?:pencil|charcoal|sketch|woodcut|engraving|etching|ink\s+wash|sumi-e)\b/.test(lowerArt)) {
        return isVideoMode
          ? 'Render Craft: tactile hand-drawn linework, textured paper tooth shading, fluid illustrated keyframe motion.'
          : 'Render Craft: tactile hand-drawn linework, subtle paper grain and cross-hatched shading, crisp illustrated contours.';
      }
      return isVideoMode
        ? 'Render Craft: expressive 2D linework and cohesive hand-crafted shading, fluid drawn keyframe motion.'
        : 'Render Craft: crisp 2D linework, cohesive painterly/cel shading, clean graphic silhouettes.';
    }
    case 'minimalist_flat':
      return isVideoMode
        ? 'Render Craft: bold clean silhouettes, solid flat color blocking, uncluttered composition.'
        : 'Render Craft: crisp minimalist flat vector shapes, bold silhouettes, uncluttered background.';
    case 'photoreal':
    default: {
      const cleanOptics = explicitOptics && explicitOptics.trim()
        ? explicitOptics.trim()
        : '35mm cinematic lens, shallow depth of field, sharp subject focus';
      return `Optics: Shot on ${cleanOptics}.`;
    }
  }
}

/**
 * Normalizes camera movement into clear single-vector cinematic terms.
 * Avoids double-move collisions and replaces flat digital "zoom" with physical dolly motion.
 */
export function normalizeCameraMovement(movement?: string): string {
  if (!movement || movement.trim() === '') return 'Static shot';
  const lower = movement.toLowerCase();
  if (lower.includes('whip') || lower.includes('swish')) return 'Fast directional whip-pan';
  if (lower.includes('dolly in') || lower.includes('push in') || lower.includes('push-in') || lower.includes('zoom in')) {
    return 'Slow dolly in';
  }
  if (lower.includes('dolly out') || lower.includes('pull out') || lower.includes('pull back') || lower.includes('zoom out')) {
    return 'Slow dolly out';
  }
  if (lower.includes('pan left')) return 'Smooth pan left';
  if (lower.includes('pan right')) return 'Smooth pan right';
  if (lower.includes('tilt up')) return 'Subtle tilt up';
  if (lower.includes('tilt down')) return 'Subtle tilt down';
  if (lower.includes('tracking') || lower.includes('truck') || lower.includes('follow')) return 'Lateral tracking shot';
  if (lower.includes('crane') || lower.includes('pedestal')) return 'Vertical crane movement';
  if (lower.includes('orbital') || lower.includes('orbit')) return 'Smooth orbital arc';
  if (lower.includes('static')) return 'Static lock-off shot';
  return movement.trim();
}

/**
 * Ensures non-static video motion directives include a clean settling endpoint
 * to prevent late-clip drift in T2V models.
 */
export function buildVideoMotionDirective(cameraMovement: string): string {
  if (cameraMovement === 'Static shot' || cameraMovement === 'Static lock-off shot') {
    return 'Static lock-off shot with steady camera framing and natural subject motion.';
  }
  if (cameraMovement === 'Fast directional whip-pan') {
    return 'Continuous camera motion: Fast directional whip-pan with motion blur, settling cleanly onto the target subject.';
  }
  return `Continuous camera motion: ${cameraMovement} at smooth controlled velocity, settling into a steady hold.`;
}

/**
 * Sanitizes kinetic process verbs into frozen-state descriptions for still images
 */
export function sanitizeKineticMotionForImage(prompt: string): string {
  let cleaned = prompt;
  const preserveCase = (matched: string, replacement: string): string =>
    /^[A-Z]/.test(matched)
      ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
      : replacement;

  // Replace process verbs & residual motion-blur/camera-motion cues with frozen static states
  cleaned = cleaned.replace(
    /(?<!\bzero\s+|\bno\s+)(?:,?\s*\bwith\s+(?:smooth\s+directional|directional|cinematic|subtle)?\s*motion\s+blur\b|,?\s*\b(?:smooth\s+directional|directional|cinematic|subtle)\s+motion\s+blur\b)/gi,
    ''
  );
  cleaned = cleaned.replace(
    /\bthe\s+camera\s+pans\s+(?:slowly|slightly|smoothly)\s+(upward|downward|up|down|left|right)\s+(?:(to\s+capture\s+|to\s+|toward\s+|across\s+)|(?=from\b))?([^.;!?]+)[.]?/gi,
    (fullMatch, dir: string, prep: string | undefined, target: string) => {
      const t = (target || '').trim();
      if (!t) return '';
      const isUp = /^up/i.test(dir);
      const viewLabel = isUp ? 'low-angle view' : 'high-angle view';
      const capitalized = /^[T]/.test(fullMatch) ? viewLabel.charAt(0).toUpperCase() + viewLabel.slice(1) : viewLabel;
      const body = prep === undefined && /^from\b/i.test(t) ? `${dir.toLowerCase()} ${t}` : `directed toward ${t}`;
      return `${capitalized} ${body}${fullMatch.endsWith('.') ? '.' : ''}`;
    }
  );
  cleaned = cleaned.replace(/\bThe\s+camera\s+tracks\s+(?:slowly|smoothly)\s+(?:along|across|past|through|beside)\s+([^.;!?]+?)(?:\s+as\s+the\s+scene\s+settles\s+on\s+([^.;!?]+))?[.]?/gi, (_m, pathPart: string, settlePart?: string) => {
    const s = settlePart?.trim();
    const p = pathPart.trim();
    return s ? `Wide fixed view stretching along ${p} toward ${s}.` : `Fixed view stretching along ${p}.`;
  });
  cleaned = cleaned.replace(/\bpanning\s+(?:down|up|left|right|across)\s+(?:from\s+([^.;,!?]+?)\s+(?:to\s+reveal|to|over)\s+([^.;!?]+)|across\s+([^.;!?]+))/gi, (_m, fromPart?: string, revealPart?: string, acrossPart?: string) => {
    if (fromPart && revealPart) return `framing ${fromPart.trim()} high above ${revealPart.trim()}`;
    return acrossPart ? `extending across ${acrossPart.trim()}` : '';
  });
  cleaned = cleaned.replace(/\band\s+cuts\s+to\s+(?:absolute\s+darkness|pitch\s+black|black)\b/gi, 'amid deep enclosing darkness');
  cleaned = cleaned.replace(/\bcuts\s+to\s+(?:absolute\s+darkness|pitch\s+black|black)\b/gi, 'submerged in pitch darkness');
  cleaned = cleaned.replace(/\bswirling\s+vortex\s+of\b/gi, (m) => preserveCase(m, 'radiant spiral pattern of'));
  cleaned = cleaned.replace(/\b(?:clouds?\s+)?swirls?\s+above\b/gi, (m) => preserveCase(m, 'dense curved storm-cloud formations hang frozen above'));
  cleaned = cleaned.replace(/\b(particles|dust|ash|smoke|mist|embers|sparks|leaves)\s+swirls?(?:\s+violently|\s+rapidly|\s+wildly)?\b/gi, '$1 hang frozen in curved spiral patterns');
  cleaned = cleaned.replace(/\bswirls?(?:\s+violently|\s+rapidly|\s+wildly)?\b/gi, 'hangs frozen in a curved spiral pattern');
  cleaned = cleaned.replace(
    /\b(the\s+|a\s+|an\s+)?swirling\s+((?:storm\s+)?(?:rain|snow|mist|fog|smoke|dust|ash|clouds?|leaves|water|petals|sparks|embers|wind|spray|foam|bubbles?|particles?|sediment|silt|debris|currents?|air\s+particles?|mass(?:\s+of\s+(?:[a-z0-9-]+\s+){0,2}?(?:bubbles?|particles?|water|foam|debris|dust|smoke))?))\b/gi,
    '$1$2 frozen in curved spiral patterns'
  );
  cleaned = cleaned.replace(/\bswirling(?=\s+[a-z0-9-]{2,})/gi, (m) => preserveCase(m, 'spiraling'));
  cleaned = cleaned.replace(/\bswirling\b/gi, (m) => preserveCase(m, 'frozen in curved spiral patterns'));
  cleaned = cleaned.replace(/\bmagically\s+appearing\b/gi, (m) => preserveCase(m, 'faintly glowing'));
  cleaned = cleaned.replace(/\bpixel[-\s]?font\s+text\b/gi, 'faint glowing ink marks');
  cleaned = cleaned.replace(/\b(?:a\s+)?(?:single\s+)?(?:line|lines)\s+of\s+text\b/gi, 'a faint dark ink mark');
  cleaned = cleaned.replace(/\blashing\s+violently\s+against\b/gi, 'frozen mid-lash against');
  cleaned = cleaned.replace(/\blashing\s+against\b/gi, 'pressed mid-splash against');
  cleaned = cleaned.replace(/\bsweeping\s+out\s+over\b/gi, (m) => preserveCase(m, 'stretching across'));
  cleaned = cleaned.replace(/\bslicing\s+through\b/gi, (m) => preserveCase(m, 'cutting sharply through'));
  cleaned = cleaned.replace(/\blightning\s+flickers?\b/gi, (m) => preserveCase(m, 'lightning captured in a single frozen lightning strike'));
  cleaned = cleaned.replace(/\bflickers?\b/gi, 'glints dimly');
  cleaned = cleaned.replace(/\bflickered\b/gi, 'glinted briefly');
  cleaned = cleaned.replace(
    /\bflickering\s+((?:[a-z0-9-]+\s+){0,3}?(?:bulbs?|lamps?|lights?|lighting|illumination|glows?|candles?|lanterns?|flames?|signs?|screens?|monitors?|neons?|tubes?|indicators?|gauges?|displays?|panels?|beams?|textures?|radiance))\b/gi,
    (m, noun: string) => preserveCase(m, `still-lit ${noun}`)
  );
  cleaned = cleaned.replace(
    /\bflickering\s+((?:[a-z0-9-]+\s+){0,2}?(?:frequency|waveform|readings?|signals?|static))\b/gi,
    (m, noun: string) => preserveCase(m, `jagged static-laced ${noun}`)
  );
  cleaned = cleaned.replace(/\bflickering(?=\s+(?:and\s+)?[a-z0-9-]{2,})/gi, (m) => preserveCase(m, 'uneven still-lit'));
  cleaned = cleaned.replace(/\bflickering\b/gi, (m) => preserveCase(m, 'frozen in mid-glow'));
  cleaned = cleaned.replace(/\bchurns?\b/gi, 'has crisp frozen ripples');
  cleaned = cleaned.replace(/\bchurning\b/gi, (m) => preserveCase(m, 'crisp frozen ripples'));
  cleaned = cleaned.replace(/\bstreaming\s+in\s+a\s+thin\s+ribbon\b/gi, (m) => preserveCase(m, 'suspended in a thin frozen ribbon'));
  cleaned = cleaned.replace(/\bstreaming\b/gi, (m) => preserveCase(m, 'suspended mid-pour'));
  cleaned = cleaned.replace(/\bpouring\b/gi, (m) => preserveCase(m, 'suspended mid-pour'));
  cleaned = cleaned.replace(/\b(particles|embers|sparks|steam|mist|dust|smoke)\s+rising\b/gi, '$1 suspended mid-air');
  cleaned = cleaned.replace(/\bvibrating\s+with\s+pulsating\b/gi, (m) => preserveCase(m, 'etched with glowing'));
  cleaned = cleaned.replace(/\boutward-expanding\b/gi, (m) => preserveCase(m, 'frozen outward concentric'));
  cleaned = cleaned.replace(/\bpulsating\b/gi, (m) => preserveCase(m, 'glowing'));
  cleaned = cleaned.replace(/\bvibrating\b/gi, (m) => preserveCase(m, 'charged'));
  cleaned = cleaned.replace(/\bas\s+it\s+emits\s+musical\s+harmonic\s+pulses\b/gi, 'radiating crisp luminous concentric rings');
  cleaned = cleaned.replace(/\bmusical\s+harmonic\s+pulses\b/gi, 'luminous concentric ring patterns');
  cleaned = cleaned.replace(/\bhovering\b/gi, (m) => preserveCase(m, 'hanging motionless'));
  cleaned = cleaned.replace(/\bdrift(?:ing|s)?\s+(?:into|across|through)\b/gi, (m) => preserveCase(m, 'suspended in'));
  cleaned = cleaned.replace(/\bfluttering\s+in\s+(?:the\s+)?breeze\b/gi, (m) => preserveCase(m, 'frozen mid-billow'));
  cleaned = cleaned.replace(/\bfluid\s+motion\b/gi, 'hand-drawn line work');
  cleaned = cleaned.replace(/\bliquid\s+motion\b/gi, 'frozen liquid details');
  cleaned = cleaned.replace(/\bmoving\b/gi, (m) => preserveCase(m, 'static'));
  cleaned = cleaned.replace(/\b(?:spins|whirls|twirls|turns)\s+(?:rapidly|violently|frantically|suddenly)\b/gi, (m) =>
    preserveCase(m, 'pauses mid-turn')
  );
  cleaned = cleaned.replace(/\b(?:creeps|crawls|slithers|slides)\s+(across|along|toward|over)\b/gi, (m, prep: string) =>
    preserveCase(m, `extends ominously ${prep.toLowerCase()}`)
  );
  cleaned = cleaned.replace(/\bdistorts\s+and\s+stretches\b/gi, (m) =>
    preserveCase(m, 'extends in frozen distortion')
  );
  cleaned = cleaned.replace(/\b(?:slowly\s+)?morphing\s+into\b/gi, (m) => preserveCase(m, 'elongated into'));
  cleaned = cleaned.replace(/\b(?:lunges|rushes|charges|darts)\s+(toward|forward|at)\b/gi, (m, prep: string) =>
    preserveCase(m, `poised mid-stride ${prep.toLowerCase()}`)
  );

  return cleaned.replace(/\s{2,}/g, ' ').replace(/,\s*\./g, '.').trim();
}

/**
 * Resolves style and casting compatibility:
 * If prompt indicates no characters or an empty environment/cartography, strip character-specific clauses from the style.
 */
export function resolveStyleAndCastingCompatibility(prompt: string, artStyle: string): { prompt: string; artStyle: string } {
  const lowerPrompt = prompt.toLowerCase();
  const hasNoCharacters =
    lowerPrompt.includes('no characters') ||
    lowerPrompt.includes('empty scene') ||
    lowerPrompt.includes('focus on harbor setting') ||
    lowerPrompt.includes('focus on liquid') ||
    lowerPrompt.includes('focus on terrifying atmosphere') ||
    lowerPrompt.includes('no people') ||
    lowerPrompt.includes('no figures') ||
    lowerPrompt.includes('globe') ||
    lowerPrompt.includes('cartograph') ||
    lowerPrompt.includes('topographic') ||
    lowerPrompt.includes('border line') ||
    lowerPrompt.includes('location pin');

  let sanitizedArtStyle = artStyle;
  let sanitizedPrompt = prompt;

  if (hasNoCharacters) {
    sanitizedArtStyle = sanitizedArtStyle
      .replace(/\s*with\s+exaggerated\s+stretchy\s+animal\s+characters/gi, '')
      .replace(/\s*with\s+stretchy\s+animal\s+characters/gi, '')
      .replace(/\s*with\s+anthropomorphic\s+characters/gi, '')
      .replace(/\s*with\s+characters/gi, '')
      .trim();

    sanitizedPrompt = sanitizedPrompt
      .replace(/\s*with\s+exaggerated\s+stretchy\s+animal\s+characters/gi, '')
      .replace(/\s*with\s+stretchy\s+animal\s+characters/gi, '')
      .replace(/\s*with\s+anthropomorphic\s+characters/gi, '')
      .trim();
  }

  return { prompt: sanitizedPrompt, artStyle: sanitizedArtStyle };
}

export function formatVoiceoverAudioCue(spokenText?: string, ambientFoley?: string): string {
  const cleanAmbient = (ambientFoley || '')
    .replace(/[\[\]]/g, '')
    .replace(/\b(?:no|zero)\s+spoken\s+dialogue\b/gi, '')
    .replace(/\bno\s+dialogue\b/gi, '')
    .replace(/[,\s;]+$/g, '')
    .replace(/^[,\s;]+/g, '')
    .trim();

  const cleanSpoken = (spokenText || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s{2,}/g, ' ')
    .trim();

  const foleyPart = cleanAmbient || 'subtle natural environmental ambiance';
  if (!cleanSpoken) {
    return foleyPart;
  }
  return `Off-screen narrator voiceover calmly speaks: "${cleanSpoken}", accompanied by ${foleyPart}`;
}

/**
 * Compiles a visual beat into a unified production-grade prompt.
 * Synthesizes orientation, framing, subject action, environment, lighting, style-native optics, and clean aspect ratio.
 */
export function compileBeatPrompt(
  beat: Beat,
  scene: Scene,
  styleProfile: StyleProfile | undefined,
  _targetModel?: TargetModel,
  format: StoryFormat = 'short',
  generationMode: GenerationMode = 'video',
  options?: { includeVoiceoverAudio?: boolean }
): CompiledPrompt {
  const rawBasePrompt = (beat.imagePrompt || '').trim();
  const isImageMode = generationMode === 'image';
  const isWidescreen = format === 'long';
  const aspectRatio: '16:9' | '9:16' = isWidescreen ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const orientationText = isWidescreen
    ? 'Cinematic 16:9 widescreen composition'
    : 'Vertical 9:16 portrait composition';

  // 1. Resolve Style vs Casting Compatibility & strip hero pronoun wardrobe leaks from shared artStyle
  const rawArtStyle = sanitizeSharedVisualStyle(styleProfile?.artStyle || 'Cinematic photorealism') || 'Cinematic photorealism';
  const { prompt: promptWithoutStyleConflict, artStyle } = resolveStyleAndCastingCompatibility(rawBasePrompt, rawArtStyle);
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);

  const includeVoiceoverAudio = !isImageMode && Boolean(options?.includeVoiceoverAudio) && Boolean((beat.textSpan || '').trim());
  const extractedAudioMatch = includeVoiceoverAudio
    ? promptWithoutStyleConflict.match(/\b(?:Audio|Sound|Foley|Soundtrack|Dialogue|Ambient sound)\s*:\s*([^.;\n]+)[.;]?/i)
    : null;
  const promptWithoutAudio =
    isImageMode || includeVoiceoverAudio
      ? promptWithoutStyleConflict.replace(/\b(?:Audio|Sound|Foley|Soundtrack|Dialogue|Ambient sound)\s*:\s*[^.;\n]+[.;]?/gi, '').trim()
      : promptWithoutStyleConflict;

  // 2. Sanitize kinetic process verbs for image mode, strip duplicate orientation prefix, and strip inline --ar flags so --ar is always placed strictly at the end in Image Mode only
  const sanitizedKinetic = isImageMode
    ? sanitizeKineticMotionForImage(promptWithoutAudio)
    : promptWithoutAudio;
  const baseImagePrompt = normalizeUnicodeAndDashes(
    stripLeadingOrientationPrefixes(sanitizedKinetic)
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .trim()
  );

  const shotType = beat.shotType || 'Medium Shot';
  const cameraAngle = beat.cameraAngle || 'Eye-level';
  const cameraMovement = normalizeCameraMovement(beat.cameraMovement);
  const rawLighting = scene?.lightingState || styleProfile?.lighting || 'natural cinematic lighting';
  const lightingBase = isMonochromeStyle(styleProfile)
    ? sanitizeMonochromeLighting(rawLighting, styleProfile) || 'stark high-contrast chiaroscuro ink lighting with crisp cast shadows'
    : rawLighting;
  const lighting = isImageMode ? sanitizeKineticMotionForImage(lightingBase) : lightingBase;

  const parameters: Record<string, string> = {
    ar: aspectRatio,
  };

  let compiledText = '';
  let negativePrompt: string | undefined = undefined;

  // Build the unified, non-duplicative prompt
  const components: string[] = [];

  // A. Orientation & Mode Declaration
  if (isImageMode) {
    components.push(`Generate a single still image of: ${orientationText}. Static frame. One exact moment in time. Crisp edges, zero camera movement, no motion blur, no video.`);
    negativePrompt = 'motion blur, animation, video, moving camera, timelapse, multiple frames, distorted limbs, extra fingers, text, watermark, low quality, artifacting';
  } else {
    const motionDirective = buildVideoMotionDirective(cameraMovement);
    components.push(`Generate a continuous video clip of: ${orientationText}. ${motionDirective}`);
    negativePrompt =
      styleFamily === 'stop_motion'
        ? 'sudden cuts, smooth 60fps CGI gloss, photorealism, morphing, deformed hands, watermark, text overlays'
        : 'sudden cuts, frame jitter, morphing, deformed hands, extra limbs, blur, low resolution, watermark, text overlays, warped faces';
  }

  // B. Framing & Angle (only add if baseImagePrompt doesn't already open with camera framing)
  const lowerBase = baseImagePrompt.toLowerCase();
  const alreadyOpensWithFraming =
    lowerBase.startsWith(shotType.toLowerCase()) ||
    /^(?:extreme\s+wide|wide(?:\s+establishing)?|medium\s+close-up|medium|extreme\s+close-up|close-up|macro|over-the-shoulder|point-of-view|whip[-\s]*pan)\b/i.test(
      baseImagePrompt
    );
  if (!alreadyOpensWithFraming) {
    components.push(`${shotType}, ${cameraAngle}.`);
  }

  // C. Core Visual Subject & Scene Action
  components.push(baseImagePrompt);

  // D. Atmospheric Lighting (if not already deeply described in base prompt)
  if (
    !lowerBase.includes('lighting:') &&
    !lowerBase.includes('key light') &&
    !lowerBase.includes('sunlight') &&
    !lowerBase.includes('moonlight') &&
    !lowerBase.includes('candlelight') &&
    !lowerBase.includes('twilight')
  ) {
    components.push(`Atmospheric Lighting: ${lighting}.`);
  }

  // E. Style-Native Rendering / Optics (avoid forcing 35mm film lens onto non-photoreal styles)
  const hasExplicitRenderOrOptics =
    lowerBase.includes('shot on') ||
    lowerBase.includes('lens') ||
    lowerBase.includes('render craft:') ||
    lowerBase.includes('polymer clay') ||
    lowerBase.includes('stop-motion') ||
    lowerBase.includes('cel-shaded') ||
    lowerBase.includes('watercolor') ||
    lowerBase.includes('gouache') ||
    lowerBase.includes('cold-press') ||
    lowerBase.includes('pigment wash');
  if (!hasExplicitRenderOrOptics) {
    components.push(getStyleNativeRenderCue(styleFamily, !isImageMode, beat.optics, artStyle));
  }

  // F. Visual Style & Palette Continuity (if not already embedded)
  const fullStyleLower = artStyle.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (!lowerBase.includes('visual style:') && (!fullStyleLower || !lowerBase.includes(fullStyleLower))) {
    components.push(`Visual Style: ${artStyle}.`);
  }

  // G. Aspect ratio parameter flag (Image mode places --ar strictly as the very final token; Video mode omits --ar)
  if (isImageMode) {
    components.push(`${arFlag}`);
  } else if (includeVoiceoverAudio) {
    const foleySource = (beat.soundCue || extractedAudioMatch?.[1] || '').trim();
    components.push(`Audio: ${formatVoiceoverAudioCue(beat.textSpan, foleySource)}.`);
  }

  compiledText = normalizeUnicodeAndDashes(components.join(' '));
  const wordCount = compiledText.split(/\s+/).filter(Boolean).length;
  const budgetWordCount = 110;

  return {
    targetModel: 'universal',
    promptText: compiledText,
    negativePrompt,
    parameters,
    budgetWordCount,
    wordCount,
  };
}

/**
 * Deterministic Storyboard Linter (Rules L01 - L06)
 * Scans beats and scenes for common AI generation pitfalls
 */
export function lintStoryboard(
  scenes: Scene[],
  characterSheet?: Record<string, string>,
  styleProfile?: StyleProfile
): LintIssue[] {
  const issues: LintIssue[] = [];
  const isMono = isMonochromeStyle(styleProfile);

  scenes.forEach((scene) => {
    const sceneIndex = scene.index;
    const narratorWords = (scene.narratorLine || '').split(/\s+/).filter(Boolean).length;
    const sceneDuration = scene.estimatedSeconds || 5;

    // Rule L02: Scene Pacing Check (standard spoken rate is ~2.3 words/second or 140 WPM)
    const requiredSpokenSeconds = Math.round((narratorWords / 2.3) * 10) / 10;
    if (requiredSpokenSeconds > sceneDuration + 1.5 && narratorWords > 12) {
      issues.push({
        id: `L02-scene-${sceneIndex}`,
        severity: 'warning',
        message: `Scene ${sceneIndex} pacing: Narration (${narratorWords} words) requires ~${requiredSpokenSeconds}s, but scene is allocated ${sceneDuration}s.`,
        suggestion: `Consider extending scene duration to ${Math.ceil(requiredSpokenSeconds)}s or tightening narration.`,
        sceneIndex,
      });
    }

    (scene.beats || []).forEach((beat) => {
      const beatIndex = beat.beatIndex;
      const move = (beat.cameraMovement || '').toLowerCase();
      const prompt = (beat.imagePrompt || '').toLowerCase();

      // Rule L01: Multiple conflicting camera movements in single beat
      const hasDollyIn = move.includes('dolly in') || move.includes('push in') || prompt.includes('dolly in');
      const hasDollyOut = move.includes('dolly out') || move.includes('pull back') || prompt.includes('dolly out');
      const hasPanLeft = move.includes('pan left') || prompt.includes('pan left');
      const hasPanRight = move.includes('pan right') || prompt.includes('pan right');

      if ((hasDollyIn && hasDollyOut) || (hasPanLeft && hasPanRight)) {
        issues.push({
          id: `L01-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'warning',
          message: `Beat ${beatIndex}: Conflicting camera movements detected in a single shot (${beat.cameraMovement}).`,
          suggestion: 'Choose one dominant camera vector (e.g., either push in or pull back, not both).',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L04: Prompt length budget
      const wordCount = (beat.imagePrompt || '').split(/\s+/).filter(Boolean).length;
      if (wordCount > 130) {
        issues.push({
          id: `L04-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'info',
          message: `Beat ${beatIndex}: Prompt length (${wordCount} words) is unusually high.`,
          suggestion: 'High-density visual prompts perform best between 75-110 words.',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L05: Missing lighting context
      if (!prompt.includes('light') && !prompt.includes('sun') && !prompt.includes('shadow') && !prompt.includes('glow')) {
        issues.push({
          id: `L05-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'info',
          message: `Beat ${beatIndex}: Lighting direction is unspecified.`,
          suggestion: 'Add lighting guidance (e.g. warm key light, cool rim light, golden hour) to prevent flat renders.',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L07: Style vs Casting Contradiction
      if (prompt.includes('no characters') && (prompt.includes('animal characters') || prompt.includes('stretchy animal'))) {
        issues.push({
          id: `L07-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'warning',
          message: `Beat ${beatIndex}: Contradictory casting directives detected ('no characters' paired with character-based style).`,
          suggestion: 'Use resolveStyleAndCastingCompatibility to ensure empty scenes do not inject animal or mascot rules.',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L08: Premature Information Leakage
      const spokenText = (beat.textSpan || '').toLowerCase();
      if ((spokenText.includes('pour tea') || spokenText.includes('if you pour')) && !spokenText.includes('harbor') && prompt.includes('harbor')) {
        issues.push({
          id: `L08-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'warning',
          message: `Beat ${beatIndex}: Potential premature reveal. Destination ('harbor') is depicted before narration spoken phrase reaches it.`,
          suggestion: 'Withhold the destination until the reveal beat to protect dramatic narrative suspense.',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L09: Geographic Cartographic Focus Check
      const geoAnchor = extractGeographicAnchor(beat.textSpan || '');
      const wordCountSpan = (beat.textSpan || '').split(/\s+/).filter(Boolean).length;
      if (geoAnchor && wordCountSpan <= 3) {
        const hasMapOrGlobe =
          prompt.includes('globe') ||
          prompt.includes('map') ||
          prompt.includes('cartograph') ||
          prompt.includes('border') ||
          prompt.includes('pin') ||
          prompt.includes('flag');
        if (!hasMapOrGlobe) {
          issues.push({
            id: `L09-scene-${sceneIndex}-beat-${beatIndex}`,
            severity: 'info',
            message: `Beat ${beatIndex}: Spoken geographic entity ('${geoAnchor.entityName}') lacks cartographic environment focus (globe, map, border, or flag).`,
            suggestion: 'Anchor country and nationality beats with tactile maps, border highlights, pins, or national flags.',
            sceneIndex,
            beatIndex,
          });
        }
      }

      // Rule L12: Shot Metadata vs Prompt Opening & Camera Angle Taxonomy Alignment Check
      const declaredShot = (beat.shotType || '').toLowerCase();
      const declaredAngle = (beat.cameraAngle || '').toLowerCase();
      const openingSnippet = stripLeadingOrientationPrefixes(beat.imagePrompt || '').slice(0, 80).toLowerCase();
      if (
        ((declaredShot.includes('close-up') || declaredShot.includes('macro')) &&
          /\b(?:extreme[-\s]*wide|birds[-\s]*eye\s+wide|wide\s+establishing)\b/i.test(openingSnippet)) ||
        (/\bclose-up\b/.test(declaredShot) &&
          !declaredShot.includes('medium') &&
          !declaredShot.includes('extreme') &&
          /\bmedium\s+close[-\s]*up\b/i.test(openingSnippet)) ||
        /\b(?:over[-\s]*the[-\s]*shoulder|ots|pov|point[-\s]*of[-\s]*view|close[-\s]*up|medium\s+shot|wide\s+shot)\b/i.test(declaredAngle)
      ) {
        issues.push({
          id: `L12-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'warning',
          message: `Beat ${beatIndex}: Shot metadata (${beat.shotType}, ${beat.cameraAngle}) conflicts with framing/angle taxonomy in visual prompt prose.`,
          suggestion: 'Keep framing (e.g. OTS, Medium Close-Up) in shotType and vertical/tilt angles (eye-level, low-angle, high-angle) in cameraAngle.',
          sceneIndex,
          beatIndex,
        });
      }

      // Rule L13: Monochrome Bleed, Raw Variable Key, or Spoken-Text Fallback Leakage Check
      const rawPromptText = beat.imagePrompt || '';
      const hasMonoBleed =
        isMono &&
        /\b(?:\d{4}K\s+(?:warm|cool|cold)|cold\s+cyan|warm\s+tungsten|golden\s+amber)\b/i.test(rawPromptText);
      const hasFallbackLeak =
        /\b(?:turning point of|escalating stakes of)\b/i.test(rawPromptText) ||
        /\bDarkRoom\b|\bProtagonist\b/.test(rawPromptText);
      if (hasMonoBleed || hasFallbackLeak) {
        issues.push({
          id: `L13-scene-${sceneIndex}-beat-${beatIndex}`,
          severity: 'warning',
          message: hasMonoBleed
            ? `Beat ${beatIndex}: Chromatic lighting terms (Kelvin/cyan/warm) detected inside a monochrome style storyboard.`
            : `Beat ${beatIndex}: Unexpanded sheet key or fallback prose leak detected in prompt.`,
          suggestion: 'Run prompt hygiene normalization and monochrome lighting sanitization.',
          sceneIndex,
          beatIndex,
        });
      }
    });

    // Rule L10: Intra-Scene Near-Duplicate Beat Detection
    const sceneBeats = scene.beats || [];
    const ignoredLintTokens = buildSharedContextIgnoreTokens(styleProfile, undefined, characterSheet);
    for (let i = 0; i < sceneBeats.length; i++) {
      for (let j = i + 1; j < sceneBeats.length; j++) {
        const sim = computeVisualPromptSimilarity(
          sceneBeats[i].imagePrompt || '',
          sceneBeats[j].imagePrompt || '',
          ignoredLintTokens
        );
        const threshold = hasDistinctMontageFocalSubject(sceneBeats[i], sceneBeats[j]) ? 0.68 : 0.52;
        if (sim >= threshold) {
          issues.push({
            id: `L10-scene-${sceneIndex}-beat-${sceneBeats[j].beatIndex}`,
            severity: 'warning',
            message: `Scene ${sceneIndex} Beat ${sceneBeats[j].beatIndex}: Near-duplicate visual prompt detected (${Math.round(sim * 100)}% overlap with Beat ${sceneBeats[i].beatIndex}).`,
            suggestion: 'Give each visual beat a distinct camera perspective, physical action, or object state.',
            sceneIndex,
            beatIndex: sceneBeats[j].beatIndex,
          });
          break;
        }
      }
    }

    // Rule L11: Spoken Narration Completeness Check
    const normTokens = (str: string) =>
      str
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2);
    const narToks = normTokens(scene.narratorLine || '');
    const beatToks = new Set(normTokens(sceneBeats.map((b) => b.textSpan || '').join(' ')));
    if (narToks.length >= 6) {
      const missingCount = narToks.filter((t) => !beatToks.has(t)).length;
      if (missingCount > Math.max(2, Math.floor(narToks.length * 0.25))) {
        issues.push({
          id: `L11-scene-${sceneIndex}`,
          severity: 'warning',
          message: `Scene ${sceneIndex}: Spoken narration appears truncated (${missingCount} content words missing from beats).`,
          suggestion: 'Ensure every spoken clause in narratorLine is covered across the scene beats.',
          sceneIndex,
        });
      }
    }
  });

  return issues;
}

/**
 * Adapts typography and font treatment to the narrative genre, tone, and character style
 */
export function inferStoryAdaptiveFont(styleText = '', narrativeText = ''): string {
  const combined = `${styleText} ${narrativeText}`.toLowerCase();

  const isRetroPixelOrLowPoly =
    /\b(?:low[-\s]?poly(?:gon)?|pixel(?:ated)?|1990s\s+console|ps1|retro\s+(?:3d|console))\b/i.test(combined);
  const hasHorrorTone =
    combined.includes('zombie') ||
    combined.includes('horror') ||
    combined.includes('apocalypse') ||
    combined.includes('survival') ||
    combined.includes('decay') ||
    combined.includes('infection') ||
    /\b(?:terror|whisper|nightmare|haunt(?:ed|ing)?|dread|ghost|flicker|pitch\s+black)\b/i.test(combined) ||
    /\b(?:dark|creeping)\b[^.]*\b(?:midnight|shadows?)\b|\bmidnight\b[^.]*\bdark\b/i.test(combined);

  if (isRetroPixelOrLowPoly && hasHorrorTone) {
    return 'distressed jagged retro-pixel horror display typography with sharp stepped edges';
  }
  if (hasHorrorTone) {
    return 'distressed weathered stencil sans-serif with textured rugged edges';
  }
  const hasExplicitSciFi =
    /\b(?:cyberpunk|sci-fi|scifi|neon|synthwave|hologram|android|cybernetic|spaceship|starship|outer\s+space|distant\s+future|far\s+future|future\s+world|futuristic|year\s+2\d{3}|robot)\b/i.test(
      combined
    );
  if (hasExplicitSciFi) {
    return 'sleek futuristic geometric sans-serif with subtle luminous neon edging';
  }
  if (isRetroPixelOrLowPoly) {
    return 'crisp geometric beveled display sans-serif with sharp polygonal edges';
  }
  if (/\b(?:watercolor|storybook|pastel|cozy|gouache|paper[-\s]?cut|whimsical)\b/i.test(combined)) {
    return 'warm hand-lettered storybook serif with soft organic letterforms';
  }
  if (
    combined.includes('medieval') ||
    combined.includes('dark fantasy') ||
    combined.includes('gothic') ||
    combined.includes('ancient') ||
    combined.includes('castle') ||
    combined.includes('sword')
  ) {
    return 'chiseled archaic roman serif with carved stone texture and sharp serifs';
  }
  if (
    combined.includes('rubber hose') ||
    combined.includes('claymation') ||
    combined.includes('cartoon') ||
    combined.includes('1930') ||
    combined.includes('playful')
  ) {
    return 'playful hand-lettered bold cartoon bubble serif with vintage curved letterforms';
  }
  if (
    /\b(?:mortgage|loan\s+contract|prepayment\s+penalty|interest\s+payments|lender|finance|financial|banking|debt|credit)\b/i.test(
      combined
    )
  ) {
    return 'bold editorial headline serif with crisp high-contrast financial broadsheet weight';
  }
  if (
    combined.includes('miniature') ||
    combined.includes('diorama') ||
    combined.includes('soft-matte clay') ||
    combined.includes('sculpted clay')
  ) {
    return 'bold hand-crafted chunky display serif with clean tactile edges';
  }
  if (/\b(?:anime|manga|sumi[-\s]?e|ink\s+wash|comic\s+ink)\b/i.test(combined)) {
    return 'ultra-heavy condensed industrial grotesque with high-impact angular cuts';
  }
  if (
    combined.includes('documentary') ||
    combined.includes('historical') ||
    combined.includes('archival') ||
    combined.includes('investigative') ||
    combined.includes('19th') ||
    combined.includes('18th') ||
    combined.includes('century') ||
    /\b1[89]\d\d\b/.test(combined)
  ) {
    return 'bold editorial headline serif with classic broadsheet typography';
  }
  if (
    combined.includes('noir') ||
    combined.includes('detective') ||
    combined.includes('crime') ||
    combined.includes('mystery')
  ) {
    return 'dossier stamp sans-serif with dramatic cast-shadow letterforms';
  }

  // Default clean high-CTR display typography
  return 'ultra-bold condensed heavy sans-serif with clean sharp outlines';
}

export function buildStoryDerivedHookFallback(storyText: string, events: string[] = []): string {
  const source = (events[events.length - 1] || storyText || '').trim();
  const stop = new Set(
    'the a an in on at to of and or is was were are that this with for from into over as by his her their its may must can'.split(
      ' '
    )
  );
  const words = source
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w.toLowerCase()));
  const tailSlice = words.length > 5 ? words.slice(-4, -1) : words.slice(0, 3);
  const keywords = (tailSlice.length >= 2 ? tailSlice : words.slice(0, 3)).map((w) => w.toUpperCase());
  if (keywords.length >= 2) {
    return keywords.join(' ');
  }
  return 'WHAT HAPPENED NEXT';
}

/**
 * Compiles a production-grade, safe-zone compliant thumbnail prompt and clean plate prompt
 */
export function compileThumbnailPrompt(params: {
  rawThumbnail?: Partial<ThumbnailData>;
  styleProfile: StyleProfile;
  characterSheet?: Record<string, string>;
  storyPremise?: string;
  format?: StoryFormat;
  platform?: string;
}): ThumbnailData {
  const isWidescreen =
    params.format === 'long' ||
    (params.platform &&
      params.platform.toLowerCase().includes('youtube') &&
      !params.platform.toLowerCase().includes('shorts'));
  const aspectRatio: '16:9' | '9:16' = isWidescreen ? '16:9' : '9:16';
  const targetPlatform = isWidescreen ? 'YouTube Widescreen' : 'TikTok / Shorts / Reels';

  const isMono = isMonochromeStyle(params.styleProfile);
  const raw = params.rawThumbnail || {};
  const premiseSentences = (params.storyPremise || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const derivedPremiseMoment =
    premiseSentences[premiseSentences.length - 1] ||
    premiseSentences[0] ||
    'The decisive turning point and central conflict of the story';
  const rawHeroMoment = (raw.heroMoment || derivedPremiseMoment)
    .replace(/\bwith\s+glowing,\s*(?:magically\s+appearing\s+)?(?:pixel[-\s]?font\s+)?text\b/gi, 'with faint glowing ink marks')
    .replace(/\b(?:glowing|appearing|written)\s+(?:pixel[-\s]?font\s+)?text\b/gi, 'faint glowing ink marks')
    .trim();
  const heroMoment = sanitizePromptGrammarAndTypos(
    sanitizeKineticMotionForImage(
      sanitizeMonochromeLighting(
        expandEntityKeysInPrompt(rawHeroMoment, params.characterSheet),
        params.styleProfile
      )
    )
  );
  const rawExpression = (
    raw.expression || 'intense, emotionally charged, and readable at thumbnail scale'
  ).trim();
  const primaryCharDescLower = Object.values(params.characterSheet || {})[0]?.toLowerCase() || '';
  const expression =
    /\bhelmet\b/i.test(primaryCharDescLower)
      ? rawExpression.replace(/\bbehind\s+glass\s+helmets\b/gi, 'visible behind the helmet visor').replace(/\bhelmets\b/gi, 'helmet')
      : rawExpression;
  const rawBgDescription = (
    raw.bgDescription || 'deep atmospheric background with strong contrast and dramatic depth separation'
  ).trim();
  const bgDescription = sanitizePromptGrammarAndTypos(
    sanitizeKineticMotionForImage(
      sanitizeMonochromeLighting(
        expandEntityKeysInPrompt(rawBgDescription, params.characterSheet),
        params.styleProfile
      )
    )
  );
  const rawAccentColor = (
    raw.accentColor || (isMono ? 'stark high-contrast white' : isWidescreen ? 'vibrant electric amber' : 'cold crimson')
  ).trim();
  const accentColor = isMono
    ? 'stark high-contrast white'
    : rawAccentColor;

  // Clean hook text: uppercase, max 4 words, derive from story premise instead of generic "SURVIVE"
  const storyFallbackHook = buildStoryDerivedHookFallback(params.storyPremise || '');
  let cleanHook = (raw.hookText || storyFallbackHook).replace(/["'’]/g, '').trim().toUpperCase();
  const hookWords = cleanHook.split(/\s+/).filter(Boolean);
  if (hookWords.length > 4) {
    cleanHook = hookWords.slice(0, 4).join(' ');
  }
  if (!cleanHook) cleanHook = storyFallbackHook;

  const rawStoryAdaptiveFont =
    raw.fontStyle && raw.fontStyle.trim().length > 0
      ? raw.fontStyle.trim()
      : inferStoryAdaptiveFont(params.styleProfile?.artStyle, params.storyPremise);
  const storyAdaptiveFont = rawStoryAdaptiveFont.replace(/[.,;:!?]+$/, '').trim();

  // Primary character extraction for identity lock (strip transient expressions so thumbnail emotion never clashes)
  const toTitleCase = (val: string): string =>
    val.replace(/\b([a-z])([a-z0-9']*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);

  const isNonHumanoidOrFeaturelessSubject = (subjectName: string, subjectDesc: string): boolean => {
    const combined = `${subjectName} ${subjectDesc}`;
    const hasHumanMarker =
      /\b(?:girl|boy|woman|man|person|human|keeper|traveler|child|mother|father|photographer|detective|soldier|scientist|biologist|engineer|doctor|archivist|diver|courier|pilot|captain|officer|knight|king|queen|elder|monk|priest|witch|wizard)\b/i.test(
        combined
      );
    if (
      /\b(?:featureless|no\s+facial\s+features|faceless|glowing\s+orb|floating\s+(?:lantern|orb|beacon|wisp|crystal)|stone\s+monolith)\b/i.test(
        combined
      )
    ) {
      return !hasHumanMarker;
    }
    if (
      /\b(?:lantern|spirit|wisp|orb|beacon|cat|stray\s+cat|dog|fox|wolf|owl|raven|crow|deer|creature|drone|spacecraft|starship|submersible|locomotive)\b/i.test(
        subjectName.replace(/_/g, ' ')
      )
    ) {
      return !hasHumanMarker;
    }
    return false;
  };

  const formatSheetSubjectName = (rawKey: string, capitalizeStart: boolean): string => {
    const trimmed = rawKey.trim();
    const hasCamelBoundary = /[a-z0-9][A-Z]/.test(trimmed) || /[A-Z]{2,}[a-z]/.test(trimmed);
    const spaced = trimmed
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // Preserve proper-name + title structures (e.g. "Joon the Photographer", "Alex of Mars") without prepending "The"
    if (/\b(?:the|of)\b/i.test(spaced)) {
      return spaced;
    }
    const lower = spaced.toLowerCase();
    const isGenericRole =
      hasCamelBoundary ||
      /\b(?:protagonist|narrator|photographer|detective|soldier|scientist|survivor|child|mother|father|driver|archivist|diver|doctor|stranger|victim|hero|explorer|journalist|writer|teacher|student|guard|pilot|captain|officer|knight|king|queen|engineer|astronaut|astronauts|courier|nurse|surgeon|worker|researcher|operative|operatives|enforcers|guards|soldiers|nomad|pilgrim|hermit|scout|tracker|beast|guardian|cat|dog|fox|wolf|deer|owl|raven|crow|creature|companion|lantern|spirit|wisp|orb|beacon|drone)\b$/i.test(
        lower
      );
    if (isGenericRole) {
      return capitalizeStart ? `The ${lower}` : `the ${lower}`;
    }
    return spaced === lower ? toTitleCase(spaced) : spaced;
  };

  const characters = Object.entries(params.characterSheet || {});
  const hasCharacters = characters.length > 0;
  let primaryCharClause = '';
  let primaryName = '';
  let isNonHumanoidThumb = false;
  if (hasCharacters) {
    const [name, desc] = characters[0];
    primaryName = name;
    isNonHumanoidThumb = isNonHumanoidOrFeaturelessSubject(name, desc);
    const rawIdentityDesc = (stripTransientExpressionsAndPoses(desc) || desc).replace(/[.!?]+$/, '').trim();
    const cleanIdentityDesc = sanitizeMonochromeLighting(rawIdentityDesc, params.styleProfile);
    const displayName = formatSheetSubjectName(name, true);
    primaryCharClause = `${displayName} (locked visual identity: ${cleanIdentityDesc})`;
  }

  // Safe zones and layout
  const subjectPlacement = isWidescreen
    ? 'Subject positioned in the left third, filling roughly 50% of the frame'
    : 'Subject centered in the upper-middle vertical band, filling roughly 55% of the frame';

  const textPlacement = isWidescreen
    ? 'in the upper-right third of the frame'
    : !hasCharacters || isNonHumanoidThumb
      ? 'in the center-upper safe zone, clear of the focal centerpiece'
      : 'in the center-upper safe zone, above the hero shoulders';

  const safeZoneGuidance = isWidescreen
    ? 'Platform safe zone: strictly keep the bottom-right corner clear of text and faces for the YouTube timestamp duration badge; keep lower 10% clear for the scrub bar.'
    : 'Platform safe zone: keep the top 12% clear for header/profile icons, bottom 25% clear for captions/music titles, and right edge clear for like/comment buttons.';

  const rawAccentWithoutDirectives =
    accentColor
      .replace(/^intense\s+/i, '')
      .replace(/\s*rim\s+(?:lighting|light)\s*$/i, '')
      .trim() || accentColor;
  const cleanAccentColor = /^[A-Z][a-z]/.test(rawAccentWithoutDirectives)
    ? rawAccentWithoutDirectives[0].toLowerCase() + rawAccentWithoutDirectives.slice(1)
    : rawAccentWithoutDirectives;
  const rimLightPhrase = isMono
    ? 'stark pure-white rim lighting cutting through pitch-black cross-hatched shadows'
    : `intense ${cleanAccentColor} rim lighting separating the subject from the background`;

  const thumbEra: 'present' | 'flashback' = /\b(?:flashback|childhood|nine-year-old)\b/i.test(
    `${heroMoment} ${bgDescription}`
  )
    ? 'flashback'
    : 'present';

  const sharedThumbStyle = sanitizeSharedVisualStyle(params.styleProfile?.artStyle || 'Cinematic realistic') || 'Cinematic realistic';
  const cleanThumbArtStyle = sanitizeKineticMotionForImage(
    (sanitizeStyleForEra(sharedThumbStyle, thumbEra) || sharedThumbStyle)
      .replace(/[.!?]+$/, '')
      .trim()
  );
  const rawCleanPalette = (
    sanitizeStyleForEra(
      sanitizeMonochromeLighting(
        params.styleProfile?.colorPalette || 'high-contrast dramatic lighting',
        params.styleProfile
      ),
      thumbEra
    ) || 'high-contrast dramatic lighting'
  )
    .replace(/[.!?]+$/, '')
    .trim();
  const cleanPalette = /^[A-Z][a-z]/.test(rawCleanPalette)
    ? rawCleanPalette[0].toLowerCase() + rawCleanPalette.slice(1)
    : rawCleanPalette;

  const cleanExpression = expression.replace(/[.!?]+$/, '').trim();
  let cleanHeroMoment = heroMoment.replace(/[.!?]+$/, '').trim();
  const cleanBgDescription = bgDescription.replace(/_/g, ' ').replace(/[.!?]+$/, '').trim();

  // Expand secondary character mentions in Visual Conflict (e.g. "faces Rowan" -> "faces Adult Rowan (locked visual identity: ...)")
  if (characters.length > 1) {
    const isChildMoment = thumbEra === 'flashback';
    for (const [secName, secDesc] of characters.slice(1)) {
      if (!secDesc || secName === primaryName) continue;
      const isSecChild = /\b(?:child|nine-year-old|young\s+(?:boy|girl))\b/i.test(`${secName} ${secDesc}`);
      const isSecAdult = !isSecChild && /\b(?:adult|mid-thirties|thirties|forties|older)\b/i.test(`${secName} ${secDesc}`);
      if ((isChildMoment && isSecAdult) || (!isChildMoment && isSecChild)) continue;

      const compactSec = buildCompactCharacterAnchor(
        stripTransientExpressionsAndPoses(secDesc) || secDesc,
        CHARACTER_ANCHOR_MAX_WORDS
      );
      if (!compactSec) continue;

      const escapedFull = secName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const fullRegex = new RegExp(`\\b(${escapedFull})\\b(?!\\s*\\()`, 'i');
      if (fullRegex.test(cleanHeroMoment)) {
        cleanHeroMoment = cleanHeroMoment.replace(fullRegex, `$1 (${compactSec})`);
        continue;
      }

      // Check unambiguous personal token (e.g. "Rowan" from "Adult Rowan")
      const ageStripped = secName
        .replace(/^(?:Adult|Child|Young|Older|The)\s+/i, '')
        .trim();
      if (ageStripped.length >= 3) {
        const escapedShort = ageStripped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const shortRegex = new RegExp(`\\b(${escapedShort})\\b(?!\\s*\\()`, 'i');
        if (shortRegex.test(cleanHeroMoment)) {
          cleanHeroMoment = cleanHeroMoment.replace(shortRegex, `${secName} (${compactSec})`);
        }
      }
    }
    cleanHeroMoment = sanitizeMonochromeLighting(cleanHeroMoment, params.styleProfile);
  }

  const inlineBgDescription = /^(?:A|An|The|Obsidian|Pitch|Dark|Deep|Stormy|Dense|Heavy|Swirling|Frozen|Crashing|Glowing)\b/.test(
    cleanBgDescription
  )
    ? cleanBgDescription[0].toLowerCase() + cleanBgDescription.slice(1)
    : cleanBgDescription;
  const bgAlreadyHasRimOrSeparating = /\b(?:rim\s+light|rim\s+lighting|separat(?:ing|ion))\b/i.test(
    cleanBgDescription
  );
  const bgLightingSentence = bgAlreadyHasRimOrSeparating
    ? `Background setting: ${cleanBgDescription}, accented with deep shadows and ${cleanAccentColor} highlights.`
    : `Deep shadows, ${rimLightPhrase}: ${inlineBgDescription}.`;

  const thumbHeroLine = hasCharacters
    ? `Hero Subject: ${primaryCharClause}, expression: ${cleanExpression}. ${subjectPlacement}.`
    : `Focal Centerpiece: ${cleanHeroMoment}. ${subjectPlacement}.`;

  // Full compiled prompt with typography
  const compiledPrompt = normalizeUnicodeAndDashes([
    `STATIC THUMBNAIL IMAGE ONLY. Single high-impact cover frame. No animation, video, camera movement, or motion blur.`,
    `Framed in ${aspectRatio} aspect ratio for a high-CTR ${targetPlatform} cover.`,
    `Style continuity: ${cleanThumbArtStyle}, ${cleanPalette}.`,
    thumbHeroLine,
    `Visual Conflict: Climactic turning point: ${cleanHeroMoment}. ${bgLightingSentence}`,
    `${safeZoneGuidance}`,
    `Typography & Text Overlay: Graphic headline text "${cleanHook}" rendered in ${storyAdaptiveFont}, in bold uppercase with a thick dark outline and high-contrast fill, positioned ${textPlacement}. Text appears exactly once, perfectly spelled, perfectly legible at small mobile thumbnail scale. No other lettering, subtitles, dialogue, or watermarks.`,
    `--ar ${aspectRatio}`,
  ].join(' '));

  // Clean plate prompt without typography (for Canva / Photoshop editors)
  const cleanPlatePrompt = normalizeUnicodeAndDashes([
    `STATIC THUMBNAIL IMAGE ONLY. Single high-impact background plate. No animation, video, camera movement, or motion blur.`,
    `Framed in ${aspectRatio} aspect ratio for a ${targetPlatform} cover.`,
    `Style continuity: ${cleanThumbArtStyle}, ${cleanPalette}.`,
    thumbHeroLine,
    `Visual Conflict: Climactic turning point: ${cleanHeroMoment}. ${bgLightingSentence}`,
    `${safeZoneGuidance}`,
    `Negative Space & Clean Plate: Clean negative space ${textPlacement}, left completely empty without any text, lettering, words, watermarks, or logos, designed as a clean text-free background plate for custom graphic overlay.`,
    `--ar ${aspectRatio}`,
  ].join(' '));

  return {
    heroMoment,
    expression,
    bgDescription,
    accentColor,
    hookText: cleanHook,
    fontStyle: storyAdaptiveFont,
    alternateHooks: raw.alternateHooks || [],
    compiledPrompt,
    cleanPlatePrompt,
    aspectRatio,
    targetPlatform,
  };
}

/**
 * Infers a high-engagement, story-adaptive CTA question designed to provoke comments
 */
export function inferStoryAdaptiveCtaQuestion(storyPremise?: string, characterName?: string): {
  primaryQuestion: string;
  alternateQuestions: string[];
} {
  const text = (storyPremise || '').toLowerCase();
  const rawChar = characterName ? characterName.trim() : 'the protagonist';
  const char = rawChar.toLowerCase() === 'protagonist' ? 'the protagonist' : rawChar;

  // Underwater / Submarine Flooding Survival (evaluated BEFORE generic dark-room Horror escape branch, distinct from Deep-Sea Sonar Discovery)
  if (
    !/\b(?:library|journal|books?|lighthouse|keeper|bioluminescent|sonar\s+city|ancient\s+city|giant\s+structure|coral\s+citadel)\b/i.test(
      text
    ) &&
    /\b(?:pressure\s+gauge|escape\s+pod|cabin\s+hatch|hull\s+breach|water\s+(?:floods?|rises?)|floods?\s+into|sinking|drown(?:ing)?)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion: 'Would you risk opening the hatch while water is still flooding the cabin, or hold your breath for the escape pod?',
      alternateQuestions: [
        'How many seconds do you think you could keep your cool inside that flooding cabin before panicking?',
        'What was the tensest moment: the dropping pressure gauge, the rising water, or swimming for the surface?',
        `Would you have reached the ocean surface in time in ${char}'s shoes if the hatch jammed?`,
        'What do you think ruptured the submarine hull in the first place?',
      ],
    };
  }

  // Horror / Supernatural / Mirror / Psychological Suspense (evaluated BEFORE incidental moral words like "lie")
  const hasStorybookFableCue =
    /\b(?:paper-cut|storybook|handcrafted|clay\s+creature|woodland\s+creature|drawing\s+.*child|save\s+the\s+forest)\b/i.test(text) &&
    !/\b(?:horror|murder|killer|nightmare|haunt|mimic|warden|doppelganger|blood|scream)\b/i.test(text);
  const isEerieSignalOrGhostMystery =
    !hasStorybookFableCue &&
    /\b(?:eerie|static-filled|ghostly|haunting|never\s+truly\s+die|unexplained|supernatural|chilling|ominous|creepy|spectral|phantom|cursed|weird\s+signal)\b/i.test(
      text
    );

  if (
    !hasStorybookFableCue &&
    (/\b(?:horror|creature|monster|shadow|dark|fear|haunt|escape|trap|mirror|reflection|entity|mimic|warden|unblinking|smiling|never smiled|parallel universe|staring back|half-second late|nightmare|doppelganger|creep|whisper|grin)\b/i.test(
      text
    ) ||
      isEerieSignalOrGhostMystery)
  ) {
    const isMirrorHorror = /\b(?:mirror|reflection|mimic|doppelganger|staring back|half-second late)\b/i.test(text);
    if (isMirrorHorror) {
      return {
        primaryQuestion: 'Would you dare look into the mirror tonight, or cover every glass surface in your home?',
        alternateQuestions: [
          'At what exact moment did you realize the reflection was no longer copying movements?',
          'What would you do if your own reflection stayed behind smiling after you stepped away?',
          'Do you believe mirrors reflect this world, or trap something watching from the other side?',
          'Would you smash the glass right away, or freeze in place?',
        ],
      };
    }

    if (isEerieSignalOrGhostMystery) {
      return {
        primaryQuestion: 'If you heard a repeating voice out of nowhere on a quiet night, would you investigate the source or walk away?',
        alternateQuestions: [
          'Do you think this was just a failing transmitter loop, or something else lingering on that ridge?',
          'Would you climb up toward the tower after dark to trace that signal?',
          'What chills you more—an unexplained signal, or a logical explanation that still leaves one echo behind?',
          'Should signals like this be shut down forever, or preserved as a warning?',
        ],
      };
    }

    return {
      primaryQuestion: 'Would you have stayed behind, or fled the moment things went dark?',
      alternateQuestions: [
        'What would you have done differently to survive?',
        'Would you open that door if your life depended on it?',
        `Was ${char}'s survival luck or calculated strategy?`,
        'Would you enter the darkness to save a companion?',
      ],
    };
  }

  // Explicit high-stakes binary dilemma ("must choose: sell the truth or broadcast it")
  const explicitChoiceMatch = (storyPremise || '').match(
    /\b(?:must choose|forced to choose|has to choose|choose between)[:\s]+([^,.!?]+?\s+or\s+[^,.!?]+)/i
  );
  if (explicitChoiceMatch && explicitChoiceMatch[1]) {
    const rawChoice = explicitChoiceMatch[1].trim().replace(/[.!?]+$/, '');
    const questionPrefix = /^(?:between|whether)\b/i.test(rawChoice)
      ? `Which side would you pick: ${rawChoice}?`
      : `Would you ${rawChoice}?`;
    return {
      primaryQuestion: questionPrefix,
      alternateQuestions: [
        `What would you have chosen in ${char}'s position?`,
        'Is safety worth silence, or should the truth always go public?',
        'Would you take the payoff and walk away, or risk everything to expose it?',
        'What do you think happens next after this choice?',
      ],
    };
  }

  const isSciFiPremise =
    /\b(?:ai|robot|outer\s+space|deep\s+space|spacecraft|spaceship|space\s+station|space\s+suit|cyber|cyberpunk|dystopian|simulation|alien|high[-\s]?tech|biotech|nanotech|futuristic\s+technology|advanced\s+technology|uploaded\s+consciousness|brain\s+implant|memory-chip|hologram|enforcers|android|neural)\b/i.test(
      text
    ) ||
    /\b(?:distant\s+future|far\s+future|future\s+world|year\s+2\d{3}|time\s+travel)\b/i.test(text);

  const isFuturisticSciFi =
    /\b(?:cyber|cyberpunk|dystopian|simulation|alien|memory-chip|hologram|enforcers|android|neural|robot|ai)\b/i.test(
      text
    );

  const isFictionalArchiveOrCosmic =
    /\b(?:secret\s+history|archivist|subterranean\s+library|unwritten\s+(?:leather\s+)?tome|leather\s+tome|extinct\s+solar\s+system|forbidden\s+knowledge|starlight)\b/i.test(
      text
    );

  const isNostalgicOrMagicalFiction =
    /\b(?:warm\s+memor(?:y|ies)|dispenses\s+(?:warm\s+)?memor(?:y|ies)|vending\s+machine|wandering\s+ghosts?|spirits?\s+and\s+wandering|doorway\s+between|magical|enchanted|storybook)\b/i.test(
      text
    );

  // Documentary / Historical / Space / Science Pioneer (evaluated before generic Sci-Fi "space" or default fallback)
  if (
    !isFuturisticSciFi &&
    !isFictionalArchiveOrCosmic &&
    !isNostalgicOrMagicalFiction &&
    !isEerieSignalOrGhostMystery &&
    /\b(?:19\d\d|18\d\d|17\d\d|16\d\d|nasa|apollo|moon landing|lunar|astronaut|history|historic|historical|historian|pioneer|invented|invention|discovered|scientist|swedish|mission|century|archival|true story|real-life|world war)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion: 'Did you already know the story behind this historic moment, or was it new to you?',
      alternateQuestions: [
        'Which unsung pioneer from history deserves a spotlight next?',
        'How different would today look if this moment had turned out differently?',
        'What detail from this true story surprised you the most?',
        'Should more real-life history stories be told like this?',
      ],
    };
  }

  // Finance / Banking / Compliance / Mortgage / Contract Trap / Consumer Protection
  if (
    !isFuturisticSciFi &&
    /\b(?:mortgage|prepayment\s+penalty|loan\s+contract|home\s+loan|lender|lenders|interest\s+payments|principal|zero-penalty|credit\s+score|credit\s+card|hidden\s+fee|penalty\s+fee|clear\s+your\s+debt|out\s+of\s+debt|deposit|deposits|structuring|currency\s+transaction|suspicious\s+activity|anti-money\s+laundering|asset\s+seizures?|frozen\s+accounts?|federal\s+disclosures?|federal\s+crime|compliance\s+officers?|reporting\s+rules)\b/i.test(
      text
    )
  ) {
    const isDepositBanking = /\b(?:deposit|deposits|structuring|currency\s+transaction|suspicious\s+activity|anti-money\s+laundering|asset\s+seizures?|frozen\s+accounts?)\b/i.test(
      text
    );
    if (isDepositBanking) {
      return {
        primaryQuestion: 'Did you know splitting cash deposits under $10,000 can still trigger a federal bank flag?',
        alternateQuestions: [
          'Would you keep large cash savings at home, or deposit everything at once with full paperwork?',
          'Have you ever had a bank freeze or flag a normal cash transaction without warning?',
          'Should banks be required to notify customers before filing an automated report?',
          'What financial reporting rule surprised you the most?',
        ],
      };
    }
    return {
      primaryQuestion: 'Did you check your own loan contract for a hidden penalty clause before signing?',
      alternateQuestions: [
        'Have you ever been hit with an unexpected early-payoff fee or contract fine?',
        'Should prepayment penalty clauses be banned in home loan contracts?',
        'How many borrowers actually read the fine print before signing on the dotted line?',
        'What financial trap caught you by surprise the hardest?',
      ],
    };
  }

  // Emotional Reunion / Forgiveness / Bond Decision (before loose "truth" Mystery trigger)
  const isHardMystery = /\b(?:murder|killer|detective|clue|suspect|crime scene|whodunit|forensic|autopsy)\b/i.test(text);
  if (
    !isHardMystery &&
    /\b(?:must decide|decide whether|old bond|promise to reunite|reunite|reunion|returns changed|childhood friend|forgive|let go|second chance|survive the truth)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion: `Should ${char} trust that old bond again, or walk away?`,
      alternateQuestions: [
        'Can a childhood promise survive twenty years of secrets and distance?',
        `What would you have decided in ${char}'s shoes at that threshold?`,
        'When someone returns changed, do you open the door or keep it shut?',
        'Would you forgive the past to save the bond, or protect yourself?',
      ],
    };
  }

  // Mystery / Detective / Secret (do not let incidental "truth", peaceful wonder "hidden doorway", or archive "secret history" hijack Sci-Fi, reunion, or slice-of-life nostalgia)
  const hasInvestigativeMysteryCue =
    /\b(?:mystery|clue|clues|detective|murder|killer|suspect|crime|forensic|whodunit|secret\s+(?:plot|identity|agent|door|code|message|motive)|conspiracy|disappear|vanish)\b/i.test(
      text
    );
  const hasPeacefulWonderOrNostalgia =
    /\b(?:galaxies|galaxy|nebula|constellation|lantern|warm\s+memor(?:y|ies)|vending\s+machine|warm\s+broth|ramen|cozy|peaceful|kindness|stray\s+cat|cosmic)\b/i.test(
      text
    );
  if (
    !(isFictionalArchiveOrCosmic && !isHardMystery) &&
    !hasPeacefulWonderOrNostalgia &&
    (hasInvestigativeMysteryCue ||
      text.includes('secret') ||
      ((text.includes('hidden') || text.includes('truth')) && !isSciFiPremise))
  ) {
    return {
      primaryQuestion: 'Did you spot the single clue before the reveal, or were you blindsided?',
      alternateQuestions: [
        `What was ${char}'s fatal tactical mistake?`,
        'Who do you believe was secretly behind everything?',
        'Would you have figured out the secret in time?',
        'Did the ending leave questions that still need answering?',
      ],
    };
  }

  // Betrayal / Revenge / Moral Dilemma / Sacrifice / Loyalty
  if (
    /\b(?:betray|betrayal|revenge|lie|lies|lied|lying|trust|moral|sacrifice|justice|crime)\b/i.test(text)
  ) {
    return {
      primaryQuestion: 'Who was truly in the wrong here? Drop your verdict below.',
      alternateQuestions: [
        'Would you ever forgive what was done?',
        'Did the punishment fit the crime, or go too far?',
        `Would you have made the exact same sacrifice as ${char}?`,
        'Was this justified revenge or pure cruelty?',
      ],
    };
  }

  // Sci-Fi / AI / Tech / Space / Future / Cyber
  if (isSciFiPremise) {
    return {
      primaryQuestion: 'Would you accept this technology if it was offered to you today?',
      alternateQuestions: [
        'Is humanity heading toward this exact reality?',
        'Would you upload your consciousness or remain behind?',
        `Was ${char}'s discovery a miracle or a catastrophe?`,
        'Could society ever recover from an outcome like this?',
      ],
    };
  }

  // Fantasy / Magic / Kingdom / Myth / Supernatural Power (strict whole-word checks so "seeking" or "solar-powered" never false-trigger)
  if (
    /\b(?:magic|magical|spell|spells|sorcery|sorcerer|wizard|witchcraft|dragon|dragons|kingdom|kings|queens?|curse|cursed|enchanted|superpower|superpowers|(?:supernatural|mystical|arcane|godlike|forbidden)\s+power)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion: 'If you possessed this power, how would you have used it?',
      alternateQuestions: [
        'Was the curse broken, or did it merely take a new form?',
        `Did ${char} make the right pact in the end?`,
        'Which realm or faction would you pledge loyalty to?',
        'What price would you pay for that knowledge?',
      ],
    };
  }

  // Desert / Nomad / Wasteland Expedition / Mirage / Oasis Quest
  if (
    /\b(?:nomad|caravan|dune\s+sea|endless\s+(?:dune|desert|wasteland)|oasis|mirage|crystallized\s+mirrors?|seeking\s+an\s+oasis|mechanical\s+beasts?)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'If an impossible oasis of crystallized mirrors appeared in the middle of the wasteland, would you walk into it or turn back?',
      alternateQuestions: [
        'What do you think actually waits inside an oasis made entirely of mirrors?',
        `Would you follow ${char} across an endless dune sea without knowing what awaits?`,
        'Is this mirror oasis a real sanctuary, or a desert mirage trap?',
        'How far would you travel across an endless desert chasing a single legend?',
      ],
    };
  }

  // Storybook / Living Art / Childhood Drawing / Fragile World Rescue
  if (
    /\b(?:paper-cut|inkwell|ink\s+dries|finish\s+the\s+drawing|drawing\s+\w+\s+as\s+a\s+child|last\s+living\s+tree|handcrafted\s+clay\s+creature|storybook|brought\s+to\s+life)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'If a creature you drew as a child came to life to guard the last living tree, would you risk everything to finish its story?',
      alternateQuestions: [
        'What childhood drawing do you wish could step off the page in real life?',
        `Do you think ${char} finished the drawing in time before the ink dried?`,
        'Would you trust a forgotten map from a storybook world if it led somewhere real?',
        'Which detail in this paper-cut world would you want to explore first?',
      ],
    };
  }

  // Final Watch / Lighthouse / Guiding Light / Quiet Duty
  if (
    /\b(?:lighthouse|final\s+watch|watch\s+was\s+over|guide\s+the\s+lost\s+souls|fresnel\s+lens|light\s+would\s+guide|lit\s+the\s+lamp)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'Even if nobody ever knew your name, would you stay behind to keep the light burning for others?',
      alternateQuestions: [
        'What does the light mean to you in those final moments?',
        `Do you think ${char}'s final watch saved someone out in that storm?`,
        'Who in your life has been a quiet guiding light when everything went dark?',
        'Should some sacrifices stay quiet, or deserve to be remembered forever?',
      ],
    };
  }

  // Lost Archive / Submerged Library / Relic Preservation / Forbidden Tome
  if (
    /\b(?:submerged\s+library|subterranean\s+library|coastal\s+library|archivist|leather\s+tome|unwritten\s+(?:leather\s+)?tome|secret\s+history|forbidden\s+knowledge|world\s+lost\s+to\s+water|surviving\s+paper\s+books|sealed\s+leather\s+journal|lost\s+(?:knowledge|books|library|archive)|flooded\s+ruins)\b/i.test(
      text
    )
  ) {
    const isFloodedArchive = /\b(?:submerged|coastal|drown|flooded|water)\b/i.test(text);
    if (isFloodedArchive) {
      return {
        primaryQuestion:
          'If the world drowned tomorrow and you could save only one dry book from the ruins, what would it be?',
        alternateQuestions: [
          'What secret from a lost world do you think is written inside that sealed journal?',
          'How far would you search through flooded ruins just to hold real paper again?',
          'What piece of human knowledge would hurt most to lose forever?',
          'If someone found your journal centuries later, what would you want them to read?',
        ],
      };
    }
    return {
      primaryQuestion:
        'If you unearthed a secret archive holding the lost history of a vanished world, would you unlock it or seal it back away?',
      alternateQuestions: [
        'What truth would you expect to find written inside an unwritten tome?',
        'Would you share forbidden knowledge with the world, or protect it in silence?',
        'What piece of forgotten history would you risk everything to uncover?',
        'If starlight revealed hidden words before your eyes, would you keep reading?',
      ],
    };
  }

  // Nostalgic / Memory / Comfort Sanctuary / Spirit Folklore
  if (
    !/\b(?:galax(?:y|ies)|cosmic|nebula|doorway\s+between)\b/i.test(text) &&
    /\b(?:restores?\s+mortal\s+memor(?:y|ies)|warm\s+memor(?:y|ies)|dispenses\s+(?:warm\s+)?memor(?:y|ies)|forgotten\s+memor(?:y|ies)|lost\s+memor(?:y|ies)|nostalg|warm\s+broth|ramen|vending\s+machine|(?:paper\s+|glowing\s+|wooden\s+|warm\s+)?lantern(?!\s+(?:room|tower|chamber|housing|drifts\b))|wandering\s+ghosts?|spirits?\s+and\s+wandering|comfort\s+food|healing\s+meal)\b/i.test(
      text
    )
  ) {
    const isMemoryDrinkOrSnack = /\b(?:vending\s+machine|warm\s+memor(?:y|ies)|dispenses)\b/i.test(text);
    if (isMemoryDrinkOrSnack) {
      return {
        primaryQuestion:
          'If a late-night vending machine dispensed one warm memory from your past, which moment would you press for?',
        alternateQuestions: [
          'What childhood scent, song, or midnight stop takes you straight back to another decade?',
          'Would you keep revisiting a warm memory on hard nights, or leave the machine behind?',
          'Who is someone from an earlier chapter of your life you would share that quiet night with?',
          'What everyday corner spot in your city feels almost like a portal to the past?',
        ],
      };
    }
    return {
      primaryQuestion:
        'If one warm meal could bring back any forgotten memory, which moment from your life would you choose?',
      alternateQuestions: [
        'Who is someone from your past you wish could sit beside you for one quiet midnight meal?',
        'Do you think forgotten memories fade away, or wait quietly until something brings them back?',
        'What scent or comfort dish instantly unlocks your clearest memory?',
        'Would you rather revisit your happiest memory once, or heal a quiet regret?',
      ],
    };
  }

  // Cosmic Wonder / Celestial Threshold / Portal Between Worlds
  if (
    /\b(?:between\s+(?:worlds|galaxies|stars)|galaxies|nebula|constellation|celestial|doorway\s+between|cosmic|drifting\s+lantern|lone\s+lantern)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'If a quiet doorway opened between galaxies right in front of you, would you step through without knowing what lies beyond?',
      alternateQuestions: [
        'Where do you imagine a lone lantern drifting between stars would lead?',
        'Would you follow an unknown light into another cosmos, or watch from the threshold?',
        'What world beyond our stars would you hope to find on the other side?',
        'Does that quiet threshold feel like an ending, or the start of a new journey?',
      ],
    };
  }

  // Deep-Sea / Ocean Discovery / Acoustic Anomaly / Uncharted Exploration
  if (
    /\b(?:deep[-\s]*sea|mariana\s+trench|submersible|submarine|underwater\s+(?:city|metropolis|ruins|civilization)|sonar|harmonic(?:s)?|ocean\s+floor|abyssal|uncharted\s+(?:depths|waters)|marine\s+biologist)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'If something buried miles beneath the ocean answered your signal, would you dive closer or turn back?',
      alternateQuestions: [
        'What do you think built an illuminated city at the bottom of the ocean?',
        'Would you trust a musical signal coming from the deepest trench on Earth, or cut the engines?',
        'Do you believe uncharted ruins or civilizations still lie hidden beneath our oceans?',
        'What do you think happens the moment they answer that harmonic pulse?',
      ],
    };
  }

  // Premonition / Future-Prediction / Time-Warning Thriller
  if (
    /\b(?:future\s+headlines?|before\s+they\s+happen|predict(?:s|ing)?\s+(?:the\s+)?future|captures?\s+future|ten\s+minutes\s+before|minutes\s+before\s+(?:it|they)\s+happen|tomorrow'?s\s+(?:news|headlines?)|warning\s+from\s+(?:the\s+)?future)\b/i.test(
      text
    )
  ) {
    return {
      primaryQuestion:
        'If you captured proof of an event ten minutes before it happened, would you try to stop it or walk away?',
      alternateQuestions: [
        'Would you destroy that film immediately, or wait to see if the future actually comes true?',
        'If you could see ten minutes ahead, would changing it save someone or make things worse?',
        'What do you think appears on the very next frame of that roll?',
        'Do you believe warning people in time would even work?',
      ],
    };
  }

  // General / Viral short-form engagement default
  const isCharacterless = !characterName || /^the\s+story$/i.test(char);
  return {
    primaryQuestion: isCharacterless
      ? 'What moment in this story struck you the most? Tell us below.'
      : `What would you have chosen in ${char}'s position? Tell us below.`,
    alternateQuestions: [
      isCharacterless
        ? 'What detail stood out most to you at the end?'
        : 'Did they make the right call at the end, or a huge mistake?',
      'How would you have handled this turning point?',
      'Do you believe there was another way out?',
      'What do you predict happens in Episode 2?',
    ],
  };
}

/**
 * Compiles a production-grade, safe-zone compliant CTA Outro prompt
 * Adaptable across TikTok, YouTube Shorts, and General platforms,
 * as well as Text-to-Image (T2I) and Text-to-Video (T2V) modalities.
 */
export function compileCtaPrompt(params: {
  storyPremise?: string;
  styleProfile?: StyleProfile;
  characterSheet?: Record<string, string>;
  format?: StoryFormat;
  platform?: CtaPlatform;
  modality?: CtaModality;
  questionText?: string;
  engagementType?: CtaEngagementType;
}): CtaPromptData {
  const platform = params.platform || 'tiktok';
  const modality = params.modality || 'video';
  const engagementType = params.engagementType || 'question';

  const isWidescreen = params.format === 'long';
  const aspectRatio: '16:9' | '9:16' = isWidescreen ? '16:9' : '9:16';

  const toCtaTitleCase = (val: string): string =>
    val.replace(/\b([a-z])([a-z0-9']*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);

  // Primary character extraction for identity lock (expression-free)
  const formatCtaRoleName = (rawKey: string): string => {
    const trimmed = rawKey.trim();
    const hasCamelBoundary = /[a-z0-9][A-Z]/.test(trimmed) || /[A-Z]{2,}[a-z]/.test(trimmed);
    const spaced = trimmed
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // Keep proper-name + epithet titles like "Joon the Photographer" intact without stacking "the "
    if (/\b(?:the|of)\b/i.test(spaced)) {
      return spaced;
    }
    const lower = spaced.toLowerCase();
    const isGenericRole =
      hasCamelBoundary ||
      /\b(?:protagonist|narrator|photographer|detective|soldier|scientist|survivor|child|mother|father|driver|archivist|diver|doctor|stranger|victim|hero|explorer|journalist|writer|teacher|student|guard|pilot|captain|officer|knight|king|queen|engineer|astronaut|astronauts|courier|nurse|surgeon|worker|researcher|operative|operatives|enforcers|guards|soldiers|chef|cook|baker|keeper|owner|master|vendor|merchant|waiter|barista|bartender|host|elder|monk|priest|witch|wizard|healer|guardian|warden|ghost|spirit|patron|traveler|wanderer|blacksmith|clockmaker|tinker|shoemaker|tailor|librarian|caretaker|watchman|nomad|pilgrim|hermit|scout|tracker|beast|cat|dog|fox|wolf|deer|owl|raven|crow|creature|companion|lantern|wisp|orb|beacon|drone)\b$/i.test(
        lower
      );
    if (isGenericRole) {
      return `the ${lower}`;
    }
    return spaced === lower ? toCtaTitleCase(spaced) : spaced;
  };

  const isMono = isMonochromeStyle(params.styleProfile);
  const characters = Object.entries(params.characterSheet || {});
  const hasCharacters = characters.length > 0;
  let primaryCharName = 'the story';
  let primaryCharClause = 'the central visual centerpiece';
  let isNonHumanoidCta = false;
  if (hasCharacters) {
    const [rawName, rawDesc] = characters[0];
    const cleanDesc = sanitizeMonochromeLighting(
      (stripTransientExpressionsAndPoses(rawDesc) || rawDesc).replace(/[.!?]+$/, '').trim(),
      params.styleProfile
    );
    const formattedName = formatCtaRoleName(rawName);
    primaryCharName = formattedName;
    primaryCharClause = `${formattedName} (locked visual identity: ${cleanDesc})`;
    const combinedEntityText = `${rawName.replace(/_/g, ' ')} ${rawDesc}`;
    const hasHumanEntity =
      /\b(?:girl|boy|woman|man|person|human|keeper|traveler|child|mother|father|photographer|detective|soldier|scientist|biologist|engineer|doctor|archivist|diver|courier|pilot|captain|officer|knight|king|queen|elder|monk|priest|witch|wizard)\b/i.test(
        combinedEntityText
      );
    if (
      !hasHumanEntity &&
      /\b(?:featureless|no\s+facial\s+features|faceless|glowing\s+orb|floating\s+(?:lantern|orb|beacon|wisp|crystal)|stone\s+monolith|lantern|spirit|wisp|orb|beacon|cat|stray\s+cat|dog|fox|wolf|owl|raven|crow|deer|creature|drone|spacecraft|starship|submersible|locomotive)\b/i.test(
        combinedEntityText
      )
    ) {
      isNonHumanoidCta = true;
    }
  }

  // Question resolution (strip production age prefixes & trailing "the <role>" epithet from named characters like "Joon the Photographer" -> "Joon")
  const namedShortSubject = primaryCharName.replace(/\s+the\s+[a-z][a-z\s-]+$/i, '').trim();
  const ctaQuestionSubject = hasCharacters
    ? (namedShortSubject || primaryCharName).replace(/^(?:Adult|Young|Old|Older|Teen|Child|Elder)\s+/i, '').trim() ||
      primaryCharName
    : 'the story';
  const { primaryQuestion, alternateQuestions } = inferStoryAdaptiveCtaQuestion(params.storyPremise, ctaQuestionSubject);
  const activeQuestion =
    params.questionText && params.questionText.trim().length > 0
      ? params.questionText.trim()
      : primaryQuestion;

  const rawArtStyle = sanitizeSharedVisualStyle(params.styleProfile?.artStyle || 'Cinematic realistic') || 'Cinematic realistic';
  const eraScopedArtStyle = (sanitizeStyleForEra(rawArtStyle, 'present') || rawArtStyle).replace(/[.!?]+$/, '').trim();
  const artStyle =
    modality === 'image'
      ? sanitizeKineticMotionForImage(eraScopedArtStyle)
      : sanitizeAudioFromLighting(eraScopedArtStyle, true) || eraScopedArtStyle;
  const rawPalette = params.styleProfile?.colorPalette || 'high-contrast dramatic lighting, rich atmospheric haze';
  const rawColorPalette = (
    sanitizeStyleForEra(
      sanitizeMonochromeLighting(rawPalette, params.styleProfile),
      'present'
    ) || sanitizeMonochromeLighting(rawPalette, params.styleProfile)
  )
    .replace(/[.!?]+$/, '')
    .trim();
  const colorPalette = /^[A-Z][a-z]/.test(rawColorPalette)
    ? rawColorPalette[0].toLowerCase() + rawColorPalette.slice(1)
    : rawColorPalette;
  const rawLighting =
    params.styleProfile?.lighting || 'deep directional key light with saturated rim backlight';
  const cleanedRawLighting = sanitizeAudioFromLighting(rawLighting, modality === 'image') || rawLighting;
  const staticSafeLighting =
    modality === 'image'
      ? sanitizeStyleForEra(
          cleanedRawLighting
            .replace(/,?\s*\b(?:transitioning|shifting|fading|morphing)\s+to\b[^.;]*/gi, '')
            .replace(/,\s*$/, '')
            .trim() || cleanedRawLighting,
          'present'
        )
      : sanitizeStyleForEra(cleanedRawLighting, 'present');
  const lighting = sanitizePromptGrammarAndTypos(
    (
      isMono
        ? sanitizeMonochromeLighting(staticSafeLighting, params.styleProfile) ||
          'stark chiaroscuro contrast lighting with deep ink shadows'
        : staticSafeLighting || cleanedRawLighting
    )
      .replace(/[.!?]+$/, '')
      .trim()
  );

  // Platform specific safe zone rules & UI annotations
  let platformLabel = 'TikTok';
  let safeZoneGuidance = '';
  let uiCalloutGuidance = '';
  let cleanPlateGuidance = '';

  if (platform === 'tiktok') {
    platformLabel = isWidescreen ? 'TikTok Widescreen 16:9' : 'TikTok 9:16 Vertical';
    safeZoneGuidance = isWidescreen
      ? 'TikTok 16:9 widescreen safe zone layout: Maintain 10% clearance around all edges and keep the bottom 15% free of critical text for player controls.'
      : 'TikTok safe zone layout: Keep the right 18% completely empty to avoid overlap with vertical like, comment, bookmark, and share icon buttons. Keep the bottom 22% clear for account name, video caption lines, and audio disc. Keep top 12% clear for search and feed tabs.';

    if (engagementType === 'question') {
      uiCalloutGuidance = `UI Engagement Callout: Center safe-zone graphic card displaying the intriguing question "${activeQuestion}" in bold readable sans-serif, with a subtle dark backdrop bar. Below the question, an action tag: "Drop your verdict in the comments". Positioned safely in the center band, strictly clear of UI overlays.`;
    } else if (engagementType === 'follow_subscribe') {
      uiCalloutGuidance = `UI Engagement Callout: Center safe-zone graphic card displaying "${activeQuestion}" with a prominent follow badge: "[+] Follow for more" and comment cue "What would you do?", positioned in the safe center-left quadrant, strictly clear of UI controls.`;
    } else {
      uiCalloutGuidance = `UI Engagement Callout: Center safe-zone graphic card displaying the moral dilemma "${activeQuestion}" with voting tags "[Option A] vs [Option B] · Comment your choice", positioned in the center safe zone.`;
    }

    cleanPlateGuidance =
      'Clean Plate & Negative Space: Center safe-zone kept completely empty with clean atmospheric depth and dark vignette. No text, letters, question marks, logos, or UI buttons anywhere in frame, designed as a pristine background plate for editors to overlay questions and stickers in CapCut or Premiere.';
  } else if (platform === 'youtube_shorts') {
    platformLabel = isWidescreen ? 'YouTube Widescreen 16:9' : 'YouTube Shorts 9:16 Vertical';
    safeZoneGuidance = isWidescreen
      ? 'YouTube 16:9 widescreen safe zone layout: Keep the lower 15% strictly clear for the progress scrub bar and player controls, keep the bottom-right corner clear for duration and watermark badges, and leave upper-right and lower-left end-screen card zones balanced.'
      : 'YouTube Shorts safe zone layout: Keep the bottom 20% strictly clear of text and focal faces for the channel avatar, channel name, and subscribe button. Keep the right 15% clear for engagement icons (thumbs up, comments, share, remix). Keep top 10% clear.';

    if (engagementType === 'question') {
      uiCalloutGuidance = isWidescreen
        ? `UI Engagement Callout: Upper-center safe zone end-screen graphic displaying "${activeQuestion}" in high-contrast clean typography with sharp drop shadow. Below it, a subtle prompt line: "Share your thoughts in the comments · Subscribe for more stories".`
        : `UI Engagement Callout: Upper-middle safe zone graphic displaying "${activeQuestion}" in high-contrast clean typography with sharp drop shadow. Below it, a subtle prompt line: "Share your thoughts in the comments · Subscribe for more stories".`;
    } else if (engagementType === 'follow_subscribe') {
      uiCalloutGuidance = `UI Engagement Callout: Upper-middle safe zone displaying "${activeQuestion}" along with a clean "Subscribe" action indicator and bell reminder, placed safely clear of lower player overlays.`;
    } else {
      uiCalloutGuidance = `UI Engagement Callout: Centered safe zone displaying "${activeQuestion}" with interactive prompt: "Drop your verdict below · Subscribe for the sequel".`;
    }

    cleanPlateGuidance = isWidescreen
      ? 'Clean Plate & Negative Space: Center and upper-center safe zone kept completely empty with atmospheric lighting. Zero text, no typography, no watermarks, no channel logos, engineered as a clean widescreen plate for YouTube end-screen cards and editor overlays.'
      : 'Clean Plate & Negative Space: Center and upper-center safe zone kept completely empty with atmospheric lighting. Zero text, no typography, no watermarks, no channel logos, engineered as a clean plate for native Shorts text and sticker tools.';
  } else {
    // General / Multi-platform
    platformLabel = isWidescreen ? 'General Widescreen 16:9' : 'General Portrait 9:16';
    safeZoneGuidance =
      'Universal safe zone layout: Maintain 10% margin clearance on all four borders. Balanced cinematic composition compatible with Instagram Reels, X video, web embeds, and horizontal players.';

    uiCalloutGuidance = `UI Engagement Callout: High-contrast centered outro title card displaying "${activeQuestion}" in crisp modern editorial typography, with a sleek interactive subline: "Comment your thoughts below · Follow for the next chapter". Positioned in the central safe zone with subtle dark backdrop backing for maximum cross-platform legibility.`;
    cleanPlateGuidance =
      'Clean Plate & Negative Space: Central viewing area left spacious and free of any printed text, typography, logos, or graphics, designed as a universal text-free background plate for cross-platform editors.';
  }

  // Modality specific instruction
  let modalityHeader = '';
  let visualActionClause = '';

  const inlineLighting = /^[A-Z][a-z]/.test(lighting)
    ? lighting[0].toLowerCase() + lighting.slice(1)
    : lighting;

  const isWarmOrBittersweet =
    /\b(?:warm|gentle|bittersweet|memor(?:y|ies)|nostalg|cozy|healing|broth|kind|peaceful|restore|restores|spirits?)\b/i.test(
      `${params.storyPremise || ''} ${lighting}`
    ) &&
    !/\b(?:horror|murder|killer|trap|betray|revenge|entity|mimic|monster|survival|crime|penalty|seizure|arrest)\b/i.test(
      `${params.storyPremise || ''}`
    );

  const isWonderOrDiscovery =
    /\b(?:deep[-\s]*sea|mariana|trench|submersible|underwater\s+(?:city|metropolis)|illuminated|sonar|harmonic(?:s)?|biologist|discovery|wonder|uncharted|oasis|mirage|crystallized|nomad|caravan|dune\s+sea|galax(?:y|ies)|nebula|cosmic|starlight|celestial|doorway)\b/i.test(
      `${params.storyPremise || ''}`
    ) &&
    !/\b(?:horror|murder|killer|trap|betray|revenge|entity|mimic|monster|survival|crime)\b/i.test(
      `${params.storyPremise || ''}`
    );

  const hasFaceWithoutHeadgear = /\b(?:face|stubble|beard|cheekbones?|chin|eyebrows?|hairline|goggles\s+pushed\s+up\s+on\s+forehead)\b/i.test(
    primaryCharClause
  );
  const hasHelmetOrVisor =
    /\b(?:helmet|helmeted|visor|space\s+suit|diving\s+suit|welding\s+mask|gas\s+mask|face\s+shield)\b/i.test(
      `${primaryCharClause} ${artStyle}`
    ) && !hasFaceWithoutHeadgear;
  const isBareStickman =
    !hasHelmetOrVisor && /\b(?:stickman|stick[-\s]*figure|circle\s+head)\b/i.test(`${primaryCharClause} ${artStyle}`);

  if (modality === 'video') {
    modalityHeader = `CINEMATIC 3-SECOND OUTRO VIDEO LOOP. ${platformLabel} moving video plate. Continuous seamless atmospheric loop. No jump cuts, no flashing strobes.`;
    if (!hasCharacters) {
      visualActionClause = `Camera motion: slow subtle cinematic dolly in pushing smoothly into the atmospheric focal centerpiece of the story world. Ambient atmospheric particles drift through ${inlineLighting}. ${
        isWarmOrBittersweet
          ? 'The environment holds a serene, luminous stillness with quiet bittersweet warmth.'
          : isWonderOrDiscovery
            ? 'The landscape holds quiet awe and vast scale toward the distant horizon.'
            : 'The setting holds a lingering, unresolved stillness in quiet dramatic suspense.'
      }`;
    } else if (isNonHumanoidCta) {
      visualActionClause = `Camera motion: slow subtle cinematic dolly in pushing smoothly toward ${primaryCharClause}. Ambient atmospheric particles drift through ${inlineLighting}. ${
        isWarmOrBittersweet
          ? 'The centerpiece holds a serene, luminous stillness with quiet bittersweet warmth.'
          : isWonderOrDiscovery
            ? 'The focal subject holds quiet wonder and radiant calm against the vast atmosphere.'
            : 'The focal subject holds a lingering, enigmatic stillness in quiet atmospheric tension.'
      }`;
    } else {
      visualActionClause = `Camera motion: slow subtle cinematic dolly in pushing slowly toward ${primaryCharClause}. Atmospheric ambient dust particles drift through ${inlineLighting}. ${
        isWarmOrBittersweet
          ? 'The subject holds a gentle, knowing stillness toward the camera lens with quiet bittersweet warmth.'
          : isWonderOrDiscovery
            ? 'The figure holds quiet awe and tense wonder facing the mysterious horizon.'
            : 'The subject holds a lingering, unresolved, emotionally resonant stance toward the camera lens in quiet suspense.'
      }`;
    }
  } else {
    modalityHeader = `STATIC OUTRO FRAME ONLY. ${platformLabel} closing freeze frame. Single ${
      isWarmOrBittersweet || isWonderOrDiscovery ? 'expressive' : 'high-tension'
    } still image. Zero camera movement, no motion blur, no video, no multiple frames.`;
    const ctaBackdropPhrase = /\bseparat(?:ion|ing)\b/i.test(inlineLighting)
      ? `${inlineLighting} against atmospheric background shadows`
      : `${inlineLighting}, separating the subject from atmospheric background shadows`;

    const ctaStyleFamily =
      params.styleProfile?.styleFamily || classifyVisualStyleFamily(params.styleProfile?.artStyle);
    const usePhotographicDof = ctaStyleFamily === 'photoreal' || ctaStyleFamily === 'stop_motion';
    const dofFocusClause = usePhotographicDof ? 'Shallow depth of field, sharp cinematic focus' : 'Crisp sharp focus';
    const silhouetteFocusClause = usePhotographicDof ? 'Shallow depth of field, crisp focus' : 'Crisp sharp focus';

    if (!hasCharacters) {
      visualActionClause = isWarmOrBittersweet
        ? `Composition: Atmospheric closing vista framing the central setting and focal centerpiece in serene, glowing stillness. ${dofFocusClause} across the centerpiece details, ${ctaBackdropPhrase}.`
        : isWonderOrDiscovery
          ? `Composition: Atmospheric closing vista framing the central setting and focal centerpiece in quiet awe and vast scale. ${dofFocusClause} across the centerpiece details, ${ctaBackdropPhrase}.`
          : `Composition: Atmospheric closing vista framing the central setting and focal centerpiece in stark, dramatic stillness. ${dofFocusClause} across the centerpiece details, ${ctaBackdropPhrase}.`;
    } else if (isNonHumanoidCta) {
      const entityTone = isWarmOrBittersweet
        ? 'in serene, luminous stillness with warm rim highlights tracing its surface contours'
        : isWonderOrDiscovery
          ? 'in quiet celestial wonder, rim light tracing its silhouette and glowing details against the vast backdrop'
          : 'in stark dramatic stillness, sharp rim highlights tracing its silhouette against deep shadows';
      visualActionClause = `Composition: Atmospheric closing portrait framing ${primaryCharClause} ${entityTone}. ${silhouetteFocusClause} on its silhouette and surface details, ${ctaBackdropPhrase}.`;
    } else if (hasHelmetOrVisor) {
      const tonePosture = isWarmOrBittersweet
        ? 'holding a quiet, gentle stillness, helmeted silhouette angled toward the viewer'
        : isWonderOrDiscovery
          ? 'holding quiet awe and suspense, helmeted silhouette angled toward the frame while the distant glow reflects across the visor'
          : 'locked in a tense climactic stillness, helmeted silhouette facing the frame in stark dramatic contrast';
      visualActionClause = `Composition: Freeze-frame closing portrait of ${primaryCharClause} ${tonePosture}. ${silhouetteFocusClause} on the silhouette and visor outline, ${ctaBackdropPhrase}.`;
    } else if (isBareStickman) {
      const stickTone = isWarmOrBittersweet
        ? 'holding a quiet, warm stillness facing forward, stylized round eyes catching gentle light'
        : isWonderOrDiscovery
          ? 'standing in quiet wonder facing the viewer, minimalist ink silhouette framed with expressive eyes'
          : 'locked in tense, determined stillness facing forward in stark dramatic contrast';
      visualActionClause = `Composition: Freeze-frame closing portrait of ${primaryCharClause} ${stickTone}. ${silhouetteFocusClause} on the drawn figure and silhouette edges, ${ctaBackdropPhrase}.`;
    } else {
      visualActionClause = isWarmOrBittersweet
        ? `Composition: Freeze-frame closing portrait of ${primaryCharClause} holding a warm, knowing stillness, soft expressive eyes meeting the lens with gentle bittersweet emotion. ${dofFocusClause} on facial expression, ${ctaBackdropPhrase}.`
        : isWonderOrDiscovery
          ? `Composition: Freeze-frame closing portrait of ${primaryCharClause} held in quiet awe and suspense, eyes widening subtly toward the glowing unknown. ${dofFocusClause} on expression, ${ctaBackdropPhrase}.`
          : `Composition: Freeze-frame closing portrait of ${primaryCharClause} locked in an intense climactic pause, eyes meeting the lens with deep emotional gravity. ${dofFocusClause} on facial expression, ${ctaBackdropPhrase}.`;
    }
  }

  const framingScopeLabel = isWidescreen ? 'widescreen' : 'short-form';

  // Full compiled prompt with typography (Image mode keeps --ar at very end; Video mode omits --ar)
  const fullParts = [
    modalityHeader,
    `Framed in ${aspectRatio} aspect ratio for high-retention ${framingScopeLabel} outro engagement.`,
    `Style continuity: ${artStyle}, ${colorPalette}.`,
    visualActionClause,
    safeZoneGuidance,
    uiCalloutGuidance,
  ];
  if (modality === 'image') {
    fullParts.push(`--ar ${aspectRatio}`);
  }
  const compiledPrompt = normalizeUnicodeAndDashes(fullParts.join(' '));

  // Clean plate prompt (background only, text-free)
  const cleanPlateParts = [
    modalityHeader,
    `Framed in ${aspectRatio} aspect ratio for high-retention ${framingScopeLabel} outro engagement.`,
    `Style continuity: ${artStyle}, ${colorPalette}.`,
    visualActionClause,
    safeZoneGuidance,
    cleanPlateGuidance,
  ];
  if (modality === 'image') {
    cleanPlateParts.push(`--ar ${aspectRatio}`);
  }
  const cleanPlatePrompt = normalizeUnicodeAndDashes(cleanPlateParts.join(' '));

  return {
    questionText: activeQuestion,
    alternateQuestions,
    engagementType,
    platform,
    modality,
    aspectRatio,
    compiledPrompt,
    cleanPlatePrompt,
  };
}

export interface CompiledI2VPair {
  startFramePrompt: string;
  motionPrompt: string;
  aspectRatio: '16:9' | '9:16';
}

/**
 * Resolves the canonical per-clip duration (3s-15s) for a Google Flow I2V beat clip.
 * Shared across prompt compilation, UI voiceover pace warnings, and CMX 3600 EDL exports.
 */
export function resolveI2VClipSeconds(
  beat?: Pick<Beat, 'estimatedSeconds'>,
  scene?: Pick<Scene, 'estimatedSeconds' | 'beats'>,
  explicitTargetDuration?: number
): number {
  const beatCount = scene?.beats?.length || 1;
  const rawSec =
    explicitTargetDuration && explicitTargetDuration > 0 && beatCount <= 1
      ? explicitTargetDuration
      : beatCount > 1
        ? beat?.estimatedSeconds || (scene?.estimatedSeconds ? scene.estimatedSeconds / beatCount : 4)
        : beat?.estimatedSeconds || scene?.estimatedSeconds || 4;
  return Math.max(3, Math.min(15, Math.round(rawSec)));
}

function stripStaticVisualLocksFromMotion(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*\(([^)]{28,})\)/g, (full, inner: string) => {
      if (/\b(?:build|silhouette|wearing|hair|eyes|jacket|coat|trousers|boots|shoes|dithering|polygon|clay|textures|head|geometry|beard|glasses|spectacles|scar|sleeves)\b/i.test(inner)) {
        return '';
      }
      return full;
    })
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Compiles a beat into a Google Flow / Kling / Runway Image-to-Video (I2V) pair:
 * 1) startFramePrompt: Frozen single still frame with locked visual style, caption-safe 9:16 framing,
 *    zero motion blur, and --ar strictly at the end for Nano Banana / image reference generation.
 * 2) motionPrompt: Concise motion-only prompt describing camera vector, single continuous micro-action,
 *    environment physics, and ambient audio (no --ar, no redundant static wardrobe prose).
 */
export function compileBeatI2VPair(
  beat: Beat,
  scene: Scene,
  styleProfile: StyleProfile | undefined,
  format: StoryFormat = 'short',
  options?: { includeVoiceoverAudio?: boolean; targetVideoDuration?: number }
): CompiledI2VPair {
  const isWidescreen = format === 'long';
  const aspectRatio: '16:9' | '9:16' = isWidescreen ? '16:9' : '9:16';
  const rawExistingStart = beat.userRewritten ? '' : (beat.startFramePrompt || '').trim();
  const hasCompiledStart = /^Generate a single still Start Frame of:/i.test(rawExistingStart);
  const rawBasePrompt = (hasCompiledStart ? beat.imagePrompt : rawExistingStart || beat.imagePrompt || '').trim();

  const rawArtStyle =
    sanitizeSharedVisualStyle(styleProfile?.artStyle || 'Cinematic photorealism') ||
    'Cinematic photorealism';
  const { prompt: promptWithoutStyleConflict, artStyle } = resolveStyleAndCastingCompatibility(
    rawBasePrompt,
    rawArtStyle
  );
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const frozenArtStyle = sanitizeKineticMotionForImage(artStyle).replace(/[.!?]+$/, '').trim();

  // Build frozen Start Frame body
  const sanitizedFrozenBody = sanitizeKineticMotionForImage(promptWithoutStyleConflict)
    .replace(/\b(?:Audio|Sound|Foley|Soundtrack|Dialogue|Ambient sound)\s*:\s*[^.;\n]+[.;]?/gi, '')
    .replace(/\bThe\s+scene\s+uses\s+(?:low[- ]polygon|pixelated|stylized|3d|2d)[^.]*\./gi, '')
    .replace(/\bStyle\s*:\s*[^.;\n]+[.;]?/gi, '')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\s*--ar\s+[0-9:]+/gi, '')
    .trim();
  let baseStartFrameBody = normalizeUnicodeAndDashes(
    stripLeadingOrientationPrefixes(sanitizedFrozenBody)
  );

  // Repair missing "of" directly between framing+angle and an article/subject ("Wide Establishing Shot, low-angle a mid-thirties male" -> "... low-angle of a mid-thirties male")
  baseStartFrameBody = baseStartFrameBody.replace(
    /^((?:Extreme\s+Wide\s+Shot|Wide\s+Establishing\s+Shot|Wide\s+Shot|Medium\s+Close-Up|Medium\s+Shot|Extreme\s+Close-Up|Close-Up|Over-the-Shoulder(?:\s*\(OTS\))?|Point-of-View(?:\s*\(POV\))?),\s*(?:eye[-\s]*level|low[-\s]*angle|high[-\s]*angle|birds?[-\s]*eye|worms?[-\s]*eye|dutch[-\s]*tilt))\s+(?=(?:a|an|the|this|that|two|three|four|five|one|several|multiple)\b)/i,
    '$1 of '
  );

  // Drop pure trailing style-echo sentence if it just repeats artStyle opener right before "Visual Style:"
  const styleLeadTokens = frozenArtStyle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (styleLeadTokens.length >= 3) {
    const startSentences = baseStartFrameBody.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (startSentences.length > 1) {
      const lastSentence = startSentences[startSentences.length - 1];
      const lastLower = lastSentence.toLowerCase();
      const matchesStyleOpener = styleLeadTokens.every((t) => lastLower.includes(t));
      const hasActionVerb = /\b(?:stands?|sits?|hunches?|looks?|stares?|turns?|spins?|reaches?|pulls?|opens?|holds?|creeps?|extends?|casts?|tilts?|screams?)\b/i.test(
        lastLower
      );
      if (matchesStyleOpener && !hasActionVerb) {
        startSentences.pop();
        baseStartFrameBody = startSentences.join(' ').trim();
      }
    }
  }

  const shotType = beat.shotType || 'Medium Shot';
  const cameraAngle = beat.cameraAngle || 'Eye-level';
  const cameraMovement = normalizeCameraMovement(beat.cameraMovement);
  const rawLighting = scene?.lightingState || styleProfile?.lighting || 'natural cinematic lighting';
  const lightingBase = isMonochromeStyle(styleProfile)
    ? sanitizeMonochromeLighting(rawLighting, styleProfile) ||
      'stark high-contrast chiaroscuro ink lighting with crisp cast shadows'
    : rawLighting;
  const startLighting = sanitizeKineticMotionForImage(lightingBase);

  const orientationText = isWidescreen
    ? 'Cinematic 16:9 widescreen composition'
    : 'Vertical 9:16 portrait composition';
  const captionSafeZone = isWidescreen
    ? 'Balanced widescreen rule-of-thirds composition.'
    : 'Subject framed in upper-middle third with clean lower-third space clear for captions.';

  const startParts: string[] = [
    `Generate a single still Start Frame of: ${orientationText}. Static reference keyframe, crisp edges, zero motion blur. ${captionSafeZone}`,
  ];

  const lowerBase = baseStartFrameBody.toLowerCase();
  const alreadyOpensWithFraming =
    lowerBase.startsWith(shotType.toLowerCase()) ||
    /^(?:extreme\s+wide|wide(?:\s+establishing|\s+angle)?|medium\s+close-up|medium|extreme\s+close-up|close-up|macro|over-the-shoulder|point-of-view|whip[-\s]*pan)\b/i.test(
      baseStartFrameBody
    );
  if (!alreadyOpensWithFraming) {
    startParts.push(`${shotType}, ${cameraAngle}.`);
  }

  startParts.push(baseStartFrameBody);

  const hasExplicitLightingInBody =
    /\b(?:lighting:|key light|sunlight|moonlight|candlelight|twilight|light bulb|bulb illumination|bare bulb|neon|lantern|flashlight|torchlight|rim light|firelight|daylight|overcast|lamp glow)\b/i.test(
      lowerBase
    );
  if (!hasExplicitLightingInBody) {
    startParts.push(`Atmospheric Lighting: ${startLighting}.`);
  }

  if (
    !lowerBase.includes('shot on') &&
    !lowerBase.includes('lens') &&
    !lowerBase.includes('render craft:')
  ) {
    startParts.push(getStyleNativeRenderCue(styleFamily, false, beat.optics, artStyle));
  }

  const fullStyleLower = frozenArtStyle.toLowerCase().trim();
  if (!lowerBase.includes('visual style:') && (!fullStyleLower || !lowerBase.includes(fullStyleLower))) {
    startParts.push(`Visual Style: ${frozenArtStyle}.`);
  }

  startParts.push(`--ar ${aspectRatio}`);
  const startFramePrompt = hasCompiledStart
    ? normalizeUnicodeAndDashes(sanitizeKineticMotionForImage(rawExistingStart))
    : normalizeUnicodeAndDashes(startParts.join(' '));

  const clipSec = resolveI2VClipSeconds(beat, scene, options?.targetVideoDuration);

  // Build concise Motion Prompt for Flow Frames-to-Video / Kling I2V
  const explicitMotion = beat.userRewritten ? '' : (beat.i2vMotionPrompt || '').trim();
  if (explicitMotion) {
    const syncedExplicit = stripStaticVisualLocksFromMotion(explicitMotion)
      .replace(/(?:[;,.]\s*)?\bSetting\s+details\s+across\s+[^.;\n]+[.;]?/gi, '')
      .replace(/(Animate from the Start Frame\s*\()\d+(s clip\):)/i, `$1${clipSec}$2`)
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([.;,])/g, '$1')
      .replace(/;\s*(?=Audio:)/gi, '. ')
      .trim();
    return {
      startFramePrompt,
      motionPrompt: normalizeUnicodeAndDashes(syncedExplicit),
      aspectRatio,
    };
  }

  const motionDirective = buildVideoMotionDirective(cameraMovement);
  const strippedActionSource = stripStaticVisualLocksFromMotion(
    stripLeadingOrientationPrefixes(rawBasePrompt)
      .replace(/\b(?:Visual\s+Style|Render\s+Craft|Optics|Atmospheric\s+Lighting)\s*:\s*[^.;\n]+[.;]?/gi, '')
      .replace(/\bSetting\s+details\s+across\s+[^.;\n]+[.;]?/gi, '')
      .replace(/\b(?:Audio|Sound|Foley|Soundtrack|Dialogue|Ambient sound)\s*:\s*[^.;\n]+[.;]?/gi, '')
      .replace(/\s*--ar\s+[0-9:]+/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );

  // Extract complete action sentence(s) without chopping mid-clause or repeating static framing/wardrobe prose
  const framingOpenerRegex =
    /^(?:Extreme\s+Wide\s+Shot|Wide\s+Establishing\s+Shot|Wide\s+angle\s+eye\s+level\s+shot(?:\s+captures)?|Wide\s+Shot|Medium\s+Close-Up|Medium\s+Shot|Extreme\s+Close-Up|Close-Up|Over-the-Shoulder(?:\s*\(OTS\))?|Point-of-View(?:\s*\(POV\))?|Macro)(?:\s*,\s*(?:eye[-\s]*level|low[-\s]*angle|high[-\s]*angle|birds?[-\s]*eye|worms?[-\s]*eye|dutch[-\s]*tilt))?(?:\s+of\b|\s*[,.:])?\s*/i;
  const cleanFlowMotionOpener = (clause: string): string => {
    let cleaned = clause.trim();
    // Strip leading locative/prepositional fragments ("across dune sea as Desert Nomad strides..." -> "Desert Nomad strides...")
    cleaned = cleaned
      .replace(
        /^(?:across|inside|outside|within|behind|beneath|under|near|above|around|along|beside|past|beyond|through|in|at|on|from)\s+(?:a\s+|an\s+|the\s+)?[^,.;!?]{1,50}?\s+(?:as|while)\s+/i,
        ''
      )
      .replace(/^(?:past|of|over)\s+(?=(?:[A-Z]|the\s+|a\s+|an\s+))/i, '')
      .trim();
    if (cleaned.length > 0) {
      cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return cleaned;
  };
  const rawSentences = strippedActionSource
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const isStyleSummarySentence = (s: string): boolean => {
    const low = s.toLowerCase();
    const matchesLead = styleLeadTokens.length >= 3 && styleLeadTokens.every((t) => low.includes(t));
    const hasActionVerb = /\b(?:stands?|sits?|hunches?|looks?|stares?|turns?|spins?|reaches?|pulls?|opens?|holds?|creeps?|extends?|casts?|tilts?|screams?|moves?|steps?|unrolls?|walks?|raises?|drops?)\b/i.test(
      low
    );
    return (matchesLead || /\b(?:heavy 35mm film grain|peeling wallpaper textures|still-lit|illumination)\b/i.test(low)) && !hasActionVerb;
  };

  let candidateSentences: string[] = [];
  if (rawSentences.length > 1) {
    const firstSentence = rawSentences[0];
    const firstStartsWithFraming = framingOpenerRegex.test(firstSentence);
    const tailSentences = rawSentences.slice(1).filter((s) => !isStyleSummarySentence(s));
    const tailDependsOnSentence1Object =
      tailSentences.length > 0 &&
      /\b(?:behind|beside|around|with|toward)\s+(?:them|those)\b/i.test(tailSentences[0]);
    if (firstStartsWithFraming && tailSentences.length > 0 && !tailDependsOnSentence1Object) {
      candidateSentences = tailSentences;
    } else {
      candidateSentences = rawSentences
        .map((s, idx) => (idx === 0 ? s.replace(framingOpenerRegex, '').trim() : s))
        .filter((s) => s.length > 0 && !isStyleSummarySentence(s));
    }
  } else if (rawSentences.length === 1) {
    const cleanSingle = rawSentences[0].replace(framingOpenerRegex, '').trim();
    if (cleanSingle) candidateSentences = [cleanSingle];
  }

  let selectedAction = '';
  let wordBudgetUsed = 0;
  const chosenSentences: string[] = [];
  for (const s of candidateSentences) {
    const wc = s.split(/\s+/).filter(Boolean).length;
    if (chosenSentences.length === 0) {
      chosenSentences.push(cleanFlowMotionOpener(s));
      wordBudgetUsed += wc;
    } else if (wordBudgetUsed + wc <= 40) {
      chosenSentences.push(s);
      wordBudgetUsed += wc;
    } else {
      break;
    }
  }
  selectedAction = chosenSentences.join(' ').trim();
  if (!selectedAction && beat.depicts && beat.depicts.trim()) {
    selectedAction = cleanFlowMotionOpener(beat.depicts.trim());
  }
  const conciseAction = selectedAction.replace(/[.,;:!?]+$/, '').trim();

  const styleCadence =
    styleFamily === 'stop_motion'
      ? 'Preserve tactile 12fps stop-motion clay physics and unchanged surface texture.'
      : styleFamily === 'illustration_2d'
        ? 'Preserve consistent 2D hand-crafted linework and surface tone throughout motion.'
        : 'Preserve identical character anatomy, wardrobe, lighting, and environment landmarks from the Start Frame.';

  const extractedMotionAudio = rawBasePrompt.match(
    /\b(?:Audio|Sound|Foley|Soundtrack|Dialogue|Ambient sound)\s*:\s*([^.;\n]+)[.;]?/i
  );
  const rawFoley = (
    beat.soundCue && beat.soundCue.trim()
      ? beat.soundCue.trim().replace(/[.;]+$/, '')
      : extractedMotionAudio?.[1]?.trim().replace(/[.;]+$/, '') || ''
  )
    .replace(/[\[\]]/g, '')
    .trim();

  const soundCue =
    options?.includeVoiceoverAudio && (beat.textSpan || '').trim()
      ? formatVoiceoverAudioCue(beat.textSpan, rawFoley)
      : rawFoley || 'subtle natural environmental ambiance, zero spoken dialogue';

  const motionParts = [
    `Animate from the Start Frame (${clipSec}s clip): ${motionDirective}`,
    conciseAction ? `Single continuous micro-action: ${conciseAction}.` : '',
    styleCadence,
    `Audio: ${soundCue}.`,
  ].filter(Boolean);

  return {
    startFramePrompt,
    motionPrompt: normalizeUnicodeAndDashes(motionParts.join(' ')),
    aspectRatio,
  };
}

