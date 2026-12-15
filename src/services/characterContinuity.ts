import {
  StoryBibleCastMember,
  StoryBibleCharacterStateChange,
  StoryBibleLocation,
  StyleProfile,
  VisualStyleFamily,
} from '../types';
import {
  classifyVisualStyleFamily,
  formatEntityDisplayName,
  getStyleNativeRenderCue,
  normalizeUnicodeAndDashes,
} from './textSanitizers';

export interface CharacterStatePlate {
  condition: string;
  markers: string[];
  prompt: string;
}

export interface CharacterReferencePacket {
  characterName: string;
  identitySummary: string;
  frontPortraitPrompt: string;
  threeQuarterPrompt: string;
  fullBodyActionPrompt: string;
  midjourneyCrefAdvice: string;
  videoModelAnchorTags: string[];
  signatureFeatures?: string[];
  stateVariants?: CharacterStatePlate[];
}

export interface LocationLightingPlate {
  lighting: string;
  prompt: string;
}

export interface LocationMasterPlate {
  locationName: string;
  locationSummary: string;
  emptySetPrompt: string;
  lightingAndAnchorTags: string[];
  workflowAdvice: string;
  fixedElements?: string[];
  detailSurfacePrompt?: string;
  lightingVariants?: LocationLightingPlate[];
}

export interface PropPlateInput {
  name: string;
  description: string;
  detailLock?: string;
  requiredFeatures?: string[];
  stateVariants?: Array<{ state: string; lock: string }>;
}

export interface PropReferencePlate {
  propName: string;
  propSummary: string;
  isolatedPlatePrompt: string;
  detailPlatePrompt?: string;
  anchorTags: string[];
  stateVariants?: Array<{ state: string; prompt: string }>;
  workflowAdvice: string;
}

function getReferenceFramingAndLighting(
  styleFamily: VisualStyleFamily,
  styleProfile?: StyleProfile
): { lightingCue: string; craftCue: string; neutralBackdrop: string } {
  const artStyle = styleProfile?.artStyle || 'Cinematic photorealism';
  const lightingBase = (styleProfile?.lighting || 'even soft directional studio illumination')
    .replace(/\b\d{4}K\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const craftCue = getStyleNativeRenderCue(styleFamily, artStyle);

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

export function generateCharacterReferencePacket(
  characterName: string,
  rawDescription: string,
  styleProfile?: StyleProfile,
  format: 'short' | 'long' = 'short',
  castMember?: StoryBibleCastMember,
  stateTimeline?: StoryBibleCharacterStateChange[]
): CharacterReferencePacket {
  const aspectRatio = format === 'long' ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const artStyle = (styleProfile?.artStyle || 'Cinematic photorealism').trim();
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const { lightingCue, craftCue, neutralBackdrop } = getReferenceFramingAndLighting(styleFamily, styleProfile);
  const displayCharacterName = formatEntityDisplayName(castMember?.name || characterName) || characterName;
  const baseDescSource = rawDescription || castMember?.visualLock || castMember?.shortLock || '';
  const cleanDesc = normalizeUnicodeAndDashes(baseDescSource.replace(/\s+/g, ' ').trim());

  const faceFocusNote = castMember?.faceLock
    ? ` Key facial traits: ${normalizeUnicodeAndDashes(castMember.faceLock)}.`
    : '';
  const signatureList = Array.isArray(castMember?.signature)
    ? castMember.signature.map((s) => normalizeUnicodeAndDashes(String(s || '').trim())).filter(Boolean)
    : [];
  const signatureNote =
    signatureList.length > 0 ? ` Signature details: ${signatureList.join(', ')}.` : '';
  const handsBootsNote = [castMember?.handsLock, castMember?.bootsLock]
    .filter(Boolean)
    .map((v) => normalizeUnicodeAndDashes(String(v).trim()))
    .join('; ');
  const fullBodyExtra = handsBootsNote ? ` Hands and footwear details: ${handsBootsNote}.` : '';

  const frontPortraitPrompt = normalizeUnicodeAndDashes(
    `Generate a single still character reference portrait of ${displayCharacterName} (${cleanDesc}). Front-facing headshot centered against a ${neutralBackdrop}. Neutral resting expression, looking straight forward, clear facial details and collar details visible.${faceFocusNote}${signatureNote} ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const threeQuarterPrompt = normalizeUnicodeAndDashes(
    `Generate a single still character reference portrait of ${displayCharacterName} (${cleanDesc}). Three-quarter angle medium close-up against a ${neutralBackdrop}. Relaxed standing posture turned 35 degrees to show profile silhouette, head shape, and upper outfit details cleanly.${signatureNote} ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const fullBodyActionPrompt = normalizeUnicodeAndDashes(
    `Generate a single still full-body character reference of ${displayCharacterName} (${cleanDesc}). Full-body standing view from head to toe against a ${neutralBackdrop}. Clear silhouette showing outfit layers, accessories, hands, and proportions cleanly.${signatureNote}${fullBodyExtra} ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const midjourneyCrefAdvice =
    `Generate Angle 1 (Front Portrait) first until proportions and style match your vision. Upload that image as your Google Flow Character Ingredient so every story shot preserves identical likeness.`;

  const words = cleanDesc.split(/[,.\s]+/).filter((w) => w.length > 3);
  const videoModelAnchorTags = Array.from(new Set([...signatureList, ...words])).slice(0, 8);

  const matchingStates =
    castMember && Array.isArray(stateTimeline)
      ? stateTimeline.filter((st) => st.castId === castMember.id && Array.isArray(st.visibleMarkers) && st.visibleMarkers.length > 0)
      : [];

  const seenConditions = new Set<string>();
  const stateVariants: CharacterStatePlate[] = [];
  for (const st of matchingStates) {
    const condKey = (st.condition || '').trim().toLowerCase();
    if (!condKey || seenConditions.has(condKey)) continue;
    seenConditions.add(condKey);
    const markers = st.visibleMarkers.map((m) => normalizeUnicodeAndDashes(String(m).trim())).filter(Boolean);
    if (markers.length === 0) continue;
    stateVariants.push({
      condition: normalizeUnicodeAndDashes(st.condition),
      markers,
      prompt: normalizeUnicodeAndDashes(
        `Generate a single still mid-story character state reference of ${displayCharacterName} (${cleanDesc}). Medium three-quarter view against a ${neutralBackdrop}, preserving identical identity while visibly showing: ${markers.join(', ')}. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
      ),
    });
  }

  return {
    characterName: displayCharacterName,
    identitySummary: cleanDesc,
    frontPortraitPrompt,
    threeQuarterPrompt,
    fullBodyActionPrompt,
    midjourneyCrefAdvice,
    videoModelAnchorTags,
    ...(signatureList.length > 0 ? { signatureFeatures: signatureList } : {}),
    ...(stateVariants.length > 0 ? { stateVariants } : {}),
  };
}

