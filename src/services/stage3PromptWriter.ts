/**
 * Stage 3: Prompt Writing (Per-Scene LLM Calls)
 * Transforms each planned beat into a self-contained, 50-to-100-word image prompt paragraph.
 * Formatted strictly for stateless diffusion models in 16:9 widescreen landscape.
 */

import { StoryBible, StoryFormat, GenerationMode, AiProvider, GeminiModelQuality, VisualStyleFamily } from '../types';
import { PlannedBeat } from './stage2BeatPlan';
import { classifyVisualStyleFamily, getStyleNativeRenderCue } from './promptCompiler';
import { composeDenseCharacterLock, composeDenseLocationLock, validateStage3SceneWithZod } from './pipelineSchemas';
import { executeGeminiSchemaCall, executeJsonLlmCall, streamJsonLlmWithSceneProgress } from './unifiedAiService';

export interface WrittenPromptBeat extends PlannedBeat {
  imagePrompt: string;
  flaggedIssue?: string;
}

export interface SceneStage3Meta {
  narratorLine?: string;
  estimatedSeconds?: number;
  timeOfDay?: string;
  lightingState?: string;
  beatToClipMap?: Record<number, number>;
}

export const SCENE_PROMPTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    sceneIndex: { type: 'INTEGER' },
    prompts: {
      type: 'ARRAY',
      description: 'Array of self-contained visual prompts matching beatIndex',
      items: {
        type: 'OBJECT',
        properties: {
          beatIndex: { type: 'INTEGER' },
            imagePrompt: {
              type: 'STRING',
              description:
                'Crisp self-contained prompt of 40 to 65 words in exact order: framing/angle, subject visual lock + spatial blocking, action/gaze/sightline, setting micro-details, light, style-native craft, world style',
            },
        },
        required: ['beatIndex', 'imagePrompt'],
      },
    },
  },
  required: ['sceneIndex', 'prompts'],
};

export const BATCH_PROMPTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      description: 'Ordered list of scenes with self-contained visual prompts matching each beatIndex',
      items: SCENE_PROMPTS_SCHEMA,
    },
  },
  required: ['scenes'],
};

function formatReadableStyleFamily(fam: VisualStyleFamily): string {
  switch (fam) {
    case 'stylized_3d':
      return 'low-poly / stylized 3D';
    case 'stop_motion':
      return 'stop-motion miniature animation';
    case 'illustration_2d':
      return '2D illustration';
    case 'minimalist_flat':
      return 'minimalist flat 2D';
    case 'photoreal':
    default:
      return 'photorealistic live-action film';
  }
}

function formatReadableEntityLabel(id: string): string {
  if (!id || !id.includes('_')) return id;
  return id
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatBibleContextForStage3(bible: StoryBible, isVideoMode: boolean): {
  castDescriptions: string;
  parallelDescriptions: string;
  locationDescriptions: string;
  referentsSummary: string;
  lightingSummary: string;
  styleFamily: VisualStyleFamily;
  readableStyleFamily: string;
  renderCue: string;
} {
  const styleFamily: VisualStyleFamily = bible.styleFamily || classifyVisualStyleFamily(bible.worldStyle);
  const readableStyleFamily = formatReadableStyleFamily(styleFamily);
  const renderCue = getStyleNativeRenderCue(styleFamily, isVideoMode, undefined, bible.worldStyle);

  const castDescriptions = (bible.cast || [])
    .map((c) => {
      const dense = composeDenseCharacterLock(c, 80);
      const displayName = formatReadableEntityLabel(c.id);
      const parts = [dense || c.visualLock];
      if (c.permanentAnatomy) parts.push(`Anatomy: ${c.permanentAnatomy}`);
      if (c.eraWardrobe) parts.push(`Wardrobe: ${c.eraWardrobe}`);
      if (c.surfacePatterns) parts.push(`Patterns: ${c.surfacePatterns}`);
      if (c.blockingDefault) parts.push(`Default Blocking: ${c.blockingDefault}`);
      return `ID "${c.id}" (Display Name: "${displayName}"): ${parts.join(' | ')}`;
    })
    .join('\n');

  const parallelDescriptions = (bible.parallelCast || [])
    .map((pc) => `${pc.sourceId} <-> ${pc.parallelId}: bridge -> ${pc.continuityBridge}`)
    .join('\n');

  const locationDescriptions = (bible.locations || [])
    .map((l) => {
      const denseLoc = composeDenseLocationLock(l, 80);
      const displayLoc = formatReadableEntityLabel(l.id);
      const extras: string[] = [];
      if (l.surfacePatterns) extras.push(`Patterns: ${l.surfacePatterns}`);
      if (l.spatialPlacement) extras.push(`Layout: ${l.spatialPlacement}`);
      if (Array.isArray(l.stateTimeline) && l.stateTimeline.length > 0) {
        extras.push(`States: ${l.stateTimeline.map((st) => `${st.phase}=${st.stateDescription}`).join('; ')}`);
      }
      return `Location "${l.id}" (Readable Name: "${displayLoc}"): ${denseLoc || l.visualLock}${extras.length > 0 ? ` | ${extras.join(' | ')}` : ''}`;
    })
    .join('\n');

  const referentsSummary = (bible.referents || [])
    .map((r) => `"${r.phrase}" MUST DEPICT -> ${r.concreteEntity}: ${r.visualDepiction}`)
    .join('\n');

  const lightingSummary = (bible.lightingArc || [])
    .map((lp) => `${lp.phase} (${lp.timeOfDay}): ${lp.lightingDescription}`)
    .join(' -> ');

  return {
    castDescriptions,
    parallelDescriptions,
    locationDescriptions,
    referentsSummary,
    lightingSummary,
    styleFamily,
    readableStyleFamily,
    renderCue,
  };
}

export function getOpeningHookBeatIndices(beats: PlannedBeat[]): number[] {
  const indices: number[] = [];
  let elapsed = 0;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (i === 0 || elapsed < 3.0) {
      indices.push(b.beatIndex);
    }
    elapsed += b.estimatedSeconds || 0;
  }
  return indices;
}

