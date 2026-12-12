/**
 * Grounded StoryFrame Generation Pipeline (Stages 0 to 4)
 * Orchestrates:
 * Stage 0: Narration & Timing Preparation
 * Stage 1: Whole-Story Bible Generation (with Persistent Checkpoint)
 * Stage 2: Picture-Grounded Beat Planning (Short vs Long Pacing)
 * Stage 3: Batched Self-Contained Scene Prompt Writing (Saved Per Batch)
 * Stage 4: Fast Deterministic 7-Rule Checks & Targeted Repairs
 */

import {
  GenerateStoryRequest,
  StoryGenerationResult,
  Scene,
  Beat,
  StyleProfile,
  OnPartialStoryCallback,
  StoryBible,
} from '../types';
import { stage0PrepareNarration } from './stage0Prepare';
import { stage1GenerateStoryBible } from './stage1StoryBible';
import { stage2GenerateBeatPlan, buildPlannedScenesFromCustomScenes, normalizeAndRepairStage2Scenes, PlannedScene } from './stage2BeatPlan';
import {
  stage3WriteScenePromptsBatch,
  WrittenPromptBeat,
  SceneStage3Meta,
} from './stage3PromptWriter';
import { stage4VerifyAndRepairScene } from './stage4VerifyRepair';
import {
  compileThumbnailPrompt,
  compileCtaPrompt,
  compileBeatI2VPair,
  buildStoryDerivedHookFallback,
  classifyVisualStyleFamily,
} from './promptCompiler';
import {
  formatFinalBeatPrompt,
  sanitizeAudioFromLighting,
  injectCompactCharacterLocks,
  synchronizeCharacterSheetWithFirstAppearances,
  buildCompactCharacterAnchor,
  scaleBeatsToTargetDuration,
} from './beatProgressionEngine';
import { composeDenseCharacterLock, composeDenseLocationLock } from './pipelineSchemas';
import { paceGeminiStep } from './unifiedAiService';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  GroundedCheckpointProgress,
  saveGroundedCheckpoint,
  summarizeGroundedCheckpoint,
} from './groundedCheckpoint';

const VIDEO_CAMERA_MOTIONS = [
  'Slow Push-In',
  'Tracking Subject',
  'Smooth Pan',
  'Low Dolly Glide',
];

export function deriveDynamicColorPalette(
  characterStyle?: string,
  worldStyle?: string,
  lighting?: string,
  styleFamily?: string
): string {
  const combined = `${characterStyle || ''} ${worldStyle || ''} ${lighting || ''}`.toLowerCase();
  if (/\b(?:monochrome|black\s+and\s+white|noir|ink\s+wash|sumi-e|charcoal)\b/.test(combined)) {
    return 'Monochrome charcoal black, stark ivory paper whites, and slate halftone grays';
  }
  if (/\b(?:underwater|ocean|submarine|submersible|mariana|trench|arctic|ice|frost|abyss|deep-sea)\b/.test(combined)) {
    if (/\b(?:neon|violet|purple|cyan|magenta|bioluminescent|luminous|illuminated)\b/.test(combined)) {
      return 'Deep abyssal indigo, luminous electric cyan, vibrant neon violet, and cold steel highlights';
    }
    return 'Deep abyssal teal, glacial slate blue, cold seafoam highlights, and warning coral amber';
  }
  if (/\b(?:cyberpunk|neon|synthwave|hologram|arcade)\b/.test(combined)) {
    return 'Electric cyan, neon magenta, sodium street amber, and deep asphalt indigo';
  }
  if (/\b(?:watercolor|aquarelle|gouache|storybook)\b/.test(combined)) {
    if (/\b(?:cosmic|space|galaxy|nebula|starlight|celestial|lantern|night)\b/.test(combined)) {
      return 'Luminous midnight indigo, warm lantern gold, nebula violet, and soft ivory paper whites';
    }
    if (/\b(?:autumn|sunset|golden|forest|meadow|cottage|tea)\b/.test(combined)) {
      return 'Warm burnt sienna, mossy sage green, pale sky cerulean, and soft cream highlights';
    }
    return 'Translucent layered cobalt blue, warm ochre gold, soft rose, and luminous paper whites';
  }
  const hasWarmSunlitCue =
    /\b(?:sunlit|sunlight|key\s+sun|daylight|sunset|golden\s+hour|warm|candle|fireplace|desert|dune|terracotta|ochre|turquoise|vintage|retro|claymation)\b/.test(
      combined
    );
  const hasExplicitHorrorCue =
    /\b(?:horror|haunt|haunted|ghost|nightmare|terror|blood|dread|gothic|macabre|creepy|ominous|eerie|darkness)\b/.test(
      combined
    );
  if (hasExplicitHorrorCue || (/\bdark\b/.test(combined) && !hasWarmSunlitCue)) {
    return 'Deep obsidian shadows, pale moonlight slate, desaturated ash gray, and muted crimson';
  }
  if (styleFamily === 'illustration_2d' && /\b(?:anime|cel|ghibli|studio\s+ghibli)\b/.test(combined)) {
    return 'Rich sky blues, warm twilight amber, crisp shadow indigo, and balanced cel tones';
  }
  if (/\b(?:anime|cel|ghibli|studio\s+ghibli)\b/.test(combined)) {
    return 'Rich sky blues, warm twilight amber, crisp shadow indigo, and balanced cel tones';
  }
  if (/\b(?:sunlit|sunset|golden\s+hour|warm|candle|fireplace|desert|dune|terracotta|ochre|vintage|retro)\b/.test(combined)) {
    if (/\b(?:terracotta|turquoise|desert|dune|clay)\b/.test(combined)) {
      return 'Warm terracotta, sunlit ochre gold, turquoise accents, and crisp clay shadows';
    }
    return 'Warm amber gold, muted terracotta, deep sepia shadows, and soft cream highlights';
  }
  return 'Rich atmospheric slate shadows balanced with warm key highlights and grounded natural tones';
}

