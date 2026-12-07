import { StyleProfile, VisualStyleFamily } from '../types';
import { classifyVisualStyleFamily, getStyleNativeRenderCue } from './promptCompiler';
import { formatEntityDisplayName, normalizeUnicodeAndDashes } from './beatProgressionEngine';

export interface CharacterIdentity {
  name: string;
  summary: string;
  ageBracket?: string;
  biometricFeatures?: string;
  signatureWardrobe?: string;
  lightingInteraction?: string;
}

export interface CharacterReferencePacket {
  characterName: string;
  identitySummary: string;
  frontPortraitPrompt: string;
  threeQuarterPrompt: string;
  fullBodyActionPrompt: string;
  midjourneyCrefAdvice: string;
  videoModelAnchorTags: string[];
}

export interface LocationMasterPlate {
  locationName: string;
  locationSummary: string;
  emptySetPrompt: string;
  lightingAndAnchorTags: string[];
  workflowAdvice: string;
}

/**
 * Parses character description text into structured attributes
 */
export function parseCharacterIdentity(name: string, description: string): CharacterIdentity {
  const desc = description.trim();

  return {
    name,
    summary: desc,
    ageBracket: desc.match(/\b(\d{1,2}|early|mid|late\s+\d{0,2}s?)\s*(?:years? old|yo|-year-old)?\b/i)?.[0] || 'adult',
    biometricFeatures: desc,
    signatureWardrobe: desc.match(/(?:wearing|in|dressed in|outfit:?)\s*([^,.]+)/i)?.[1]?.trim(),
    lightingInteraction: 'soft directional studio key light preserving crisp surface contours and facial details',
  };
}

