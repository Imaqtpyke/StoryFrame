import {
  Beat,
  GeminiModelQuality,
  GenerationMode,
  Scene,
  StoryBible,
  StoryFormat,
  StoryGenerationResult,
  VisualStyleFamily,
} from '../types';
import { validateAndSanitizeBeat } from './pipeline/activeHelpers';
import {
  executeGeminiSchemaCall,
  formatGemini429Error,
  resolveGeminiModelId,
  sanitizeGeminiErrorMessage,
} from './geminiApi';
import { findImageContinuityIssues, stripPromptBuzzwords } from './imageStoryboardPipeline';
import { findActiveAgeStageForCast } from './storyReferences';
import { findVideoContinuityIssues } from './videoStoryboardPipeline';
import {
  classifyVisualStyleFamily,
  collapseConsecutiveDuplicateWords,
  getStyleNativeRenderCue,
  isCartoonOrAnimatedStyle,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
  stripLeakedYearStampOverlay,
  stripLightingFromArtStyle,
} from './textSanitizers';

export interface SingleBeatRewriteParams {
  result: StoryGenerationResult;
  scene: Scene;
  beat: Beat;
  prevBeat: Beat | null;
  nextBeat: Beat | null;
  format: StoryFormat;
  instruction: string;
  apiKey: string;
  modelQuality?: GeminiModelQuality;
  userSignal?: AbortSignal;
}

export interface SingleBeatRewriteResult {
  beat: Beat;
  warnings: string[];
}

const REWRITE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    imagePrompt: {
      type: 'STRING',
      description:
        'Rewritten self-contained visual prompt honoring locked Story Bible continuity, visual style, and neighbor differentiation.',
    },
    startFramePrompt: {
      type: 'STRING',
      description: 'When Video I2V workflow is active: frozen still Start Frame ending with --ar flag.',
    },
    i2vMotionPrompt: {
      type: 'STRING',
      description: 'When Video I2V workflow is active: (~Xs clip) continuous motion + camera move + audio without --ar flag.',
    },
    shotType: {
      type: 'STRING',
      description: 'Updated shot framing label if framing changed, otherwise match existing shotType.',
    },
    cameraAngle: {
      type: 'STRING',
      description: 'Updated camera angle (e.g. eye-level, low-angle, high-angle) if changed.',
    },
    cameraMovement: {
      type: 'STRING',
      description: 'Updated camera movement label (video mode) or Static Crisp Frame (image mode).',
    },
  },
  required: ['imagePrompt'],
};

function buildFallbackBibleFromResult(result: StoryGenerationResult): StoryBible {
  if (result.storyBible) {
    return result.storyBible;
  }
  const cast = Object.entries(result.characterSheet || {}).map(([name, visualLock], idx) => ({
    id: `char_${idx + 1}`,
    name,
    role: 'Cast',
    visualLock,
  }));
  const locations = Object.entries(result.locationSheet || {}).map(([name, visualLock], idx) => ({
    id: `loc_${idx + 1}`,
    name,
    visualLock,
  }));
  const rawArtStyle = result.styleProfile?.artStyle || 'Cinematic visual storytelling';
  const artStyle = stripLightingFromArtStyle(rawArtStyle) || rawArtStyle;
  return {
    cast,
    threat: '',
    locations,
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: artStyle,
    colorPalette: result.styleProfile?.colorPalette || 'Consistent with story mood',
    lighting: result.styleProfile?.lighting || 'Directional natural lighting',
    styleFamily: result.styleProfile?.styleFamily || classifyVisualStyleFamily(artStyle),
    assumptions: [],
  };
}

function findAdjacentBeatsAcrossStory(
  scenes: Scene[] | undefined,
  sceneIndex: number,
  beatIndex: number
): { prev: Beat | null; next: Beat | null } {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return { prev: null, next: null };
  }
  const flat: Array<{ sceneIndex: number; beat: Beat }> = [];
  for (const s of scenes) {
    for (const b of s.beats || []) {
      flat.push({ sceneIndex: s.index, beat: b });
    }
  }
  const pos = flat.findIndex(
    (entry) => entry.sceneIndex === sceneIndex && entry.beat.beatIndex === beatIndex
  );
  if (pos === -1) {
    return { prev: null, next: null };
  }
  return {
    prev: pos > 0 ? flat[pos - 1].beat : null,
    next: pos < flat.length - 1 ? flat[pos + 1].beat : null,
  };
}