function resolveTargetVideoDuration(req: GenerateStoryRequest): number | undefined {
  if (req.generationMode !== 'video') return undefined;
  return req.targetVideoDuration || (typeof req.durationSeconds === 'number' && req.durationSeconds <= 15 ? req.durationSeconds : 5);
}

export function getGroundedProgressForRequest(req: GenerateStoryRequest | null | undefined): GroundedCheckpointProgress | null {
  if (!req || !req.story || !req.story.trim()) return null;

  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  if (prepared.words.length === 0) return null;

  const isVideo = req.generationMode === 'video';
  const targetVideoDuration = resolveTargetVideoDuration(req);
  const key = buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    targetVideoDuration,
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      aiProvider: req.aiProvider,
      groqModel: req.groqModel,
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );
  return summarizeGroundedCheckpoint(key);
}

export function clearGroundedProgressForRequest(req: GenerateStoryRequest | null | undefined): void {
  if (!req || !req.story || !req.story.trim()) return;
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  if (prepared.words.length === 0) return;

  const isVideo = req.generationMode === 'video';
  const targetVideoDuration = resolveTargetVideoDuration(req);
  const key = buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    targetVideoDuration,
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      aiProvider: req.aiProvider,
      groqModel: req.groqModel,
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );
  clearGroundedCheckpoint(key);
}

// Story-derived hook fallback is imported from promptCompiler