export function buildOpeningHookStage3Guidance(isVideoMode: boolean, beats: PlannedBeat[]): string {
  const targetBeats = getOpeningHookBeatIndices(beats);
  if (targetBeats.length === 0) return '';
  const beatLabel =
    targetBeats.length === 1
      ? `Scene 1 Beat ${targetBeats[0]}`
      : `Scene 1 Beats ${targetBeats.join(', ')}`;

  const motionModeLine = isVideoMode
    ? 'Open immediately mid-motion with kinetic physical tension or unmistakable gaze clarity inside the first seconds.'
    : 'Compose an arresting frozen peak-tension still frame with strong visual contrast.';

  return `
OPENING 3-SECOND VISUAL HOOK PRIORITY (${beatLabel} ONLY):
- Lead immediately with the beat's high-contrast framing, strong foreground-to-background depth separation, dramatic directional shadow/light contrast matching the active lightingState and styleFamily, and crisp focal subject clarity so the cold open stops viewers in the first 3 seconds.
- ${motionModeLine}
- CANON & WITHHELD GUARD: Honor Story Bible withheld secrets strictly (never reveal hidden causes prematurely) and never invent unstated props or characters.`;
}

export async function stage3WriteScenePrompts(
  sceneIndex: number,
  beats: PlannedBeat[],
  bible: StoryBible,
  prevDepicts: string[],
  format: StoryFormat = 'long',
  generationMode: GenerationMode = 'image',
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  provider: AiProvider = 'gemini',
  groqModel?: string,
  onProgress?: (partialBeats: WrittenPromptBeat[]) => void,
  sceneMeta?: SceneStage3Meta,
  targetVideoDuration?: number,
  openingHookPriority?: boolean,
  includeVoiceoverAudio?: boolean
): Promise<WrittenPromptBeat[]> {
  const isVideoMode = generationMode === 'video';
  const clipSeconds = targetVideoDuration || sceneMeta?.estimatedSeconds || 4;
  const ctx = formatBibleContextForStage3(bible, isVideoMode);

  const beatsSummary = beats
    .map((b) => {
      return `BEAT ${b.beatIndex}:
- Spoken Clause: "${b.textSpan}"
- What We See: ${b.depicts}
- Kind: ${b.kind} ${b.referentId ? `(Referent: ${b.referentId})` : ''}
- Shot Role: ${b.shotRole || 'story_action'}${b.transitionHint ? ` | Visual Bridge: ${b.transitionHint}` : ''}${b.blockingCue ? `\n- Spatial Blocking: ${b.blockingCue}` : ''}
- Subjects: ${b.subjectIds.join(', ')}
- Shot Size: ${b.shotSize}
- Camera Angle: ${b.angle}
- New Info: ${b.newInfo}`;
    })
    .join('\n\n');

  const sceneLightingHeader = sceneMeta?.lightingState || sceneMeta?.timeOfDay
    ? `Active Scene Atmosphere: ${[sceneMeta?.timeOfDay, sceneMeta?.lightingState].filter(Boolean).join(' - ')}`
    : '';

  const videoClipSchemaRule = isVideoMode
    ? `
7. KINETIC STANDALONE VIDEO BEATS (~${clipSeconds}s clip pacing):
   - Every per-beat "imagePrompt" MUST be a standalone, progressive T2V shot using active motion verbs and a single smooth camera vector settling cleanly into a steady hold (NEVER stack 2 conflicting moves).
   - ${includeVoiceoverAudio ? 'End every beat prompt with concrete ambient foley without square brackets, e.g. "Audio: cold ridge wind and distant radio static." (spoken voiceover narration is appended separately, so NEVER quote speech or dialogue inside the visual description and NEVER output literal [brackets]).' : 'End every beat prompt with plain unbracketed ambient foley ending in ", no dialogue." (for example: "Audio: cold ridge wind and subtle static, no dialogue.") and NEVER output literal [brackets].'}`
    : `
7. FROZEN STILL-FRAME DISCIPLINE:
   - Use crisp frozen peak-action moments (never video tracking/panning prose).
   - Strictly FORBID audio, foley, sound, groaning, blaring, or music words (depict purely silent visual states like strained warped metal or flashing warning beacons).`;

  const openingHookDirective =
    openingHookPriority && sceneIndex === 1
      ? buildOpeningHookStage3Guidance(isVideoMode, beats)
      : '';

  const systemInstruction = `You are an expert Director of Photography and AI prompt artist.
Write production-ready, standalone ${isVideoMode ? 'Text-to-Video' : 'Text-to-Image'} prompts for SCENE ${sceneIndex}.

STORY BIBLE ENTITIES:
Cast Visual Locks (NEVER USE CHARACTER NAMES ALONE - EXPAND PHYSICAL ANATOMY & ERA WARDROBE):
${ctx.castDescriptions}
${ctx.parallelDescriptions ? `\nParallel / Dual-Era Cast Bridges:\n${ctx.parallelDescriptions}` : ''}

Threat Canonical Look:
${bible.threat.canonicalLook}

Locations & State Evolution:
${ctx.locationDescriptions}
${bible.spatialMap ? `World Spatial Map: ${bible.spatialMap}` : ''}
${ctx.lightingSummary ? `Lighting Arc: ${ctx.lightingSummary}` : ''}
${sceneLightingHeader}

Figurative Referents (RESOLVE IMMEDIATELY):
${ctx.referentsSummary}

Withheld Mysteries (NEVER SHOW THE CAUSE):
${bible.withheld.join('; ')}

World Style (${ctx.readableStyleFamily}):
${bible.worldStyle}
Style-Native Craft Baseline:
${ctx.renderCue}

PREVIOUS SCENE CONTEXT (Last visible shots):
${prevDepicts.length > 0 ? prevDepicts.map((d) => `- ${d}`).join('\n') : 'Opening of the story.'}

BEATS TO WRITE FOR SCENE ${sceneIndex}:
${beatsSummary}

CRITICAL RULES FOR WRITING EACH PROMPT (40 to 60 crisp words per beat prompt before automatic lock expansion - focus on framing, blocking, action, sightline, textures, and lighting):
1. ORDER OF PROSE:
   a. Framing and angle in natural words (${format === 'short' ? '"Vertical 9:16 portrait composition, low angle...", "Eye-level portrait framing..."' : '"Wide 16:9 landscape composition, low angle...", "Medium eye-level shot..."'}). Keep shot size aligned 1-to-1 with Beat Shot Size and include a natural preposition ("Close-Up, eye-level of...", "Medium Shot, low-angle inside...").
   b. Use each character's readable Display Name (NEVER write raw snake_case IDs like "biologist_one" or internal style tags like "stylized_3d" in prose). Reference active Subject IDs with blocking/action matching ${ctx.readableStyleFamily} (fabric weave, surface wear, natural skin grain for photoreal; matte clay seams or cloth fibers for stop-motion; crisp polygon edges, low-resolution painted textures, or pixel seams for low-poly 3D; clean ink line weight for 2D art). Do NOT write a second redundant role summary right next to the character name. Respect "Spatial Blocking" strictly (e.g., guide leading at the front ahead of the caravan, or seeker in foreground looking toward distant oasis on the horizon).
   c. Action (progressive continuous motion for Video; frozen peak action for Image), facing direction, and gaze/sightline vector. Respect Visual Bridge cues for match-cut continuity if specified.
   d. Setting, 3 to 5 spatial elements with tangible surface textures matching Patterns, spatialPlacement and active stateTimeline, and background depth.
      ${format === 'short' ? 'PORTRAIT SAFE ZONES: Keep the bottom fifth and lateral sides clear of key subjects/heads. Position key heads and action in the upper-middle vertical third.' : 'LANDSCAPE FRAMING: Place primary subjects on a third with visible environmental negative space.'}
   e. Active natural lighting in descriptive words ("cold grey twilight", "warm amber desk lamp").
   f. Style-native craft + worldStyle summary once at the end (honor ${ctx.readableStyleFamily} textures; NEVER force 35mm film grain, bokeh, "out of focus background", or "shallow depth of field" onto ${ctx.styleFamily === 'photoreal' || ctx.styleFamily === 'stop_motion' ? 'unrelated genres' : ctx.readableStyleFamily} art).
2. ABSOLUTE TEXT BAN & CLEAN CLOSING/ICON PROPS:
   - NEVER quote or paraphrase spoken narration. ZERO quotation marks (""), dialogue, or voiceover lines.
   - NEVER mention text, line of text, pixel-font text, single sentence, white text, black text, credits, words, letters, captions, subtitles, titles, signage, typography, lettering, numbers, years, digits, or "on-screen".
   - If a beat responds to "screen cuts to black" or "fades to black", depict an empty pure shadow void or silent receding story silhouette (NEVER invent a monitor/CRT screen or write "white text"). If a beat depicts written pages, describe ONLY faint dark ink marks or scrawls resting on physical open paper (never floating disembodied pages and never "line of text").
   - If a beat depicts an abstract UI/explainer prop (speech bubble, card, document, plaque), describe ONLY blank surfaces or simple icon shapes ("blank grey speech bubble bearing one bold question-mark icon", "blank ivory card stamped with a crimson X mark").
3. NO STYLE BLEED & NO REPEATED BEAT ACTIONS:
   - Threat features must appear ONLY in beats where the threat is an explicit subject.
   - Crowds remain generic matching the story era.
   - STRICT ACTION PROGRESSION: Each beat MUST depict ONLY the action of its own Spoken Clause & What We See. NEVER repeat a prior beat's physical action (such as reaching for or pulling an object) on a later reaction or listening beat.
4. NO FAKE PRECISION:
   - ZERO Kelvin numbers (no "3200K"), ZERO percentages (no "60% weight"), ZERO degree math, ZERO lens math (no "35mm f/1.8").
5. FIGURATIVE RESOLUTION & WITHHELD PROTECTION:
   - Resolve figurative beats to concrete referent visuals; for withheld-effect beats, depict ONLY environmental consequences, never the hidden cause.
6. ZERO EM DASHES: Never use em dashes anywhere.${videoClipSchemaRule}${openingHookDirective ? `\n${openingHookDirective}` : ''}

Output ONLY raw JSON matching this exact structure:
{
  "sceneIndex": ${sceneIndex},
  "prompts": [
    {
      "beatIndex": 1,
      "imagePrompt": "Crisp self-contained prompt matching all rules above..."
    }
  ]
}`;

  const mapRawPromptsToWritten = (rawPromptList: any[]): WrittenPromptBeat[] => {
    const promptMap = new Map<number, string>();
    for (const item of rawPromptList || []) {
      if (typeof item?.beatIndex === 'number' && typeof item?.imagePrompt === 'string' && item.imagePrompt.trim()) {
        promptMap.set(item.beatIndex, item.imagePrompt.trim());
      }
    }
    return beats
      .filter((b) => promptMap.has(b.beatIndex))
      .map((b) => ({
        ...b,
        imagePrompt: promptMap.get(b.beatIndex)!,
      }));
  };

  let parsed: any;

  if (onProgress) {
    parsed = await streamJsonLlmWithSceneProgress<any>({
      provider,
      apiKey,
      systemPrompt: 'You are a cinematic prompt engineer writing visual prompts. Output valid raw JSON only without em dashes.',
      userPrompt: systemInstruction,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
      topP: 0.85,
      thinkingLevel: 'minimal',
      onPartialStoryboard: (partial) => {
        const partialPrompts =
          Array.isArray(partial.prompts) && partial.prompts.length > 0
            ? partial.prompts
            : Array.isArray(partial.scenes?.[0]?.prompts)
              ? partial.scenes[0].prompts
              : [];
        if (partialPrompts.length === 0) return;
        const writtenPartial = mapRawPromptsToWritten(partialPrompts);
        if (writtenPartial.length > 0) {
          onProgress(writtenPartial);
        }
      },
    });
  } else if (provider === 'groq') {
    parsed = await executeJsonLlmCall<any>({
      provider: 'groq',
      apiKey,
      systemPrompt: 'You are a cinematic prompt engineer writing visual prompts. Output valid JSON without em dashes.',
      userPrompt: systemInstruction,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
    });
  } else {
    parsed = await executeGeminiSchemaCall<any>({
      apiKey,
      prompt: systemInstruction,
      modelQuality,
      responseSchema: SCENE_PROMPTS_SCHEMA,
      temperature: 0.2,
      thinkingLevel: 'minimal',
      errorContext: `Scene ${sceneIndex} prompt writing`,
      userSignal,
      onRetryMessage: (attempt, _max, delayMs) => {
        if (onStatusMessage) {
          onStatusMessage(`Writing cinematic prompts for Scene ${sceneIndex} (Attempt ${attempt}/4, waiting ${Math.round(delayMs / 1000)}s)...`);
        }
      },
    });
  }

  const validatedScene = validateStage3SceneWithZod(parsed);
  const rawPromptsList =
    validatedScene.prompts.length > 0 ? validatedScene.prompts : Array.isArray(parsed?.prompts) ? parsed.prompts : [];

  const promptMap = new Map<number, string>();
  for (const item of rawPromptsList) {
    if (typeof item.beatIndex === 'number' && typeof item.imagePrompt === 'string') {
      promptMap.set(item.beatIndex, item.imagePrompt.trim());
    }
  }

  const writtenBeats: WrittenPromptBeat[] = beats.map((b) => {
    let generatedPrompt = promptMap.get(b.beatIndex) || '';
    if (!generatedPrompt) {
      const framing = `${b.shotSize} ${format === 'short' ? 'portrait' : 'landscape'} framing, ${b.angle}`;
      const orient = format === 'short' ? 'Vertical 9:16 composition' : 'Wide 16:9 composition';
      generatedPrompt = isVideoMode
        ? `${framing}. ${orient} showing ${b.depicts}. ${ctx.renderCue} ${bible.worldStyle}. Audio: subtle ambient room tone, no dialogue.`
        : `${framing}. ${orient} capturing ${b.depicts}. ${ctx.renderCue} ${bible.worldStyle}`;
    }
    return {
      ...b,
      imagePrompt: generatedPrompt.trim(),
    };
  });

  return writtenBeats;
}