function getBeatVisualSnippet(b: Beat, maxChars = 160): string {
  const focus =
    typeof (b as { visualFocus?: unknown }).visualFocus === 'string'
      ? (b as { visualFocus?: string }).visualFocus!.trim()
      : '';
  const source =
    focus ||
    (b.visualJob || '').trim() ||
    (b.startFramePrompt || b.imagePrompt || '').trim();
  const collapsed = source.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 1).trimEnd()}…`;
}

export function buildSingleBeatRewritePrompt(params: {
  result: StoryGenerationResult;
  scene: Scene;
  beat: Beat;
  prevBeat: Beat | null;
  nextBeat: Beat | null;
  format: StoryFormat;
  instruction: string;
}): string {
  const { result, scene, beat, prevBeat, nextBeat, format, instruction } = params;
  const isVideoMode = result.generationMode === 'video';
  const isI2V = isVideoMode;
  const targetClipSec = result.targetVideoDuration || beat.estimatedSeconds || 5;
  const arFlag = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const bible = buildFallbackBibleFromResult(result);
  const rawArtStyle = result.styleProfile?.artStyle || bible.worldStyle || '';
  const cleanArtStyle = stripLightingFromArtStyle(rawArtStyle) || rawArtStyle;
  const styleFamily: VisualStyleFamily =
    bible.styleFamily ||
    result.styleProfile?.styleFamily ||
    classifyVisualStyleFamily(cleanArtStyle);
  const renderCue = getStyleNativeRenderCue(
    styleFamily,
    cleanArtStyle
  );

  const isWideShot = /\bwide\b|\bestablishing\b/i.test(beat.shotType || '');
  const castLines =
    bible.cast.length > 0
      ? bible.cast
          .map((c) => {
            const activeStage = findActiveAgeStageForCast(c, scene.index);
            const activeShort = activeStage ? activeStage.shortLock || activeStage.visualLock : c.shortLock;
            const activeFull = activeStage ? activeStage.visualLock : c.visualLock;
            const stageTag = activeStage ? ` [ACTIVE LIFE STAGE: ${activeStage.stage}]` : '';
            const preferredLock = isWideShot && activeShort ? `Wide: ${activeShort}` : `Close: ${activeFull}`;
            const firstSceneTag = c.firstSceneIndex ? ` [firstScene: ${c.firstSceneIndex}]` : '';
            return `- ${c.name} (${c.role})${firstSceneTag}${stageTag}: ${preferredLock}`;
          })
          .join('\n')
      : Object.entries(result.characterSheet || {})
          .map(([name, desc]) => `- ${name}: ${desc}`)
          .join('\n') || 'None locked.';

  const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
  const propNameById = new Map((bible.props || []).map((p) => [p.id, p.name]));
  const locNameById = new Map(bible.locations.map((l) => [l.id, l.name]));

  const activeStateLines = (bible.stateTimeline || [])
    .filter(
      (st) =>
        st.fromSceneIndex <= scene.index &&
        (!st.untilSceneIndex || scene.index <= st.untilSceneIndex)
    )
    .map((st) => `- ${castNameById.get(st.castId) || st.castId}: ${st.condition}`)
    .join('\n');

  const activePropStateLines = (bible.propStates || [])
    .filter(
      (ps) =>
        ps.fromSceneIndex <= scene.index &&
        (!ps.untilSceneIndex || scene.index <= ps.untilSceneIndex)
    )
    .map((ps) => `- ${propNameById.get(ps.propId) || ps.propId}: ${ps.state}`)
    .join('\n');

  const activeLocStateLines = (bible.locationStates || [])
    .filter(
      (ls) =>
        ls.fromSceneIndex <= scene.index &&
        (!ls.untilSceneIndex || scene.index <= ls.untilSceneIndex)
    )
    .map((ls) => `- ${locNameById.get(ls.locationId) || ls.locationId}: ${ls.state}`)
    .join('\n');

  const activeWithheldLines = [
    ...(bible.withheld || []),
    ...(bible.withheldSecrets || [])
      .filter((ws) => scene.index < ws.revealSceneIndex)
      .map((ws) => `${ws.secret} (do not show before Scene ${ws.revealSceneIndex})`),
  ].filter(Boolean);

  const locationLines =
    bible.locations.length > 0
      ? bible.locations
          .map((l) => {
            const locType = l.locationType ? ` [${l.locationType.toUpperCase()}]` : '';
            const keyLight = l.moodTag ? ` | Key-Light: ${l.moodTag}` : '';
            const fixedNote =
              Array.isArray(l.fixedElements) && l.fixedElements.length > 0
                ? ` | Fixed landmarks: ${l.fixedElements.join('; ')}`
                : '';
            const lock = isWideShot ? l.exteriorLock || l.interiorLock || l.visualLock : l.visualLock;
            return `- ${l.name}${locType}${keyLight}: ${lock}${fixedNote}`;
          })
          .join('\n')
      : Object.entries(result.locationSheet || {})
          .map(([name, desc]) => `- ${name}: ${desc}`)
          .join('\n') || 'None locked.';

  const propLines = (bible.props || [])
    .map((p) => `- ${p.name}${p.firstSceneIndex ? ` [firstScene: ${p.firstSceneIndex}]` : ''}: ${p.shortLock}`)
    .join('\n');

  const scenePlanEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === scene.index);
  const plannedSettingSummary = scenePlanEntry
    ? [
        locNameById.get(scenePlanEntry.locationId) || scenePlanEntry.locationId,
        scenePlanEntry.timeOfDay ? `time=${scenePlanEntry.timeOfDay}` : '',
        scenePlanEntry.lightingMood ? `lighting=${scenePlanEntry.lightingMood}` : '',
      ]
        .filter(Boolean)
        .join(' | ')
    : '';

  const currentLoc = beat.locationId
    ? bible.locations.find((l) => l.id === beat.locationId)
    : undefined;
  const lightingContext = [
    scene.timeOfDay || scenePlanEntry?.timeOfDay ? `Time of Day: ${scene.timeOfDay || scenePlanEntry?.timeOfDay}` : '',
    scene.lightingState || scenePlanEntry?.lightingMood ? `Scene Lighting: ${scene.lightingState || scenePlanEntry?.lightingMood}` : '',
    currentLoc?.moodTag ? `Locked Key-Light: ${currentLoc.moodTag}` : '',
    result.styleProfile?.lighting ? `Base Lighting: ${result.styleProfile.lighting}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const storyNeighbors = findAdjacentBeatsAcrossStory(result.scenes, scene.index, beat.beatIndex);
  const resolvedPrevBeat = prevBeat ?? storyNeighbors.prev;
  const resolvedNextBeat = nextBeat ?? storyNeighbors.next;

  const prevNeighbor = resolvedPrevBeat
    ? `Previous Beat (Beat ${resolvedPrevBeat.beatIndex}): shotType="${resolvedPrevBeat.shotType || 'Shot'}", cameraAngle="${resolvedPrevBeat.cameraAngle || 'eye-level'}", action="${getBeatVisualSnippet(resolvedPrevBeat)}"`
    : 'Previous Beat: None (opening beat of story).';

  const nextNeighbor = resolvedNextBeat
    ? `Next Beat (Beat ${resolvedNextBeat.beatIndex}): shotType="${resolvedNextBeat.shotType || 'Shot'}", cameraAngle="${resolvedNextBeat.cameraAngle || 'eye-level'}", action="${getBeatVisualSnippet(resolvedNextBeat)}"`
    : 'Next Beat: None (final beat of story).';

  const modeRules = isI2V
    ? `- GOOGLE FLOW I2V RULES (~${targetClipSec}s clip): Return BOTH startFramePrompt (concise frozen still opening keyframe: exact Continuity Sheet name + brief 4-8 word visual cue + short clean "${cleanArtStyle}" tag + ${arFlag}, caught mid-action with silhouette-clear pose and facial micro-cues, zero camera motion or audio words) AND i2vMotionPrompt (starting with "(~${targetClipSec}s clip) ", pure camera move, subject action, pacing, and ambient sound — ZERO --ar flags, ZERO re-described static outfits or rooms; keep subjects' mouths CLOSED during off-screen narration unless on-screen speech is explicitly depicted, ONE grounded physical gesture + restrained micro-life, and ONE dominant AI-safe camera move matching the beat's emotion, ${result.videoVoiceoverAudio ? 'ending with spoken voiceover + concrete ambient SFX' : 'ending with "Audio: [concrete ambient SFX], no dialogue."'}). Also set imagePrompt equal to i2vMotionPrompt.`
    : `- TEXT-TO-IMAGE RULES: Keep this a concise frozen still-frame moment caught mid-action: exact Continuity Sheet name + brief 4-8 word visual cue for key subjects (do NOT paste full character/location paragraphs), grounded physical weight/contact, observable facial-muscle micro-cues + anchored eye gaze (never flat emotion labels like "looks scared" or "sad expression"), short clean "${cleanArtStyle}" tag, and ${arFlag}, with ZERO camera motion verbs (no dolly, pan, zoom, push-in) and ZERO audio/sound cues.`;

  const isCartoonStyle = isCartoonOrAnimatedStyle(cleanArtStyle);
  const yearStampRule =
    !isVideoMode && beat.yearStamp && result.yearStamp !== false
      ? `\n7. YEAR STAMP REQUIRED: Keep the title card reading exact "${beat.yearStamp}" matching the art style lettering.`
      : '';
  const cartoonVocabRule = isCartoonStyle
    ? `\n8. CARTOON VOCABULARY ONLY: Use cartoon wording (squash and stretch, big expressive eyes, exaggerated poses, motion lines, bouncy stance). NEVER use realistic or mental-state terms (predatory focus, avian arrogance, intricate feather details, signifies, triumphantly, highlights).`
    : '';
  const archetype = result.resolvedArchetype || bible.archetype;
  const isDynamicVisualMode =
    archetype === 'what_if_speculative' ||
    archetype === 'science_anatomy_explainer' ||
    archetype === 'listicle_fact_shorts';
  const adapterRule = isDynamicVisualMode
    ? `\n${cartoonVocabRule ? '9' : '8'}. DYNAMIC VISUAL ADAPTER (ZACK D. / FACELESS STYLE): You may switch to another locked location from Location Locks (or a clean macro/cross-section cutaway when showing physical/biological mechanisms) so the edit creates a punchy visual shift rather than a repetitive standing shot. Translate invisible concepts (silence, sound, panic, communication, emotion) into concrete physical visuals.`
    : '';

  return `You are a film director revising ONE single storyboard beat prompt while strictly preserving Story Bible continuity.

USER REWRITE REQUEST:
"""${instruction.trim()}"""

TARGET BEAT TO REWRITE (Scene ${scene.index}, Beat ${beat.beatIndex}):
- Spoken Line (DO NOT QUOTE THIS IN VISUAL DESCRIPTION): "${beat.textSpan || ''}"
${beat.visualJob ? `- Beat Context Note: ${beat.visualJob}` : ''}${beat.visualPattern ? `\n- Adaptive Visual Pattern: ${beat.visualPattern}` : ''}
- Current Shot Type: ${beat.shotType || 'Shot'}
- Current Camera Angle: ${beat.cameraAngle || 'eye-level'}
- Current Camera Movement: ${beat.cameraMovement || (isVideoMode ? 'Smooth Push-In' : 'Static Crisp Frame')}
- Current Prompt: "${beat.imagePrompt}"
${beat.startFramePrompt ? `- Current Start Frame: "${beat.startFramePrompt}"` : ''}

Adjacent Beat Context:
- ${prevNeighbor}
- ${nextNeighbor}

LOCKED STORY BIBLE & VISUAL CONTINUITY:
${bible.storyGist ? `- Story Gist: ${bible.storyGist}` : ''}${archetype ? `\n- Story Adapter Profile: ${archetype}` : ''}${bible.events && bible.events.length > 0 ? `\n- Key Plot Events: ${bible.events.map((e, i) => `${i + 1}. ${e}`).join(' ')}` : ''}${plannedSettingSummary ? `\n- Planned Setting for Scene ${scene.index}: ${plannedSettingSummary}` : ''}
- Aspect Ratio & Orientation: ${format === 'short' ? 'Vertical 9:16 portrait composition' : 'Cinematic 16:9 widescreen composition'}
- Visual Style (${styleFamily}): ${cleanArtStyle}
- Color Palette: ${result.styleProfile?.colorPalette || bible.colorPalette || 'Consistent with style profile'}
- Lighting State: ${lightingContext || 'Natural directional lighting'}
- Style-Native Craft: ${renderCue}
- Cast Visual Locks (${isWideShot ? 'use concise Wide lock' : 'use fuller Close lock'}):
${castLines}
${activeStateLines ? `- Active Post-Event State Changes (keep visible at Scene ${scene.index}):\n${activeStateLines}` : ''}
${activePropStateLines ? `- Active Prop States (Scene ${scene.index}):\n${activePropStateLines}` : ''}
${activeLocStateLines ? `- Active Location States (Scene ${scene.index}):\n${activeLocStateLines}` : ''}
- Location Locks:
${locationLines}
${propLines ? `- Prop Locks:\n${propLines}` : ''}
${activeWithheldLines.length > 0 ? `- Withheld Secrets (NEVER reveal prematurely): ${activeWithheldLines.join('; ')}` : ''}
${bible.forbidden.length > 0 ? `- Forbidden Elements: ${bible.forbidden.join('; ')}` : ''}

STRICT REVISION RULES:
1. Apply the user's rewrite instruction faithfully while keeping the beat aligned to "${beat.textSpan || 'this moment'}".
2. Write clear, complete natural sentences starting directly with framing and angle, followed by subject, pose/expression, setting, lighting, and world style. Keep empty AI quality buzzwords OUT (no 8K, 4K, masterpiece, ultra-detailed, hyperrealistic, trending on artstation).
3. ZERO captions/text overlays (except the requested Year Stamp title card if active), ZERO Kelvin/percentage math, ZERO square-bracketed templates like [SFX], ZERO em dashes, and ZERO snake_case IDs. Always use the EXACT Continuity Sheet name verbatim for every active Cast member, Location (on Wide/Medium shots), and recurring Prop so reference plates auto-attach reliably.
4. Honor ${styleFamily} craft natively: never inject photoreal lens jargon (no 85mm, bokeh, film grain) onto stickman/2D/minimalist/low-poly styles unless photoreal. Never add gloves, watches, or accessories not in the cast locks.
5. Maintain chronological progression and avoid repeating the exact staging/framing of the immediately preceding or following beat while keeping consistent 180-degree screen direction (travel direction and left/right character facing) and the locked Key-Light direction.
6. If the rewrite shifts framing or angle, update shotType and cameraAngle so metadata matches the prompt.${yearStampRule}${cartoonVocabRule}${adapterRule}
${modeRules}`;
}