function getReferenceFramingAndLighting(
  styleFamily: VisualStyleFamily,
  styleProfile?: StyleProfile
): { lightingCue: string; craftCue: string; neutralBackdrop: string } {
  const artStyle = styleProfile?.artStyle || 'Cinematic photorealism';
  const lightingBase = (styleProfile?.lighting || 'even soft directional studio illumination').replace(/\b\d{4}K\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  const craftCue = getStyleNativeRenderCue(styleFamily, false, undefined, artStyle);

  switch (styleFamily) {
    case 'stop_motion':
      return {
        lightingCue: `${lightingBase}, soft tabletop miniature studio fill`,
        craftCue,
        neutralBackdrop: 'clean matte neutral studio backdrop with soft seamless horizon',
      };
    case 'stylized_3d':
      return {
        lightingCue: `${lightingBase}, balanced clean 3D studio rim and fill light`,
        craftCue,
        neutralBackdrop: 'clean uniform studio gradient backdrop with zero environmental clutter',
      };
    case 'illustration_2d':
      return {
        lightingCue: `${lightingBase}, even flat-lit sheet illumination`,
        craftCue,
        neutralBackdrop: 'clean plain paper or neutral studio sheet background',
      };
    case 'minimalist_flat':
      return {
        lightingCue: 'even flat graphic illumination with clean tonal contrast',
        craftCue,
        neutralBackdrop: 'clean solid neutral background with zero background props',
      };
    case 'photoreal':
    default:
      return {
        lightingCue: `${lightingBase}, balanced studio softbox key and subtle fill`,
        craftCue,
        neutralBackdrop: 'clean neutral seamless studio backdrop',
      };
  }
}

/**
 * Generates an immutable multi-angle character reference packet ("Ingredient Sheet")
 * tailored natively to the active visual style family for Google Flow, Gemini/Nano Banana,
 * Kling Elements, Runway References, and Midjourney.
 */
export function generateCharacterReferencePacket(
  characterName: string,
  rawDescription: string,
  styleProfile?: StyleProfile,
  format: 'short' | 'long' = 'short'
): CharacterReferencePacket {
  const aspectRatio = format === 'long' ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const artStyle = (styleProfile?.artStyle || 'Cinematic photorealism').trim();
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const { lightingCue, craftCue, neutralBackdrop } = getReferenceFramingAndLighting(styleFamily, styleProfile);
  const displayCharacterName = formatEntityDisplayName(characterName) || characterName;
  const cleanDesc = normalizeUnicodeAndDashes(rawDescription.replace(/\s+/g, ' ').trim());

  const frontPortraitPrompt = normalizeUnicodeAndDashes(
    `Generate a single still character reference portrait of: ${displayCharacterName} (${cleanDesc}). Front-facing headshot centered against a ${neutralBackdrop}. Neutral resting expression, looking straight forward, unobstructed facial geometry, hair texture, eyes, and collar details clearly visible. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const threeQuarterPrompt = normalizeUnicodeAndDashes(
    `Generate a single still character reference sheet of: ${displayCharacterName} (${cleanDesc}). Three-quarter angle medium close-up against a ${neutralBackdrop}. Relaxed standing posture turning 35 degrees to show nose bridge, jawline, hair volume, and shoulder wardrobe details cleanly. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const fullBodyActionPrompt = normalizeUnicodeAndDashes(
    `Generate a single still full-body character reference of: ${displayCharacterName} (${cleanDesc}). Full-body standing view from head to toe against a ${neutralBackdrop}. Clear silhouette showing outfit layers, belt/accessories, hands, and footwear proportions cleanly. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const midjourneyCrefAdvice =
    `Generate Angle 1 (Front Portrait) first until facial geometry and outfit match your vision. Save that image (and optionally Angle 2 or 3) as your Google Flow Character Ingredient or Nano Banana reference image, or use '--cref <IMAGE_URL> --cw 80' in Midjourney so every story shot preserves identical likeness.`;

  const words = cleanDesc.split(/[,.\s]+/).filter((w) => w.length > 3);
  const videoModelAnchorTags = Array.from(new Set(words)).slice(0, 8);

  return {
    characterName: displayCharacterName,
    identitySummary: cleanDesc,
    frontPortraitPrompt,
    threeQuarterPrompt,
    fullBodyActionPrompt,
    midjourneyCrefAdvice,
    videoModelAnchorTags,
  };
}

/**
 * Generates an empty master environment plate ("Location Ingredient") with zero characters,
 * locking key terrain, landmarks, props, and atmospheric lighting before generating story beats.
 */
export function generateLocationMasterPlate(
  locationName: string,
  rawDescription: string,
  styleProfile?: StyleProfile,
  format: 'short' | 'long' = 'short'
): LocationMasterPlate {
  const aspectRatio = format === 'long' ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const artStyle = (styleProfile?.artStyle || 'Cinematic photorealism').trim();
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const lightingBase = (styleProfile?.lighting || 'consistent natural directional lighting')
    .replace(/\b\d{4}K\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const craftCue = getStyleNativeRenderCue(styleFamily, false, undefined, artStyle);
  const cleanDesc = normalizeUnicodeAndDashes(rawDescription.replace(/\s+/g, ' ').trim());
  const displayLocationName = formatEntityDisplayName(locationName) || locationName.replace(/_/g, ' ');
  const orientationText =
    format === 'long' ? 'Cinematic 16:9 widescreen composition' : 'Vertical 9:16 portrait composition';

  const emptySetPrompt = normalizeUnicodeAndDashes(
    `Generate a single still empty environment master plate of: ${orientationText}. Wide establishing shot of ${displayLocationName} (${cleanDesc}). No characters, no people, no figures, empty set anchor preserving exact spatial layout, background horizon landmarks, foreground textures, and architectural geometry. Atmospheric Lighting: ${lightingBase}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const lightingAndAnchorTags = Array.from(
    new Set(cleanDesc.split(/[,.\s]+/).filter((w) => w.length > 3))
  ).slice(0, 8);

  const workflowAdvice =
    `Generate this empty Environment Master Plate once and upload it alongside your Character Ingredients in Google Flow or Nano Banana when building beat Start Frames. Because characters are absent here, the background landmarks and lighting stay locked across all camera cuts.`;

  return {
    locationName: displayLocationName,
    locationSummary: cleanDesc,
    emptySetPrompt,
    lightingAndAnchorTags,
    workflowAdvice,
  };
}