export async function stage3WriteScenePromptsBatch(
  sceneBatch: { sceneIndex: number; beats: PlannedBeat[] }[],
  bible: StoryBible,
  prevDepicts: string[],
  format: StoryFormat = 'long',
  generationMode: GenerationMode = 'image',
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  provider: AiProvider = 'gemini',
  groqModel?: string,
  onProgress?: (partialMap: Map<number, WrittenPromptBeat[]>) => void,
  sceneMetaMap?: Map<number, SceneStage3Meta>,
  targetVideoDuration?: number,
  openingHookPriority?: boolean,
  includeVoiceoverAudio?: boolean
): Promise<Map<number, WrittenPromptBeat[]>> {
  if (sceneBatch.length === 0) return new Map();
  if (sceneBatch.length === 1) {
    const single = sceneBatch[0];
    const written = await stage3WriteScenePrompts(
      single.sceneIndex,
      single.beats,
      bible,
      prevDepicts,
      format,
      generationMode,
      apiKey,
      modelQuality,
      userSignal,
      onStatusMessage,
      provider,
      groqModel,
      onProgress
        ? (partialBeats) => {
            onProgress(new Map([[single.sceneIndex, partialBeats]]));
          }
        : undefined,
      sceneMetaMap?.get(single.sceneIndex),
      targetVideoDuration,
      openingHookPriority,
      includeVoiceoverAudio
    );
    return new Map([[single.sceneIndex, written]]);
  }

  const isVideoMode = generationMode === 'video';
  const ctx = formatBibleContextForStage3(bible, isVideoMode);
  const sceneLabelRange = `${sceneBatch[0].sceneIndex} to ${sceneBatch[sceneBatch.length - 1].sceneIndex}`;

  const scenesSummary = sceneBatch
    .map((sc) => {
      const meta = sceneMetaMap?.get(sc.sceneIndex);
      const clipSeconds = targetVideoDuration || meta?.estimatedSeconds || 4;
      const metaHeader =
        meta?.timeOfDay || meta?.lightingState
          ? `  Atmosphere: ${[meta?.timeOfDay, meta?.lightingState].filter(Boolean).join(' - ')}\n`
          : '';
      const beatLines = sc.beats
        .map(
          (b) => `  BEAT ${b.beatIndex}:
  - Spoken Clause: "${b.textSpan}"
  - What We See: ${b.depicts}
  - Kind: ${b.kind} ${b.referentId ? `(Referent: ${b.referentId})` : ''}
  - Shot Role: ${b.shotRole || 'story_action'}${b.transitionHint ? ` | Visual Bridge: ${b.transitionHint}` : ''}${b.blockingCue ? `\n  - Spatial Blocking: ${b.blockingCue}` : ''}
  - Subjects: ${b.subjectIds.join(', ')}
  - Shot Size: ${b.shotSize}
  - Camera Angle: ${b.angle}
  - New Info: ${b.newInfo}`
        )
        .join('\n');
      return `SCENE ${sc.sceneIndex}${isVideoMode ? ` (~${clipSeconds}s clip)` : ''}:\n${metaHeader}${beatLines}`;
    })
    .join('\n\n');

  const videoBatchRule = isVideoMode
    ? `6. STANDALONE VIDEO BEATS: Keep every beat "imagePrompt" standalone and kinetic with progressive motion, a single smooth camera vector settling cleanly, style-native craft, and ${includeVoiceoverAudio ? 'plain unbracketed ambient foley such as "Audio: cold wind and distant static." (NEVER use square brackets; voiceover narration is added separately).' : 'plain unbracketed ambient foley ending with ", no dialogue." such as "Audio: cold wind and subtle static, no dialogue." (NEVER use square brackets).'}`
    : `6. STRICT STILL-IMAGE ISOLATION: Crisp frozen peak-action moments only. Strictly FORBID audio, foley, sound, or music words.`;

  const sceneOneInBatch = openingHookPriority ? sceneBatch.find((sc) => sc.sceneIndex === 1) : undefined;
  const openingHookBatchDirective = sceneOneInBatch
    ? buildOpeningHookStage3Guidance(isVideoMode, sceneOneInBatch.beats)
    : '';

  const batchInstruction = `You are an expert Director of Photography and AI prompt artist.
Write production-ready, standalone ${isVideoMode ? 'Text-to-Video' : 'Text-to-Image'} prompts for SCENES ${sceneLabelRange} in sequence.

STORY BIBLE ENTITIES:
Cast Visual Locks (NEVER USE BARE CHARACTER NAMES - EXPAND ANATOMY & WARDROBE):
${ctx.castDescriptions}
${ctx.parallelDescriptions ? `\nParallel / Dual-Era Cast Bridges:\n${ctx.parallelDescriptions}` : ''}

Threat Canonical Look:
${bible.threat.canonicalLook}

Locations & State Evolution:
${ctx.locationDescriptions}
${bible.spatialMap ? `World Spatial Map: ${bible.spatialMap}` : ''}
${ctx.lightingSummary ? `Lighting Arc: ${ctx.lightingSummary}` : ''}

Figurative Referents (RESOLVE IMMEDIATELY):
${ctx.referentsSummary}

Withheld Mysteries (NEVER SHOW THE CAUSE):
${bible.withheld.join('; ')}

World Style (${ctx.readableStyleFamily}):
${bible.worldStyle}
Style-Native Craft Baseline:
${ctx.renderCue}

PREVIOUS CONTEXT BEFORE SCENE ${sceneBatch[0].sceneIndex}:
${prevDepicts.length > 0 ? prevDepicts.map((d) => `- ${d}`).join('\n') : 'Opening of the story.'}

SCENES AND BEATS TO WRITE:
${scenesSummary}

CRITICAL RULES FOR WRITING EACH PROMPT (40 to 60 crisp words per beat prompt before automatic lock expansion - focus on framing, blocking, action, sightline, textures, and lighting):
1. ORDER OF PROSE:
   a. Framing and angle in natural words (${format === 'short' ? '"Vertical 9:16 portrait composition, low angle...", "Eye-level portrait framing..."' : '"Wide 16:9 landscape composition, low angle...", "Medium eye-level shot..."'}) with a natural preposition ("of", "inside").
   b. Use each character's readable Display Name (NEVER write raw snake_case IDs like "biologist_one" or raw enum tags like "stylized_3d" in prose). Reference active Subject IDs with blocking/action matched to ${ctx.readableStyleFamily} (fabric weave, surface wear, natural skin grain for photoreal; matte clay seams or fibers for stop-motion; faceted/pixelated textures for low-poly 3D; crisp ink weight for 2D art). NEVER drop a beat's active character or swap them for an unnamed machine; honor Spatial Blocking strictly (e.g. guide leading at front ahead of caravan; seeker gazing toward distant horizon oasis).
   c. Action (progressive for Video; frozen peak action for Image), facing direction, and gaze/sightline vector.
   d. Setting (3-5 spatial props with surface wear/textures/patterns), environment state, and background depth.
      ${format === 'short' ? 'PORTRAIT SAFE ZONES: Keep the bottom fifth and lateral sides clear of key subjects/heads.' : 'LANDSCAPE FRAMING: Place primary subjects on a third with visible environmental negative space.'}
   e. Active natural lighting in descriptive words ("cold grey twilight", "warm amber lamp glow") with ZERO audio words (no "hum", "buzz", "hiss").
   f. Style-native craft + worldStyle summary once at the end (NEVER force 35mm film optics, bokeh, "out of focus background", or "shallow depth of field" onto ${ctx.styleFamily === 'photoreal' || ctx.styleFamily === 'stop_motion' ? 'unrelated genres' : ctx.readableStyleFamily} art).
2. ABSOLUTE TEXT BAN & CLEAN ICON PROPS:
   - NEVER quote or paraphrase spoken narration. ZERO quotation marks (""), dialogue, captions, subtitles, titles, signage, lettering, typography, "line of text", "pixel-font text", "single sentence", numbers, or "on-screen".
   - For written pages, describe faint dark ink marks on a physical resting book page (never floating disembodied pages or "line of text"). For explainer cards/bubbles/screens, describe blank surfaces or simple icon shapes.
3. NO STYLE BLEED & NO ACTION RECYCLING:
   - Threat features must appear ONLY in beats where the threat is an explicit subject.
   - STRICT ACTION PROGRESSION: Never repeat an earlier beat's physical action (e.g., pulling or opening an object) on a later listening, reacting, or looking beat.
4. NO FAKE PRECISION:
   - ZERO Kelvin numbers (no "3200K"), ZERO percentages (no "60% weight"), ZERO degree math, ZERO lens math.
5. FIGURATIVE RESOLUTION & WITHHELD PROTECTION:
   - Draw concrete story-world referents for figurative lines and environmental effects only for withheld-effect lines.
${videoBatchRule}${openingHookBatchDirective ? `\n${openingHookBatchDirective}` : ''}

Output ONLY valid raw JSON matching this exact structure without em dashes (write scenes in exact sequential order [${sceneBatch.map((s) => s.sceneIndex).join(', ')}] and beats in order):
{
  "scenes": [
    {
      "sceneIndex": ${sceneBatch[0].sceneIndex},
      "prompts": [
        {
          "beatIndex": 1,
          "imagePrompt": "Crisp self-contained prompt matching all rules above..."
        }
      ]
    }
  ]
}`;

  const mapRawScenesToPartialMap = (rawScenesList: any[]): Map<number, WrittenPromptBeat[]> => {
    const partialMap = new Map<number, WrittenPromptBeat[]>();
    for (let idx = 0; idx < rawScenesList.length; idx++) {
      const sc = rawScenesList[idx];
      const targetBatchScene =
        (typeof sc?.sceneIndex === 'number'
          ? sceneBatch.find((b) => b.sceneIndex === sc.sceneIndex)
          : undefined) || sceneBatch[idx];
      if (!targetBatchScene) continue;

      const bMap = new Map<number, string>();
      for (const item of sc?.prompts || []) {
        if (typeof item?.beatIndex === 'number' && typeof item?.imagePrompt === 'string' && item.imagePrompt.trim()) {
          bMap.set(item.beatIndex, item.imagePrompt.trim());
        }
      }
      const completedBeats = targetBatchScene.beats
        .filter((b) => bMap.has(b.beatIndex))
        .map((b) => ({
          ...b,
          imagePrompt: bMap.get(b.beatIndex)!,
        }));
      if (completedBeats.length > 0) {
        partialMap.set(targetBatchScene.sceneIndex, completedBeats);
      }
    }
    return partialMap;
  };

  let parsed: any;

  if (onProgress) {
    parsed = await streamJsonLlmWithSceneProgress<any>({
      provider,
      apiKey,
      systemPrompt: 'You are a cinematic prompt engineer writing batched visual prompts. Output valid raw JSON only without em dashes.',
      userPrompt: batchInstruction,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
      topP: 0.85,
      thinkingLevel: 'minimal',
      onPartialStoryboard: (partial) => {
        if (!Array.isArray(partial.scenes) || partial.scenes.length === 0) return;
        const partialMap = mapRawScenesToPartialMap(partial.scenes);
        if (partialMap.size > 0) {
          onProgress(partialMap);
        }
      },
    });
  } else if (provider === 'groq') {
    parsed = await executeJsonLlmCall<any>({
      provider: 'groq',
      apiKey,
      systemPrompt: 'You are a cinematic prompt engineer writing batched visual prompts. Output valid JSON without em dashes.',
      userPrompt: batchInstruction,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
    });
  } else {
    parsed = await executeGeminiSchemaCall<any>({
      apiKey,
      prompt: batchInstruction,
      modelQuality,
      responseSchema: BATCH_PROMPTS_SCHEMA,
      temperature: 0.2,
      thinkingLevel: 'minimal',
      errorContext: `Scenes ${sceneLabelRange} prompt writing`,
      userSignal,
      onRetryMessage: (attempt, _max, delayMs) => {
        if (onStatusMessage) {
          onStatusMessage(`Writing prompts for Scenes ${sceneLabelRange} (Attempt ${attempt}/4, waiting ${Math.round(delayMs / 1000)}s)...`);
        }
      },
    });
  }

  const resultMap = new Map<number, WrittenPromptBeat[]>();
  const rawScenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
  const scenePromptLookup = new Map<number, Map<number, string>>();

  for (const sc of rawScenes) {
    const validated = validateStage3SceneWithZod(sc);
    const sceneIdx = validated.sceneIndex || sc?.sceneIndex;
    if (typeof sceneIdx !== 'number') continue;
    const bMap = new Map<number, string>();
    const items = validated.prompts.length > 0 ? validated.prompts : Array.isArray(sc?.prompts) ? sc.prompts : [];
    for (const item of items) {
      if (typeof item?.beatIndex === 'number' && typeof item?.imagePrompt === 'string') {
        bMap.set(item.beatIndex, item.imagePrompt.trim());
      }
    }
    scenePromptLookup.set(sceneIdx, bMap);
  }

  for (const sc of sceneBatch) {
    const bMap = scenePromptLookup.get(sc.sceneIndex);
    const writtenBeats = sc.beats.map((b) => {
      let generatedPrompt = bMap?.get(b.beatIndex) || '';
      if (!generatedPrompt) {
        const framing = `${b.shotSize} ${format === 'short' ? 'portrait' : 'landscape'} framing, ${b.angle}`;
        const orient = format === 'short' ? 'Vertical 9:16 composition' : 'Wide 16:9 composition';
        generatedPrompt = isVideoMode
          ? `${framing}. ${orient} showing ${b.depicts}. ${ctx.renderCue} ${bible.worldStyle}. Audio: subtle ambient room tone, no dialogue.`
          : `${framing}. ${orient} capturing ${b.depicts}. ${ctx.renderCue} ${bible.worldStyle}`;
      }
      return {
        ...b,
        imagePrompt: generatedPrompt.trim(),
      };
    });
    resultMap.set(sc.sceneIndex, writtenBeats);
  }

  return resultMap;
}