export function normalizeRewrittenBeat(params: {
  rawPrompt: string;
  rawStartFramePrompt?: string;
  rawI2vMotionPrompt?: string;
  rawShotType?: string;
  rawCameraAngle?: string;
  rawCameraMovement?: string;
  originalBeat: Beat;
  result: StoryGenerationResult;
  format: StoryFormat;
}): Beat {
  const {
    rawPrompt,
    rawStartFramePrompt,
    rawI2vMotionPrompt,
    rawShotType,
    rawCameraAngle,
    rawCameraMovement,
    originalBeat,
    result,
    format,
  } = params;
  const generationMode: GenerationMode = result.generationMode || 'image';
  const isVideoMode = generationMode === 'video';
  const isI2V = isVideoMode;
  const bible = buildFallbackBibleFromResult(result);

  const allowYearStamp = Boolean(originalBeat.yearStamp && result.yearStamp !== false);

  if (!isVideoMode) {
    const arFlag = format === 'long' ? '--ar 16:9' : '--ar 9:16';
    const styleFamily = bible.styleFamily || result.styleProfile?.styleFamily;
    let cleanPrompt = sanitizeMotionForStillFrame(normalizeUnicodeAndDashes(rawPrompt));
    cleanPrompt = cleanPrompt.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
    cleanPrompt = stripLeakedYearStampOverlay(cleanPrompt, allowYearStamp);
    cleanPrompt = collapseConsecutiveDuplicateWords(cleanPrompt);
    cleanPrompt = stripPromptBuzzwords(cleanPrompt, styleFamily)
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
    cleanPrompt = cleanPrompt
      ? `${cleanPrompt.replace(/[.,;:\s]+$/, '')}. ${arFlag}`
      : originalBeat.imagePrompt;

    return {
      ...originalBeat,
      imagePrompt: cleanPrompt,
      shotType: rawShotType?.trim() || originalBeat.shotType || 'Medium Shot',
      cameraAngle: rawCameraAngle?.trim() || originalBeat.cameraAngle || 'eye-level',
      cameraMovement: 'Static Crisp Frame',
      ...(allowYearStamp ? { yearStamp: originalBeat.yearStamp } : {}),
      userRewritten: true,
    };
  }

  const sanitized = validateAndSanitizeBeat(
    {
      imagePrompt: rawPrompt,
      startFramePrompt: rawStartFramePrompt,
      i2vMotionPrompt: rawI2vMotionPrompt,
      shotType: rawShotType?.trim() || originalBeat.shotType || 'Medium Shot',
      cameraAngle: rawCameraAngle?.trim() || originalBeat.cameraAngle || 'eye-level',
      cameraMovement: rawCameraMovement?.trim() || originalBeat.cameraMovement || 'Smooth Push-In',
      soundCue: originalBeat.soundCue,
    },
    {
      beatIndex: originalBeat.beatIndex,
      textSpan: originalBeat.textSpan,
      estimatedSeconds: originalBeat.estimatedSeconds || 3,
    },
    bible,
    {
      format,
      generationMode,
      isI2V,
      targetVideoDuration: result.targetVideoDuration,
    }
  );

  return {
    ...originalBeat,
    ...sanitized,
    imagePrompt: collapseConsecutiveDuplicateWords(
      stripLeakedYearStampOverlay(normalizeUnicodeAndDashes(sanitized.imagePrompt), allowYearStamp)
    ),
    ...(sanitized.startFramePrompt
      ? {
          startFramePrompt: collapseConsecutiveDuplicateWords(
            stripLeakedYearStampOverlay(
              sanitizeMotionForStillFrame(sanitized.startFramePrompt),
              allowYearStamp
            )
          ),
        }
      : {}),
    ...(sanitized.i2vMotionPrompt
      ? { i2vMotionPrompt: collapseConsecutiveDuplicateWords(sanitized.i2vMotionPrompt) }
      : {}),
    cameraMovement: sanitized.cameraMovement,
    ...(allowYearStamp ? { yearStamp: originalBeat.yearStamp } : {}),
    userRewritten: true,
  };
}