export function assembleGroundedStoryResult(params: {
  req: GenerateStoryRequest;
  bible: StoryBible;
  scenes: Scene[];
  cleanNarration: string;
  authorNotes?: string;
  timingSource?: 'actual' | 'estimated';
  totalPlannedScenes?: number;
  isPartial?: boolean;
  stageLabel?: string;
}): StoryGenerationResult {
  const {
    req,
    bible,
    scenes,
    cleanNarration,
    authorNotes,
    timingSource,
    totalPlannedScenes,
    isPartial,
    stageLabel,
  } = params;
  const generationMode = req.generationMode || 'image';
  const isVideo = generationMode === 'video';

  const characterSheet: Record<string, string> = {};
  for (const c of bible.cast) {
    characterSheet[c.id] = composeDenseCharacterLock(c, 80) || `${c.role}: ${c.visualLock}`;
  }
  if (
    bible.threat &&
    bible.threat.canonicalLook &&
    !/^(?:none|n\/a|no\s+(?:threat|antagonist|monster|hazard)|not\s+applicable)[.\s]*$/i.test(
      bible.threat.canonicalLook.trim()
    )
  ) {
    characterSheet['Threat'] = bible.threat.canonicalLook;
  }

  const locationSheet: Record<string, string> = {};
  for (const l of bible.locations) {
    locationSheet[l.id] = composeDenseLocationLock(l, 80) || l.visualLock;
  }

  const styleFamily = bible.styleFamily || classifyVisualStyleFamily(req.characterStyle || bible.worldStyle);
  const rawOpeningLighting = bible.lightingArc?.[0]?.lightingDescription || 'Natural atmospheric lighting';
  const openingLighting =
    sanitizeAudioFromLighting(rawOpeningLighting, !isVideo) || rawOpeningLighting;
  const dynamicPalette = deriveDynamicColorPalette(
    req.characterStyle,
    bible.worldStyle,
    openingLighting,
    styleFamily
  );

  const styleProfile: StyleProfile = {
    artStyle: bible.worldStyle,
    colorPalette: dynamicPalette,
    lighting: openingLighting,
    eraAndSetting: bible.locations.map((l) => l.id.replace(/_/g, ' ')).join(', '),
    styleFamily,
  };

  const totalDurationSeconds = scenes.reduce((acc, sc) => acc + sc.estimatedSeconds, 0);

  const fallbackHook = buildStoryDerivedHookFallback(cleanNarration, bible.events || []);
  const hookText = (bible.thumbnailHook?.hookText || '').trim() || fallbackHook;

  const moodContext = `${cleanNarration} ${styleProfile.eraAndSetting} ${openingLighting}`;
  const isColdMaritimeOrIceStory =
    /\b(?:submarine|submersible|flood|flooding|underwater|ocean|arctic|ice|frost|blizzard|shipwreck|drown)\b/i.test(
      moodContext
    ) &&
    !/\b(?:campfire|bonfire|fireplace|sunset|golden\s+hour|autumn\s+leaves|desert)\b/i.test(cleanNarration);
  const isSciFiCyberNeon = /\b(?:cyberpunk|synthwave|hologram|sci-fi|android|neural|starship|spaceship)\b/i.test(moodContext);
  const isSunlitMood = /\b(?:sunset|golden\s+hour|sunrise|sunny|sunlit|morning|meadow)\b/i.test(
    cleanNarration
  );
  const isDarkMidnightHorror =
    /\b(?:whisper|terror|horror|ghost|haunt|nightmare|zombie|apocalypse|murder|killer|creep|dread|pitch\s+black)\b/i.test(
      moodContext
    ) && !isSunlitMood;

  const isCelestialOrNocturnal =
    /\b(?:midnight|night|starlight|moonlight|subterranean|cavern|underground|outer\s+space|cosmos|solar\s+system|observatory|astronomy|constellation|eclipse|lantern|twilight|candle(?:light)?)\b/i.test(
      moodContext
    ) && !isSunlitMood;

  const isUnderwaterNeonWonder =
    isColdMaritimeOrIceStory &&
    /\b(?:neon|violet|purple|bioluminescent|illuminated|metropolis|harmonics)\b/i.test(`${moodContext} ${bible.worldStyle}`) &&
    !/\b(?:crimson|blood|alarm|disaster|flooding|sink|drown)\b/i.test(cleanNarration);

  const thumbAccentColor = isUnderwaterNeonWonder
    ? 'electric cyan and luminous neon violet'
    : isColdMaritimeOrIceStory
      ? 'icy cold crimson-and-cyan'
      : isSciFiCyberNeon
        ? 'electric cyan and neon magenta'
        : isDarkMidnightHorror
          ? 'stark pale moonlight and eerie cold cyan'
          : isCelestialOrNocturnal
            ? 'cool silver starlight and soft moonlit cyan'
            : 'golden hour amber';

  const thumbnail = isPartial
    ? undefined
    : compileThumbnailPrompt({
        rawThumbnail: {
          heroMoment:
            (bible.thumbnailHook?.heroMoment || '').trim() ||
            bible.events[bible.events.length - 1] ||
            'The decisive turning point of the narrative',
          expression:
            (bible.thumbnailHook?.expression || '').trim() ||
            'intense, emotionally charged, and highly focused',
          bgDescription: `${styleProfile.eraAndSetting} with deep atmospheric depth`,
          accentColor: thumbAccentColor,
          hookText,
          alternateHooks:
            Array.isArray(bible.thumbnailHook?.alternateHooks) && bible.thumbnailHook.alternateHooks.length > 0
              ? bible.thumbnailHook.alternateHooks
              : [fallbackHook, 'THE FINAL TURNING POINT'],
        },
        styleProfile,
        characterSheet,
        storyPremise: cleanNarration,
        format: req.format,
        platform: req.platform,
      });

  const normalizedPlatformLower = (req.platform || '').toLowerCase();
  const ctaPlatform = normalizedPlatformLower.includes('youtube')
    ? 'youtube_shorts'
    : normalizedPlatformLower.includes('tiktok')
      ? 'tiktok'
      : 'general';

  const ctaPrompt = isPartial
    ? undefined
    : compileCtaPrompt({
        storyPremise: cleanNarration,
        styleProfile,
        characterSheet,
        format: req.format,
        platform: ctaPlatform,
        modality: isVideo ? 'video' : 'image',
      });

  const lastScene = scenes[scenes.length - 1];
  const defaultStageLabel =
    scenes.length > 0 && lastScene
      ? totalPlannedScenes
        ? `Scene ${lastScene.index || scenes.length} of ${totalPlannedScenes} (${lastScene.beats.length} beats ready)...`
        : `Scene ${lastScene.index || scenes.length}, Beat ${lastScene.beats.length} ready...`
      : 'Story Bible locked. Streaming Scene 1, Beat 1...';

  return {
    totalDurationSeconds: Math.round(totalDurationSeconds * 10) / 10,
    styleProfile,
    characterSheet,
    locationSheet,
    scenes: [...scenes],
    generationMode,
    videoWorkflow: isVideo ? (req.videoWorkflow || 'standard') : undefined,
    videoVoiceoverAudio: isVideo ? Boolean(req.videoVoiceoverAudio) : undefined,
    targetVideoDuration: req.targetVideoDuration || (isVideo ? 5 : undefined),
    openingHookPriority: req.openingHookPriority ? true : undefined,
    thumbnail,
    ctaPrompt,
    storyBible: bible,
    assumptions: bible.assumptions,
    authorNotes,
    timingSource,
    progress: isPartial
      ? {
          completedScenes: scenes.length,
          totalPlannedScenes,
          isPartial: true,
          stageLabel: stageLabel || defaultStageLabel,
        }
      : undefined,
  };
}