export function generateLocationMasterPlate(
  locationName: string,
  rawDescription: string,
  styleProfile?: StyleProfile,
  format: 'short' | 'long' = 'short',
  locationData?: StoryBibleLocation
): LocationMasterPlate {
  const aspectRatio = format === 'long' ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const artStyle = (styleProfile?.artStyle || 'Cinematic photorealism').trim();
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const lightingBase = (styleProfile?.lighting || 'consistent natural directional lighting')
    .replace(/\b\d{4}K\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const craftCue = getStyleNativeRenderCue(styleFamily, artStyle);
  const baseLocSource = rawDescription || locationData?.visualLock || locationData?.exteriorLock || '';
  const cleanDesc = normalizeUnicodeAndDashes(baseLocSource.replace(/\s+/g, ' ').trim());
  const displayLocationName =
    formatEntityDisplayName(locationData?.name || locationName) || locationName.replace(/_/g, ' ');
  const orientationText =
    format === 'long' ? 'Cinematic 16:9 widescreen composition' : 'Vertical 9:16 portrait composition';

  const fixedElements = Array.isArray(locationData?.fixedElements)
    ? locationData.fixedElements.map((f) => normalizeUnicodeAndDashes(String(f).trim())).filter(Boolean)
    : [];
  const fixedNote =
    fixedElements.length > 0 ? ` Fixed architectural elements: ${fixedElements.join(', ')}.` : '';

  const emptySetPrompt = normalizeUnicodeAndDashes(
    `Generate a single still empty environment master plate of ${orientationText}. Wide establishing shot of ${displayLocationName} (${cleanDesc}). No characters, no people, empty set anchor preserving spatial layout, background landmarks, and surface details.${fixedNote} Lighting: ${lightingBase}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const detailSurfacePrompt = locationData?.detailLock
    ? normalizeUnicodeAndDashes(
        `Generate a single still surface texture reference plate of ${displayLocationName}. Tight macro detail view showing: ${normalizeUnicodeAndDashes(locationData.detailLock)}. No characters, pure surface material anchor. Lighting: ${lightingBase}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
      )
    : undefined;

  const lightingVariants: LocationLightingPlate[] = [];
  if (Array.isArray(locationData?.lightingVariants)) {
    const seenLight = new Set<string>();
    for (const lv of locationData.lightingVariants) {
      const lightName = normalizeUnicodeAndDashes(String(lv.lighting || '').trim());
      const lockText = normalizeUnicodeAndDashes(String(lv.lock || '').trim());
      if (!lightName || !lockText || seenLight.has(lightName.toLowerCase())) continue;
      seenLight.add(lightName.toLowerCase());
      lightingVariants.push({
        lighting: lightName,
        prompt: normalizeUnicodeAndDashes(
          `Generate a single still empty environment lighting reference of ${orientationText}. Wide shot of ${displayLocationName} under ${lightName} illumination (${lockText}). No characters, empty set preserving identical architecture. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
        ),
      });
    }
  }

  const lightingAndAnchorTags = Array.from(
    new Set([...fixedElements, ...cleanDesc.split(/[,.\s]+/).filter((w) => w.length > 3)])
  ).slice(0, 8);

  const workflowAdvice =
    `Generate this empty Environment Plate once and upload it alongside your Character Ingredients in Google Flow to lock background layout across camera cuts.`;

  return {
    locationName: displayLocationName,
    locationSummary: cleanDesc,
    emptySetPrompt,
    lightingAndAnchorTags,
    workflowAdvice,
    ...(fixedElements.length > 0 ? { fixedElements } : {}),
    ...(detailSurfacePrompt ? { detailSurfacePrompt } : {}),
    ...(lightingVariants.length > 0 ? { lightingVariants } : {}),
  };
}

export function generatePropReferencePlate(
  prop: PropPlateInput,
  styleProfile?: StyleProfile,
  format: 'short' | 'long' = 'short'
): PropReferencePlate {
  const aspectRatio = format === 'long' ? '16:9' : '9:16';
  const arFlag = `--ar ${aspectRatio}`;
  const artStyle = (styleProfile?.artStyle || 'Cinematic photorealism').trim();
  const styleFamily = styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle);
  const { lightingCue, craftCue, neutralBackdrop } = getReferenceFramingAndLighting(styleFamily, styleProfile);
  const propName = formatEntityDisplayName(prop.name) || prop.name;

  const reqFeatures = Array.isArray(prop.requiredFeatures)
    ? prop.requiredFeatures.map((f) => normalizeUnicodeAndDashes(String(f).trim())).filter(Boolean)
    : [];
  const baseDesc = normalizeUnicodeAndDashes(
    (prop.description || reqFeatures.join(', ')).replace(/\s+/g, ' ').trim()
  );
  const featureNote =
    reqFeatures.length > 0 ? ` Required features: ${reqFeatures.join(', ')}.` : '';

  const isolatedPlatePrompt = normalizeUnicodeAndDashes(
    `Generate a single still isolated prop reference plate of ${propName} (${baseDesc}). Centered studio object study against a ${neutralBackdrop}, no hands and no characters, crisp silhouette and authentic material details.${featureNote} ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
  );

  const detailPlatePrompt = prop.detailLock
    ? normalizeUnicodeAndDashes(
        `Generate a single still macro prop detail reference of ${propName}. Tight close-up against a ${neutralBackdrop} highlighting: ${normalizeUnicodeAndDashes(prop.detailLock)}. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
      )
    : undefined;

  const stateVariants: Array<{ state: string; prompt: string }> = [];
  if (Array.isArray(prop.stateVariants)) {
    for (const sv of prop.stateVariants) {
      const stateName = normalizeUnicodeAndDashes(String(sv.state || '').trim());
      const stateLock = normalizeUnicodeAndDashes(String(sv.lock || '').trim());
      if (!stateName || !stateLock) continue;
      stateVariants.push({
        state: stateName,
        prompt: normalizeUnicodeAndDashes(
          `Generate a single still prop state reference of ${propName} in "${stateName}" state (${stateLock}). Centered object study against a ${neutralBackdrop}, no characters. ${lightingCue}. ${craftCue} Visual Style: ${artStyle}. ${arFlag}`
        ),
      });
    }
  }

  const anchorTags = Array.from(
    new Set([...reqFeatures, ...baseDesc.split(/[,.\s]+/).filter((w) => w.length > 3)])
  ).slice(0, 8);

  return {
    propName,
    propSummary: baseDesc,
    isolatedPlatePrompt,
    ...(detailPlatePrompt ? { detailPlatePrompt } : {}),
    anchorTags,
    ...(stateVariants.length > 0 ? { stateVariants } : {}),
    workflowAdvice:
      `Generate this isolated Prop Plate and attach it as an object ingredient in Google Flow so hero props preserve exact shape and materials across close-ups.`,
  };
}