function formatRewriteError(error: unknown, apiKey: string, modelId?: string): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  if (raw.includes('429') || /quota|rate limit/i.test(raw)) {
    return formatGemini429Error(raw, modelId);
  }
  if (/401|403|api key|permission/i.test(raw)) {
    return 'Your Gemini API key was rejected or lacks permission. Check Model & API Settings and try again.';
  }
  const friendly = sanitizeGeminiErrorMessage(raw, apiKey, modelId);
  return friendly || 'Unable to rewrite this beat right now. Your instruction is preserved so you can try again.';
}

export async function rewriteSingleBeatPrompt(
  params: SingleBeatRewriteParams
): Promise<SingleBeatRewriteResult> {
  const {
    result,
    scene,
    beat,
    prevBeat,
    nextBeat,
    format,
    instruction,
    apiKey,
    modelQuality = 'standard',
    userSignal,
  } = params;

  const trimmedInstruction = (instruction || '').trim();
  if (!trimmedInstruction) {
    throw new Error('Enter a rewrite instruction first.');
  }
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Add a Gemini API key in Model & API Settings before rewriting a beat.');
  }

  const storyNeighbors = findAdjacentBeatsAcrossStory(result.scenes, scene.index, beat.beatIndex);
  const prompt = buildSingleBeatRewritePrompt({
    result,
    scene,
    beat,
    prevBeat: prevBeat ?? storyNeighbors.prev,
    nextBeat: nextBeat ?? storyNeighbors.next,
    format,
    instruction: trimmedInstruction,
  });

  let parsed: {
    imagePrompt?: string;
    startFramePrompt?: string;
    i2vMotionPrompt?: string;
    shotType?: string;
    cameraAngle?: string;
    cameraMovement?: string;
  } | null = null;

  try {
    parsed = await executeGeminiSchemaCall<{
      imagePrompt?: string;
      startFramePrompt?: string;
      i2vMotionPrompt?: string;
      shotType?: string;
      cameraAngle?: string;
      cameraMovement?: string;
    }>({
      apiKey,
      prompt,
      modelQuality,
      responseSchema: REWRITE_RESPONSE_SCHEMA,
      thinkingLevel: 'minimal',
      maxTokens: 4096,
      maxStreamChars: 12000,
      errorContext: `Scene ${scene.index} Beat ${beat.beatIndex} rewrite`,
      userSignal,
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      formatRewriteError(
        err,
        apiKey,
        resolveGeminiModelId(modelQuality)
      )
    );
  }

  const rawPrompt = typeof parsed?.imagePrompt === 'string' ? parsed.imagePrompt.trim() : '';
  const rawStart = typeof parsed?.startFramePrompt === 'string' ? parsed.startFramePrompt.trim() : undefined;
  const rawMotion = typeof parsed?.i2vMotionPrompt === 'string' ? parsed.i2vMotionPrompt.trim() : undefined;

  if (!rawPrompt && !rawStart && !rawMotion) {
    throw new Error('Gemini returned an empty prompt. Try adjusting your instruction and retry.');
  }

  const finalBeat = normalizeRewrittenBeat({
    rawPrompt: rawPrompt || rawMotion || rawStart || '',
    rawStartFramePrompt: rawStart,
    rawI2vMotionPrompt: rawMotion,
    rawShotType: typeof parsed?.shotType === 'string' ? parsed.shotType : undefined,
    rawCameraAngle: typeof parsed?.cameraAngle === 'string' ? parsed.cameraAngle : undefined,
    rawCameraMovement: typeof parsed?.cameraMovement === 'string' ? parsed.cameraMovement : undefined,
    originalBeat: beat,
    result,
    format,
  });

  const { flaggedIssue, warnings } = validateRewrittenBeatContinuity(finalBeat, scene, result);
  const validatedBeat: Beat = {
    ...finalBeat,
    flaggedIssue,
  };

  return {
    beat: validatedBeat,
    warnings,
  };
}

export function validateRewrittenBeatContinuity(
  rewrittenBeat: Beat,
  scene: Scene,
  result: StoryGenerationResult
): { flaggedIssue: string | undefined; warnings: string[] } {
  const bible = result.storyBible;
  if (!bible) {
    return { flaggedIssue: undefined, warnings: [] };
  }
  const candidateScene: Scene = {
    ...scene,
    beats: (scene.beats || []).map((b) =>
      b.beatIndex === rewrittenBeat.beatIndex ? rewrittenBeat : b
    ),
  };
  const isVideo = result.generationMode === 'video';
  const matchedMessages = isVideo
    ? findVideoContinuityIssues([candidateScene], bible)
        .filter((iss) => iss.sceneIndex === scene.index && iss.beatIndex === rewrittenBeat.beatIndex)
        .map((iss) => iss.message)
    : findImageContinuityIssues([candidateScene], bible)
        .filter((iss) => iss.sceneIndex === scene.index && iss.beatIndex === rewrittenBeat.beatIndex)
        .map((iss) => iss.message);

  return {
    flaggedIssue: matchedMessages.length > 0 ? matchedMessages.join('; ') : undefined,
    warnings: matchedMessages,
  };
}