export async function executeGroundedPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  const modelQuality = req.modelQuality || 'standard';
  const format = req.format || 'short';
  const generationMode = req.generationMode || 'image';
  const provider = req.aiProvider || 'gemini';
  const groqModel = req.groqModel;
  const isVideo = generationMode === 'video';
  const targetVideoDuration = resolveTargetVideoDuration(req);

  // --------------------------------------------------------------------------
  // Stage 0: Preparation (Strip NOTES: from narration, index words, parse timings)
  // --------------------------------------------------------------------------
  if (onStatusMessage) onStatusMessage('Stage 0: Preparing narration, stripping notes & indexing words...');
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });

  if (prepared.words.length === 0) {
    throw new Error('Narration contains no readable words. Please enter a story.');
  }

  const checkpointKey = buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    format,
    generationMode,
    modelQuality,
    req.characterStyle,
    targetVideoDuration,
    req.openingHookPriority,
    isVideo ? req.videoWorkflow : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      aiProvider: provider,
      groqModel,
      beatMode: req.beatMode,
      customScenes: req.customScenes,
    }
  );

  let checkpoint = getGroundedCheckpoint(checkpointKey);

  // --------------------------------------------------------------------------
  // Stage 1: Story Bible (Session + Checkpoint Restorable)
  // --------------------------------------------------------------------------
  let bible = checkpoint?.bible;
  if (bible) {
    if (onStatusMessage) {
      onStatusMessage('Resuming saved Story Bible checkpoint...');
    }
  } else {
    if (onStatusMessage) onStatusMessage('Stage 1: Architecting Story Bible (Cast, Spatial Map, Lighting Arc)...');
    bible = await stage1GenerateStoryBible(
      prepared.cleanNarration,
      prepared.authorNotes,
      apiKey,
      modelQuality,
      userSignal,
      onStatusMessage,
      provider,
      groqModel,
      req.characterStyle
    );
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: prepared.words.length,
      updatedAt: Date.now(),
      bible,
      completedScenes: [],
    });
    checkpoint = getGroundedCheckpoint(checkpointKey);
  }

  // Immediately exit ResultsSkeleton and show locked Story Bible + Cast before Stage 2
  if (onPartialResult && !userSignal?.aborted) {
    const resumedScenes = Array.isArray(checkpoint?.completedScenes) ? checkpoint.completedScenes : [];
    onPartialResult(
      assembleGroundedStoryResult({
        req,
        bible,
        scenes: resumedScenes,
        cleanNarration: prepared.cleanNarration,
        authorNotes: prepared.authorNotes,
        timingSource: prepared.timingSource,
        totalPlannedScenes: checkpoint?.plannedScenes?.length,
        isPartial: true,
        stageLabel:
          resumedScenes.length > 0
            ? `Resumed ${resumedScenes.length} saved scenes. Planning remaining beats...`
            : 'Story Bible locked. Planning scenes and beats...',
      })
    );
  }

  // --------------------------------------------------------------------------
  // Stage 2: Beat Planning (Resumable From Checkpoint, supports Custom Beats)
  // --------------------------------------------------------------------------
  let plannedScenes: PlannedScene[] | undefined =
    checkpoint?.plannedScenes && checkpoint.plannedScenes.length > 0 ? checkpoint.plannedScenes : undefined;

  if (plannedScenes) {
    const savedCount = checkpoint?.completedScenes?.length || 0;
    if (onStatusMessage) {
      onStatusMessage(
        savedCount > 0
          ? `Resuming saved Beat Plan (${savedCount} of ${plannedScenes.length} scenes already completed)...`
          : `Resuming saved Beat Plan (${plannedScenes.length} scenes)...`
      );
    }
  } else if (req.beatMode === 'custom' && Array.isArray(req.customScenes) && req.customScenes.length > 0) {
    if (onStatusMessage) {
      onStatusMessage('Stage 2: Locking user custom scene and beat cuts...');
    }
    plannedScenes = buildPlannedScenesFromCustomScenes(
      req.customScenes,
      prepared.words,
      bible,
      format,
      generationMode,
      targetVideoDuration
    );
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: prepared.words.length,
      updatedAt: Date.now(),
      bible,
      plannedScenes,
      completedScenes: checkpoint?.completedScenes || [],
      lastDepicts: checkpoint?.lastDepicts,
    });
    checkpoint = getGroundedCheckpoint(checkpointKey);
  } else {
    const stage2Label = `Stage 2: Segmenting ${isVideo ? `${targetVideoDuration}s video clip` : 'phrase-level'} beats (${format === 'short' ? '9:16 portrait' : '16:9 widescreen'})...`;
    await paceGeminiStep({
      provider,
      apiKey,
      delayMs: 1500,
      userSignal,
      onStatusMessage,
      nextStepLabel: stage2Label,
    });
    if (onStatusMessage) {
      onStatusMessage(stage2Label);
    }
    plannedScenes = await stage2GenerateBeatPlan(
      prepared.words,
      bible,
      format,
      generationMode,
      apiKey,
      modelQuality,
      userSignal,
      onStatusMessage,
      provider,
      groqModel,
      targetVideoDuration,
      Boolean(req.openingHookPriority)
    );
    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: prepared.words.length,
      updatedAt: Date.now(),
      bible,
      plannedScenes,
      completedScenes: checkpoint?.completedScenes || [],
      lastDepicts: checkpoint?.lastDepicts,
    });
    checkpoint = getGroundedCheckpoint(checkpointKey);
  }

  // Normalize resumed or newly generated scenes so indices 1..N and word coverage are always collision-free
  plannedScenes = normalizeAndRepairStage2Scenes(plannedScenes, prepared.words, bible).map((ps, idx) => ({
    ...ps,
    index: idx + 1,
  }));

  // --------------------------------------------------------------------------
  // Stages 3 & 4: Sequential 2-Scene Streaming Batches + Live Beat Updates
  // --------------------------------------------------------------------------
  const finalScenes: Scene[] = Array.isArray(checkpoint?.completedScenes)
    ? checkpoint.completedScenes.map((cs, idx) => ({ ...cs, index: idx + 1 }))
    : [];
  let previousDepicts: string[] = Array.isArray(checkpoint?.lastDepicts) ? [...checkpoint.lastDepicts] : [];

  // Emit beat-plan readiness immediately (or resumed checkpoint scenes)
  if (onPartialResult && !userSignal?.aborted) {
    onPartialResult(
      assembleGroundedStoryResult({
        req,
        bible,
        scenes: finalScenes,
        cleanNarration: prepared.cleanNarration,
        authorNotes: prepared.authorNotes,
        timingSource: prepared.timingSource,
        totalPlannedScenes: plannedScenes.length,
        isPartial: true,
        stageLabel:
          finalScenes.length > 0
            ? `Resumed ${finalScenes.length} of ${plannedScenes.length} scenes. Streaming next beat...`
            : `Beat plan ready (${plannedScenes.length} scenes). Streaming Scene 1, Beat 1...`,
      })
    );
  }

  const rawPipelineLighting = bible.lightingArc?.[0]?.lightingDescription || 'Natural atmospheric lighting';
  const pipelineStyleFamily = bible.styleFamily || classifyVisualStyleFamily(req.characterStyle || bible.worldStyle);
  const pipelineLighting = sanitizeAudioFromLighting(rawPipelineLighting, !isVideo) || rawPipelineLighting;
  const pipelineStyleProfile: StyleProfile = {
    artStyle: bible.worldStyle,
    colorPalette: deriveDynamicColorPalette(
      req.characterStyle,
      bible.worldStyle,
      pipelineLighting,
      pipelineStyleFamily
    ),
    lighting: pipelineLighting,
    eraAndSetting: bible.locations.map((l) => l.id.replace(/_/g, ' ')).join(', '),
    styleFamily: pipelineStyleFamily,
  };
  const pipelineCharacterSheet: Record<string, string> = {};
  for (const c of bible.cast) {
    pipelineCharacterSheet[c.id] = composeDenseCharacterLock(c, 80) || `${c.role}: ${c.visualLock}`;
  }
  if (
    bible.threat &&
    bible.threat.canonicalLook &&
    !/^(?:none|n\/a|no\s+(?:threat|antagonist|monster|hazard)|not\s+applicable)[.\s]*$/i.test(
      bible.threat.canonicalLook.trim()
    )
  ) {
    pipelineCharacterSheet['Threat'] = bible.threat.canonicalLook;
  }
  const pipelineLocationSheet: Record<string, string> = {};
  for (const l of bible.locations) {
    pipelineLocationSheet[l.id] = composeDenseLocationLock(l, 80) || l.visualLock;
  }
  let activeCharacterSheet: Record<string, string> = { ...pipelineCharacterSheet };

  const injectLocationTextureAnchor = (
    promptText: string,
    subjectIds: string[] | undefined,
    locSheet: Record<string, string>,
    shotType: string,
    textSpan = ''
  ): string => {
    if (!promptText || !locSheet || Object.keys(locSheet).length === 0) return promptText;
    const shotLower = (shotType || '').toLowerCase();
    if (shotLower.includes('extreme close') || shotLower.includes('close-up') || shotLower.includes('close up')) return promptText;

    const lowerBody = promptText.replace(/\bVisual Style:[^.]*\.?/gi, '').toLowerCase();
    const spanLower = (textSpan || '').toLowerCase();
    const subjectIdSet = new Set((subjectIds || []).map((sid) => sid.toLowerCase()));

    const scoredEntries = Object.entries(locSheet).map(([locId, fullLocDesc]) => {
      const idWords = locId
        .toLowerCase()
        .replace(/_/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3 && !/^(?:inside|with|from|into)$/.test(w));
      const descWords = fullLocDesc
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 4)
        .slice(0, 12);

      let score = 0;
      for (const w of idWords) {
        if (spanLower.includes(w)) score += 6;
        else if (lowerBody.includes(w)) score += 3;
      }
      for (const w of descWords) {
        if (spanLower.includes(w)) score += 3;
        else if (lowerBody.includes(w)) score += 1;
      }
      if (subjectIdSet.has(locId.toLowerCase())) {
        score += 2;
      }
      return { locId, fullLocDesc, score };
    });

    scoredEntries.sort((a, b) => b.score - a.score);
    const topMatch = scoredEntries[0];
    const targetEntries: Array<[string, string]> =
      topMatch && topMatch.score >= 3
        ? [[topMatch.locId, topMatch.fullLocDesc]]
        : shotLower.includes('wide') && topMatch
          ? [[topMatch.locId, topMatch.fullLocDesc]]
          : [];
    if (targetEntries.length === 0) return promptText;

    let updatedPrompt = promptText;
    for (const [locId, fullLocDesc] of targetEntries) {
      const compactLoc = buildCompactCharacterAnchor(fullLocDesc, 45);
      if (!compactLoc) continue;
      const locTokens = compactLoc
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 4);
      const matched = locTokens.filter((t) => lowerBody.includes(t)).length;
      const ratio = locTokens.length > 0 ? matched / locTokens.length : 1;
      if (ratio >= 0.35) continue;

      const label = locId.replace(/_/g, ' ');
      const clause = `Setting details across ${label}: ${compactLoc}`;
      const styleIdx = updatedPrompt.search(/\bVisual Style:/i);
      if (styleIdx > 0) {
        const before = updatedPrompt.slice(0, styleIdx).replace(/[\s.,]+$/, '');
        const after = updatedPrompt.slice(styleIdx);
        updatedPrompt = `${before}. ${clause}. ${after}`;
      } else {
        updatedPrompt = `${updatedPrompt.replace(/[\s.,]+$/, '')}. ${clause}.`;
      }
    }
    return updatedPrompt;
  };

  const mapWrittenBeatsToSceneBeats = (
    writtenList: WrittenPromptBeat[],
    finalizeFormat = false,
    sceneContext?: { sceneIndex?: number; narratorLine?: string; lightingState?: string; estimatedSeconds?: number }
  ): Beat[] => {
    const mapped = writtenList.map((vb) => {
      const lowerShot = (vb.shotSize || '').toLowerCase();
      const motionOffset = Math.max(0, (sceneContext?.sceneIndex || 1) - 1 + (vb.beatIndex - 1));
      const videoMotion =
        lowerShot.includes('extreme close') || lowerShot.includes('macro')
          ? 'Static Frame'
          : VIDEO_CAMERA_MOTIONS[motionOffset % VIDEO_CAMERA_MOTIONS.length];

      const rawBeat: Beat = {
        beatIndex: vb.beatIndex,
        textSpan: vb.textSpan,
        imagePrompt: vb.imagePrompt,
        estimatedSeconds: vb.estimatedSeconds,
        shotType: vb.shotSize,
        cameraAngle: vb.angle,
        cameraMovement: isVideo ? videoMotion : 'Static Frame',
        wordRange: vb.wordRange,
        depicts: vb.depicts,
        kind: vb.kind,
        referentId: vb.referentId,
        intensity: vb.intensity,
        subjectIds: vb.subjectIds,
        newInfo: vb.newInfo,
        overlayText: vb.overlayText,
        flaggedIssue: vb.flaggedIssue,
        shotRole: vb.shotRole,
        clipIndex: vb.clipIndex,
      };

      if (!finalizeFormat) return rawBeat;

      const withCharLocks = injectCompactCharacterLocks(
        rawBeat.imagePrompt,
        rawBeat.textSpan || '',
        sceneContext?.narratorLine || '',
        activeCharacterSheet,
        { subjectIds: rawBeat.subjectIds, shotType: rawBeat.shotType }
      );
      const withLocLocks = injectLocationTextureAnchor(
        withCharLocks,
        rawBeat.subjectIds,
        pipelineLocationSheet,
        rawBeat.shotType || '',
        rawBeat.textSpan || ''
      );

      return formatFinalBeatPrompt(
        {
          ...rawBeat,
          imagePrompt: withLocLocks,
        },
        format === 'long',
        isVideo,
        {
          styleProfile: pipelineStyleProfile,
          characterSheet: activeCharacterSheet,
          locationSheet: pipelineLocationSheet,
        }
      );
    });

    if (!finalizeFormat) return mapped;

    const effectiveSceneSec =
      isVideo && targetVideoDuration && targetVideoDuration > 0
        ? targetVideoDuration
        : sceneContext?.estimatedSeconds;
    const scaledBeats =
      isVideo && effectiveSceneSec && effectiveSceneSec > 0
        ? scaleBeatsToTargetDuration(mapped, effectiveSceneSec)
        : mapped;

    if (isVideo && req.videoWorkflow === 'i2v') {
      return scaledBeats.map((formattedBeat) => {
        const pair = compileBeatI2VPair(
          formattedBeat,
          {
            index: sceneContext?.sceneIndex || 1,
            narratorLine: sceneContext?.narratorLine || formattedBeat.textSpan || '',
            estimatedSeconds: effectiveSceneSec || formattedBeat.estimatedSeconds || 4,
            lightingState: sceneContext?.lightingState || pipelineStyleProfile.lighting,
            beats: scaledBeats,
          },
          pipelineStyleProfile,
          format,
          {
            includeVoiceoverAudio: Boolean(req.videoVoiceoverAudio),
            targetVideoDuration,
          }
        );
        return {
          ...formattedBeat,
          startFramePrompt: pair.startFramePrompt,
          i2vMotionPrompt: pair.motionPrompt,
        };
      });
    }

    return scaledBeats;
  };

  const batchSize = format === 'short' || plannedScenes.length <= 8 ? 4 : 2;
  const cursor = finalScenes.length;
  for (let bs = cursor; bs < plannedScenes.length; bs += batchSize) {
    if (userSignal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }

    const batchSlice = plannedScenes.slice(bs, bs + batchSize);
    const firstSceneNum = batchSlice[0].index || bs + 1;
    const lastSceneNum = batchSlice[batchSlice.length - 1].index || bs + batchSlice.length;

    await paceGeminiStep({
      provider,
      apiKey,
      delayMs: 1500,
      userSignal,
      onStatusMessage,
      nextStepLabel: `Stage 3: Streaming visual prompts for Scenes ${firstSceneNum}-${lastSceneNum} of ${plannedScenes.length}...`,
    });

    if (onStatusMessage) {
      onStatusMessage(
        `Stage 3: Streaming visual prompts for Scenes ${firstSceneNum}-${lastSceneNum} of ${plannedScenes.length}...`
      );
    }

    const batchInput = batchSlice.map((ps, offset) => ({
      sceneIndex: ps.index || bs + offset + 1,
      beats: ps.beats,
    }));

    const sceneMetaMap = new Map<number, SceneStage3Meta>();
    batchSlice.forEach((ps, offset) => {
      const sceneNum = ps.index || bs + offset + 1;
      sceneMetaMap.set(sceneNum, {
        narratorLine: ps.narratorLine,
        estimatedSeconds: ps.estimatedSeconds,
        timeOfDay: ps.timeOfDay,
        lightingState: ps.lightingState,
        beatToClipMap: ps.beatToClipMap,
      });
    });
    const writtenMap = await stage3WriteScenePromptsBatch(
      batchInput,
      bible,
      previousDepicts,
      format,
      generationMode,
      apiKey,
      modelQuality,
      userSignal,
      onStatusMessage,
      provider,
      groqModel,
      onPartialResult
        ? (partialBeatMap) => {
            if (userSignal?.aborted) return;
            const liveStreamingScenes: Scene[] = [...finalScenes];
            let latestSceneNum = firstSceneNum;
            let latestBeatNum = 1;

            for (let offset = 0; offset < batchSlice.length; offset++) {
              const plannedScene = batchSlice[offset];
              const sceneNum = plannedScene.index || bs + offset + 1;
              const partialBeats = partialBeatMap.get(sceneNum);
              if (!partialBeats || partialBeats.length === 0) continue;

              latestSceneNum = sceneNum;
              latestBeatNum = partialBeats[partialBeats.length - 1]?.beatIndex || partialBeats.length;

              liveStreamingScenes.push({
                index: sceneNum,
                narratorLine: plannedScene.narratorLine,
                estimatedSeconds: plannedScene.estimatedSeconds,
                beats: mapWrittenBeatsToSceneBeats(partialBeats, false, {
                  sceneIndex: sceneNum,
                  lightingState: plannedScene.lightingState,
                  estimatedSeconds: plannedScene.estimatedSeconds,
                }),
                timeOfDay: plannedScene.timeOfDay,
                lightingState: plannedScene.lightingState,
                beatToClipMap: plannedScene.beatToClipMap,
              });
            }

            if (liveStreamingScenes.length > finalScenes.length) {
              onPartialResult(
                assembleGroundedStoryResult({
                  req,
                  bible,
                  scenes: liveStreamingScenes,
                  cleanNarration: prepared.cleanNarration,
                  authorNotes: prepared.authorNotes,
                  timingSource: prepared.timingSource,
                  totalPlannedScenes: plannedScenes.length,
                  isPartial: true,
                  stageLabel: `Scene ${latestSceneNum}, Beat ${latestBeatNum} ready...`,
                })
              );
            }
          }
        : undefined,
      sceneMetaMap,
      targetVideoDuration,
      Boolean(req.openingHookPriority),
      isVideo ? Boolean(req.videoVoiceoverAudio) : false
    );

    // Run deterministic Stage 4 verification sequentially for each scene in this batch
    for (let offset = 0; offset < batchSlice.length; offset++) {
      const plannedScene = batchSlice[offset];
      const sceneNum = plannedScene.index || bs + offset + 1;
      const writtenBeats =
        writtenMap.get(sceneNum) ||
        plannedScene.beats.map((b) => ({
          ...b,
          imagePrompt: `${b.shotSize} ${format === 'short' ? 'portrait' : 'landscape'} framing, ${b.angle}. ${b.depicts}. ${bible.worldStyle}`,
        }));

      if (onStatusMessage) {
        onStatusMessage(`Stage 4: Running quality checks for Scene ${sceneNum} of ${plannedScenes.length}...`);
      }

      const verifiedBeats = await stage4VerifyAndRepairScene(
        sceneNum,
        plannedScene.narratorLine,
        writtenBeats,
        bible,
        format,
        apiKey,
        modelQuality,
        userSignal,
        onStatusMessage,
        provider,
        groqModel,
        { runLlmCritic: false, generationMode, targetVideoDuration }
      );

      previousDepicts = verifiedBeats.slice(-2).map((b) => b.depicts);

      if (finalScenes.length > 0) {
        activeCharacterSheet = synchronizeCharacterSheetWithFirstAppearances(
          finalScenes,
          pipelineCharacterSheet
        );
      }

      const finalizedBeats = mapWrittenBeatsToSceneBeats(verifiedBeats, true, {
        sceneIndex: sceneNum,
        narratorLine: plannedScene.narratorLine,
        lightingState: plannedScene.lightingState,
        estimatedSeconds: plannedScene.estimatedSeconds,
      });

      finalScenes.push({
        index: sceneNum,
        narratorLine: plannedScene.narratorLine,
        estimatedSeconds:
          isVideo && targetVideoDuration && targetVideoDuration > 0
            ? targetVideoDuration
            : plannedScene.estimatedSeconds,
        beats: finalizedBeats,
        timeOfDay: plannedScene.timeOfDay,
        lightingState: plannedScene.lightingState,
        beatToClipMap: plannedScene.beatToClipMap,
      });

      activeCharacterSheet = synchronizeCharacterSheetWithFirstAppearances(
        finalScenes,
        pipelineCharacterSheet
      );

      // Checkpoint and surface each finished scene progressively right after Stage 4
      saveGroundedCheckpoint({
        key: checkpointKey,
        totalWords: prepared.words.length,
        updatedAt: Date.now(),
        bible,
        plannedScenes,
        completedScenes: finalScenes,
        lastDepicts: previousDepicts,
      });

      if (onPartialResult && !userSignal?.aborted) {
        const isLastPlanned = finalScenes.length >= plannedScenes.length;
        onPartialResult(
          assembleGroundedStoryResult({
            req,
            bible,
            scenes: finalScenes,
            cleanNarration: prepared.cleanNarration,
            authorNotes: prepared.authorNotes,
            timingSource: prepared.timingSource,
            totalPlannedScenes: plannedScenes.length,
            isPartial: true,
            stageLabel: isLastPlanned
              ? 'All scenes finished. Compiling cover thumbnail & CTA outro...'
              : `Scene ${sceneNum} of ${plannedScenes.length} ready...`,
          })
        );
      }
    }
  }

  // Clear temporary checkpoint now that all scenes succeeded cleanly
  clearGroundedCheckpoint(checkpointKey);

  return assembleGroundedStoryResult({
    req,
    bible,
    scenes: finalScenes,
    cleanNarration: prepared.cleanNarration,
    authorNotes: prepared.authorNotes,
    timingSource: prepared.timingSource,
    totalPlannedScenes: plannedScenes.length,
    isPartial: false,
  });
}
