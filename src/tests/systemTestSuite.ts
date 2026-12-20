/**
 * StoryFrame System Verification Test Suite
 * Tests the streamlined Gemini-only 3-step Direct Pipeline, style fidelity,
 * clip duration planning, Quick Rewrite, AI Assistant tags, Markdown export/import,
 * and local workspace persistence.
 */

import {
  applyIRInvariantAutoRepair,
  applySceneGraphIRPass,
  assertSceneGraphIRInvariants,
  buildCumulativeStateLedger,
  compileBeatFromIR,
  formatStateLedgerForPrompt,
  type BeatSceneGraphIR,
} from '../services/pipeline/sceneGraphIR';
import {
  UNSEEN_EVAL_CORPUS,
  buildEvalRequestForScript,
  computeBlendedAccuracy,
  formatEvalReportMarkdown,
  scoreStoryboardHardChecks,
  type LiveEvalReport,
} from '../services/pipeline/liveEvalHarness';
import { healCompiledScenesDeterministically, isStubActionBody } from '../services/pipeline/repairEngine';
import {
  analyzeFinalClauseOverlap,
  analyzeOppositeSidesNarrative,
  arePlannedScenesCompatible,
  assembleStoryResult,
  buildAlternateLifeFallback,
  buildNeutralFallbackPrompt,
  buildObjectStatusLedger,
  buildSceneBatchPrompt,
  cleanCompleteLock,
  collectStateGraphErrorIssues,
  compileBeatFromSlots,
  compileStoryBeatLedger,
  type ContinuityIssueRecord,
  deduplicateLockClauses,
  deduplicatePromptSentences,
  deriveStyleVocabulary,
  detectEraAnachronisms,
  detectMentalStateWords,
  detectMissingSettingNames,
  detectSoundWordsInImagePrompt,
  detectVisualPunchlines,
  dropMalformedLockFragments,
  enforceCanonicalFieldOrder,
  enforcePerScenePrimaryLighting,
  enforcePlacementVariety,
  enrichCastDemographicAndGarmentColors,
  ensureArchetypeClauseFirst,
  ensureImpliedAgentsInBible,
  ensureImpliedPropsAndLocationElements,
  ensureMissingBibleLocations,
  executeDirectPipeline,
  extractCanonicalPlacement,
  extractHeroObjectsFromNarration,
  extractMomentInsetsFromNarration,
  extractQuantityCuesAndAgents,
  extractSceneKeyActionAndActors,
  findConsecutiveBeatRepetitions,
  fixBrokenArticleLockGrammar,
  formatLightSuffix,
  hasMalformedLockFragment,
  hasVerbEndingInIng,
  inferLocationType,
  injectCastVisualLocks,
  injectPropVisualLocks,
  isCastLockMalformedOrIncomplete,
  isConcreteAlternateLife,
  isLightWordAllowedInPalette,
  isMonochromeWorldStyle,
  isPropHoldingStateChange,
  isSentenceBrokenOrCutoff,
  mergeDuplicateLocations,
  neutralizeForbiddenSceneHues,
  normalizeCameraAngle,
  normalizeConsecutiveGroupCounts,
  normalizeShotType,
  packMicroSceneBatches,
  packSceneBatches,
  pickBodyPartDetailLock,
  planNarrationClips,
  rebuildCastLockWithTraits,
  repairBrokenPeriodPunctuation,
  repairFlaggedStoryboardBeats,
  repairOrDropCutoffSentences,
  resolveStyleTagForLocation,
  sanitizeEraAnachronisms,
  sanitizeHandsLockForCastMember,
  sanitizeMentalStatesToVisibleCues,
  sanitizePlaceholderLockValue,
  sanitizePoseNeutralLock,
  sanitizeSoundWordsForImagePrompt,
  scrubBannedStyleVocabulary,
  stripLightingFromLocationLock,
  stripNonAllowedLightWords,
  stripPlaceholderDetailsFromPrompt,
  stripProseFramingOpeners,
  stripTrailingCutoffFragment,
  stripUndeclaredColorsInMonochrome,
  TITLE_CARD_SENTENCE_RE,
  validateAndSanitizeBeat,
  validateContinuityAndLedger,
} from '../services/directPipeline';
import {
  detectFramingContradiction,
  enforceGarmentColorConsistency,
  enforceInstrumentVerbAccuracy,
  hasNegativeVisualPhrasing,
  inferLocationEnvironmentType,
  inferMaxSceneEffectLevel,
  isCastMemberMentionedInText,
  PLACEHOLDER_WORDING_RE,
  resolveBeatLocationId,
  resolveBeatPropIds,
  rewriteNegativeEvidenceToPositive,
  selectLocationLockForView,
  selectPropLockForView,
} from '../services/pipeline/promptCompiler';
import { extractYearStampFromText } from '../services/pipeline/yearStampHelpers';
import {
  clampStyleTag,
  fillMissingColorScriptEntries,
  stripBareTraitNounsFromLock,
  synthesizeLocksFromTraits,
} from '../services/pipeline/lockSanitizers';
import { buildScopedSceneBatchSchema } from '../services/pipeline/schemasAndPrompts';
import { splitDetailEntriesPreservingAbbreviations } from '../services/pipeline/promptTextUtils';
import {
  analyzeStoryAdaptation,
  buildBeatPatternDirective,
  classifyStoryArchetype,
  hybridResolveArchetype,
  isConfinedSingleSettingStory,
  isCosmicOrPlanetaryBeatText,
  scoreLocationForText,
} from '../services/storyAdapter';
import {
  assertSceneBeatsJoinToNarration,
  hasInvalidSplitEnding,
  isFullClauseText,
  isAdjectiveLike,
  isAdverbLike,
  isParticipleIng,
  mergeSubSecondNonClauseBeats,
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
  verifySceneBeatsJoinToNarration,
} from '../services/beatSplitting';
import {
  classifyVisualStyleFamily,
  formatEntityDisplayName,
  getStyleNativeRenderCue,
  normalizeUnicodeAndDashes,
  sanitizeMotionForStillFrame,
} from '../services/textSanitizers';
import {
  executeGeminiSchemaCall,
  extractGeminiResponseText,
  formatGemini429Error,
  getGeminiExecutionChain,
  readGeminiSseStream,
  resolveGeminiModelId,
  resolveThinkingLevelForModel,
  robustJsonParse,
  sanitizeGeminiErrorMessage,
} from '../services/geminiApi';
import {
  buildSingleBeatRewritePrompt,
  normalizeRewrittenBeat,
} from '../services/beatRewriteService';
import {
  buildAttachmentContextPrefix,
  buildStoryContextSummary,
  cleanAssistantText,
  detectRequestedExtractionScope,
  parseMessageSegments,
  selectSendableAttachmentIds,
  sendChatMessage,
} from '../services/assistantChatService';
import {
  buildCopyAllPromptsText,
  buildCopyCleanPromptsText,
  buildMarkdownExportFilename,
  generateProductionMarkdown,
  getDisplayPromptForBeat,
  resolveBeatClipSeconds,
  sanitizeMarkdownFilename,
} from '../services/markdownExport';
import {
  collectCombinedErrorIssues,
  stampFlaggedIssuesOnScenes,
} from '../services/pipeline/auditHelper';
import {
  isProductionStoryboardMarkdown,
  parseMarkdownFileToHistoryItem,
  parseProductionStoryboardMarkdown,
} from '../services/markdownImport';
import {
  ALLOWED_STORYFRAME_EXPORT_EXTENSIONS,
  importAnyStoryFrameFile,
  normalizeSingleStoryboardJson,
} from '../services/universalImport';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PLANNER_VERSION,
  saveGroundedCheckpoint,
  summarizeGroundedCheckpoint,
  type PlannedClipScene,
} from '../services/groundedCheckpoint';
import { extractStoryTitle } from '../services/historyStorage';
import {
  buildBeatCopyKey,
  buildStoryFingerprint,
  clearCopiedBeatsForStory,
  countCopiedBeats,
  isBeatCopiedMatch,
  loadCopiedBeatsMap,
  markBeatCopied,
} from '../services/copiedBeatsStorage';
import {
  calculatePacing,
  evaluateVideoClipVoiceoverPace,
  formatSrtTimestamp,
} from '../services/timelineExport';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import {
  applyStylePresetToState,
  clearAllStylePresets,
  deleteStylePreset,
  loadStylePresets,
  saveStylePreset,
} from '../services/stylePresetStorage';
import {
  extractAndRecordGeminiUsage,
  formatCompactTokenCount,
  getAiUsageSnapshot,
  resetAiUsage,
} from '../services/aiUsageStorage';
import { buildWorkspaceBackup, restoreWorkspaceBackup } from '../services/workspaceStorage';
import { stage0PrepareNarration } from '../services/stage0Prepare';
import { GenerateStoryRequest, Scene, StoryBible, StoryBibleLocation, StoryGenerationResult } from '../types';

interface TestResult {
  suite: string;
  name: string;
  passed: boolean;
  details?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, suite: string, name: string, details?: string) {
  results.push({
    suite,
    name,
    passed: condition,
    details: condition ? undefined : details || 'Assertion failed',
  });
}

async function runTests() {
  // ============================================================================
  // 1. DIRECT PIPELINE STEP 1: CLIP DURATION & NARRATION PLANNING
  // ============================================================================
  console.log('\n--- Running Test Suite 1: Clip Duration & Narration Planning ---');

  const sampleStory =
    'In a quiet white studio, a small stickman opens a mysterious red envelope. Inside, a ticking brass watch slides onto the wooden desk, and his eyes widen in disbelief.';

  const video3sReq: GenerateStoryRequest = {
    story: sampleStory,
    characterStyle: 'minimalist stickman with expressive faces',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
    videoVoiceoverAudio: true,
    beatMode: 'automatic',
  };

  const plan3s = planNarrationClips(video3sReq);
  assert(plan3s.plannedScenes.length >= 3, 'Clip Planning', 'Splits multi-clause story into multiple 3s clips');
  assert(
    plan3s.plannedScenes.every((s) => s.estimatedSeconds === 3),
    'Clip Planning',
    'Enforces exact 3s clip duration on every planned scene'
  );
  assert(
    plan3s.plannedScenes.every((s) => s.narratorLine.split(/\s+/).filter(Boolean).length <= 10),
    'Clip Planning',
    'Keeps spoken words per 3s clip within comfortable voiceover limits'
  );
  const joinedPlanned = plan3s.plannedScenes.map((s) => s.narratorLine).join(' ');
  assert(
    joinedPlanned.includes('stickman') && joinedPlanned.includes('disbelief.'),
    'Clip Planning',
    'Preserves full opening and closing script words without truncation'
  );

  const imageReq: GenerateStoryRequest = {
    ...video3sReq,
    generationMode: 'image',
    videoWorkflow: undefined,
    targetVideoDuration: undefined,
  };
  const planImg = planNarrationClips(imageReq);
  assert(planImg.plannedScenes.length === 2, 'Clip Planning', 'Maps 2 sentences cleanly into 2 Image scenes');
  assert(
    planImg.plannedScenes.every((s) => s.beats.length >= 2),
    'Clip Planning',
    'Splits image sentences into multiple phrase-level visual beats'
  );

  // (a) Phrase-level beat splitting expected cases + strict join verification + >= 1.0s non-clause merge
  const bCase1 = splitSentenceIntoPhraseBeats('The lighthouse keeper watched the horizon for years.');
  assert(
    JSON.stringify(bCase1) === JSON.stringify(['The lighthouse keeper watched', 'the horizon for years.']),
    'Beat Splitting',
    'Splits lighthouse sentence into natural >= 1.0s phrases without tiny sub-1s tail'
  );
  assertSceneBeatsJoinToNarration('The lighthouse keeper watched the horizon for years.', bCase1);

  const bCase2 = splitSentenceIntoPhraseBeats('One night, the signal light flickered and died.');
  assert(
    JSON.stringify(bCase2) === JSON.stringify(['One night, the signal light', 'flickered and died.']),
    'Beat Splitting',
    'Keeps subject noun phrase with modifier and avoids sub-1s non-clause splits'
  );
  assertSceneBeatsJoinToNarration('One night, the signal light flickered and died.', bCase2);

  const bCase3 = splitSentenceIntoPhraseBeats(
    'Then, from the dark water, a soft blue glow emerged, rising to meet him.'
  );
  assert(
    JSON.stringify(bCase3) ===
      JSON.stringify(['Then, from the dark water,', 'a soft blue glow emerged,', 'rising to meet him.']),
    'Beat Splitting',
    'Splits multi-comma glow sentence into 3 balanced phrase beats'
  );
  assertSceneBeatsJoinToNarration(
    'Then, from the dark water, a soft blue glow emerged, rising to meet him.',
    bCase3
  );

  const bCase4 = splitSentenceIntoPhraseBeats('Silence swallowed the coast.');
  assert(
    JSON.stringify(bCase4) === JSON.stringify(['Silence swallowed the coast.']),
    'Beat Splitting',
    'Keeps 4-word sentence as a single beat'
  );
  assertSceneBeatsJoinToNarration('Silence swallowed the coast.', bCase4);

  let threwOnMismatch = false;
  try {
    assertSceneBeatsJoinToNarration('Silence swallowed the coast.', ['Silence swallowed', 'coast.']);
  } catch {
    threwOnMismatch = true;
  }
  assert(threwOnMismatch, 'Beat Splitting', 'Throws when joined beat words drop or alter narration');

  // (b) Sentence splitting protects Dr., St., and mid-sentence ellipsis
  const abbrSentences = splitTextIntoSentences('Dr. Reyes arrived from St. Louis. He waited... then left.');
  assert(
    abbrSentences.length === 2 &&
      abbrSentences[0] === 'Dr. Reyes arrived from St. Louis.' &&
      abbrSentences[1] === 'He waited... then left.',
    'Sentence Splitting',
    'Keeps Dr., St., and lowercase ellipsis continuation inside their 2 sentences'
  );

  // (c) Numeric years like (1348) survive Automatic mode and strip only in Manual mode
  const autoYearPrep = stage0PrepareNarration('In Venice (1348), panic spread across the harbor.', undefined, {
    stripNumericBeatMarkers: false,
  });
  assert(
    autoYearPrep.cleanNarration.includes('(1348)'),
    'Stage 0 Prep',
    'Preserves parenthesized historical year (1348) in Automatic mode'
  );
  const manualMarkerPrep = stage0PrepareNarration('First shot (1) Second shot (beat 2) done.', undefined, {
    stripNumericBeatMarkers: true,
  });
  assert(
    !manualMarkerPrep.cleanNarration.includes('(1)') && !manualMarkerPrep.cleanNarration.includes('(beat 2)'),
    'Stage 0 Prep',
    'Strips numeric and beat markers in Manual Beats mode'
  );

  // (d) Image timing cadence: 0.8s floor, exact scene & total sums, no 2.0s/1.5s artificial floors
  const timingPlan = planNarrationClips({
    ...imageReq,
    story: 'Go. Silence swallowed the coast.',
  });
  const shortScene = timingPlan.plannedScenes[0];
  const fourWordScene = timingPlan.plannedScenes[1];
  const allTimingMatch = timingPlan.plannedScenes.every((sc) => {
    const sum = Math.round(sc.beats.reduce((acc, b) => acc + b.estimatedSeconds, 0) * 10) / 10;
    return Math.abs(sc.estimatedSeconds - sum) <= 0.05;
  });
  assert(
    shortScene.beats[0].estimatedSeconds === 0.8 &&
      shortScene.estimatedSeconds === 0.8 &&
      fourWordScene.estimatedSeconds === 1.7 &&
      allTimingMatch,
    'Clip Planning',
    'Uses 0.8s floor without artificial 1.5s/2s floors and sums beats cleanly'
  );
  const assembledTiming = assembleStoryResult({
    req: { ...imageReq, story: 'Go. Silence swallowed the coast.' },
    bible: {
      cast: [],
      locations: [],
      events: [],
      withheld: [],
      forbidden: [],
      worldStyle: 'Minimalist stickman',
      colorPalette: 'Black and white',
      lighting: 'Flat studio light',
      styleFamily: 'minimalist_flat',
      assumptions: [],
    },
    scenes: timingPlan.plannedScenes.map((ps) => ({
      index: ps.index,
      narratorLine: ps.narratorLine,
      estimatedSeconds: ps.estimatedSeconds,
      beats: ps.beats.map((b) => ({
        beatIndex: b.beatIndex,
        textSpan: b.textSpan,
        imagePrompt: 'Medium Shot, eye-level, figure. Vertical 9:16 portrait composition. --ar 9:16',
        estimatedSeconds: b.estimatedSeconds,
      })),
    })),
  });
  assert(
    Math.abs(assembledTiming.totalDurationSeconds - 2.5) <= 0.05,
    'Clip Planning',
    'Sums totalDurationSeconds accurately from scene durations'
  );

  // Author NOTES extraction
  const prepNotes = stage0PrepareNarration('A lone clockmaker worked.\n\nNOTES:\nSetting: Geneva, 1888.');
  assert(
    Boolean(prepNotes.authorNotes?.includes('Geneva, 1888')) && !prepNotes.cleanNarration.includes('NOTES:'),
    'Stage 0 Prep',
    'Extracts author NOTES cleanly before planning'
  );

  // ============================================================================
  // 2. VISUAL STYLE CLASSIFICATION & TEXT SANITIZERS
  // ============================================================================
  console.log('--- Running Test Suite 2: Style Classification & Sanitizers ---');

  assert(
    classifyVisualStyleFamily('minimalist stickman with expressive faces') === 'minimalist_flat',
    'Style Classification',
    'Classifies stickman style as minimalist_flat'
  );
  assert(
    classifyVisualStyleFamily('handcrafted claymation stop-motion') === 'stop_motion',
    'Style Classification',
    'Classifies claymation as stop_motion'
  );
  assert(
    classifyVisualStyleFamily('low-poly PS1 3D render') === 'stylized_3d',
    'Style Classification',
    'Classifies low-poly 3D as stylized_3d'
  );
  assert(
    classifyVisualStyleFamily('2D hand-drawn watercolor illustration') === 'illustration_2d',
    'Style Classification',
    'Classifies watercolor illustration as illustration_2d'
  );
  assert(
    classifyVisualStyleFamily('cinematic 35mm photography') === 'photoreal',
    'Style Classification',
    'Classifies 35mm photography as photoreal'
  );

  const stickmanCue = getStyleNativeRenderCue('minimalist_flat', 'stickman');
  assert(
    !stickmanCue.toLowerCase().includes('85mm') && stickmanCue.toLowerCase().includes('ink-line'),
    'Style Classification',
    'Uses native ink-line craft cue for stickman instead of camera lenses'
  );

  assert(
    formatEntityDisplayName('biologist_one') === 'Biologist One',
    'Text Sanitizers',
    'Converts snake_case entity ID to readable English name'
  );

  const normalizedDash = normalizeUnicodeAndDashes('A stickman opens a letter\u2014shocked. --ar 9:16');
  assert(
    !normalizedDash.includes('\u2014') && normalizedDash.includes('--ar 9:16'),
    'Text Sanitizers',
    'Removes em dashes while preserving --ar 9:16 flag'
  );

  const stillClean = sanitizeMotionForStillFrame(
    'Medium shot of Leo opening an envelope. Camera slowly pushes in. Audio: paper rustle.'
  );
  assert(
    !stillClean.toLowerCase().includes('pushes in') && !stillClean.toLowerCase().includes('audio:'),
    'Text Sanitizers',
    'Strips camera motion and audio cues from frozen still frames'
  );

  // ============================================================================
  // 3. 5-RULE BEAT VALIDATION & SANITIZATION
  // ============================================================================
  console.log('--- Running Test Suite 3: Beat Validation & Sanitization ---');

  const testBible: StoryBible = {
    cast: [
      {
        id: 'stickman_leo',
        name: 'Leo',
        role: 'Protagonist',
        visualLock: 'Thin black-ink stickman with a round white head, bold expressive eyebrows, and a small red scarf.',
        firstSceneIndex: 1,
      },
    ],
    threat: '',
    locations: [
      {
        id: 'white_studio',
        name: 'White Studio',
        visualLock: 'Clean minimalist off-white paper backdrop with a simple wooden desk.',
      },
    ],
    events: ['Leo opens red envelope', 'Brass watch slides out'],
    withheld: ['Who sent the watch'],
    forbidden: ['photoreal skin pores', '85mm bokeh'],
    worldStyle: 'Minimalist 2D stickman animation with bold expressive faces on clean paper',
    colorPalette: 'Crisp black ink, off-white paper, crimson accent',
    lighting: 'Even flat graphic lighting',
    styleFamily: 'minimalist_flat',
    assumptions: [],
  };

  const sanitizedI2V = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      cameraMovement: 'Smooth Push-In',
      startFramePrompt:
        'Close-up on stickman_leo in white_studio holding an envelope. Camera pushes in. [paper rustle]',
      i2vMotionPrompt:
        'stickman_leo tears open the red envelope cleanly. Audio: crisp paper tear. --ar 9:16',
      imagePrompt: 'fallback',
    },
    { beatIndex: 1, textSpan: 'A small stickman opens a mysterious red envelope.', estimatedSeconds: 3 },
    testBible,
    { format: 'short', generationMode: 'video', isI2V: true, targetVideoDuration: 3 }
  );

  assert(
    Boolean(sanitizedI2V.startFramePrompt?.endsWith('--ar 9:16')) &&
      !sanitizedI2V.startFramePrompt?.toLowerCase().includes('pushes in') &&
      !sanitizedI2V.startFramePrompt?.includes('stickman_leo'),
    'Beat Validation',
    'Start Frame freezes motion, swaps snake_case IDs, strips [templates], and appends --ar 9:16'
  );
  assert(
    Boolean(sanitizedI2V.i2vMotionPrompt?.startsWith('(~3s clip)')) &&
      !sanitizedI2V.i2vMotionPrompt?.includes('--ar 9:16') &&
      !sanitizedI2V.i2vMotionPrompt?.includes('stickman_leo'),
    'Beat Validation',
    'Flow I2V Motion enforces (~3s clip), removes --ar flag, and swaps snake_case IDs'
  );
  assert(
    sanitizedI2V.estimatedSeconds === 3,
    'Beat Validation',
    'Preserves exact 3s target clip duration on validated video beat'
  );

  const contradictoryShot = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      imagePrompt: 'Wide landscape view across the ridge showing both figures standing apart.',
    },
    { beatIndex: 1, textSpan: 'He stared across the ridge.', estimatedSeconds: 3 },
    testBible,
    { format: 'long', generationMode: 'image', isI2V: false }
  );
  assert(
    Boolean(contradictoryShot.flaggedIssue?.includes('Close-Up')) &&
      contradictoryShot.imagePrompt.endsWith('Cinematic 16:9 widescreen composition. --ar 16:9'),
    'Beat Validation',
    'Flags Close-Up label contradiction and appends exact 16:9 orientation tail'
  );

  // (e) Image mode validation: negative phrasing, narration leak, framing scrub, cast lock injection, --ar dedupe
  const leakAndNegative = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      castIds: ['stickman_leo'],
      locationId: 'white_studio',
      imagePrompt:
        'A close view of Leo standing there. There is no ship visible. The lighthouse keeper watched the horizon for years. --ar 9:16 --ar 9:16',
    },
    {
      beatIndex: 1,
      textSpan: 'The lighthouse keeper watched the horizon for years.',
      estimatedSeconds: 3,
    },
    {
      ...testBible,
      styleTag: 'Minimalist black ink stickman style',
      payoffImage: 'A small glowing star fragment rises toward the deck.',
    },
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, isFinalStoryBeat: true }
  );
  assert(
    Boolean(leakAndNegative.flaggedIssue?.includes('negative phrasing')) &&
      Boolean(leakAndNegative.flaggedIssue?.includes('Narration phrase copied verbatim')) &&
      Boolean(leakAndNegative.flaggedIssue?.includes('conflicts')) &&
      leakAndNegative.imagePrompt.startsWith('Medium Shot, eye-level, ') &&
      leakAndNegative.imagePrompt.includes('round white head') &&
      (leakAndNegative.imagePrompt.match(/--ar 9:16/g) || []).length === 1 &&
      leakAndNegative.imagePrompt.endsWith('Vertical 9:16 portrait composition. --ar 9:16'),
    'Beat Validation',
    'Catches negative phrasing, 5-word leaks, framing conflict, injects cast lock, and enforces single opener/tail'
  );

  // (f) Neutral fallback has zero narration words and flags fallback use
  const neutralFallback = buildNeutralFallbackPrompt(testBible, 1, {
    format: 'short',
    generationMode: 'image',
    isI2V: false,
    shotType: 'Medium Shot',
    cameraAngle: 'eye-level',
  });
  const validatedFallback = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      imagePrompt: neutralFallback,
      flaggedIssue: 'Fallback prompt used',
    },
    {
      beatIndex: 1,
      textSpan: 'Eerie thunderbolt struck abandoned cobblestone alleyways.',
      estimatedSeconds: 2.5,
    },
    testBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  assert(
    !neutralFallback.toLowerCase().includes('cobblestone') &&
      !neutralFallback.toLowerCase().includes('thunderbolt') &&
      Boolean(validatedFallback.flaggedIssue?.includes('Fallback prompt used')),
    'Beat Validation',
    'Neutral fallback avoids copying narration words and sets Fallback prompt used flag'
  );

  // (g) Consecutive beat repetition detection inside a scene
  const repeats = findConsecutiveBeatRepetitions([
    { ...validatedFallback, beatIndex: 1, shotType: 'Medium Shot', cameraAngle: 'eye-level' },
    { ...validatedFallback, beatIndex: 2, shotType: 'Medium Shot', cameraAngle: 'eye-level' },
    { ...validatedFallback, beatIndex: 3, shotType: 'Close-Up', cameraAngle: 'low-angle' },
  ]);
  assert(
    repeats.length === 1 && repeats[0].index === 1,
    'Beat Validation',
    'Detects repeated consecutive (shotType, cameraAngle) inside a scene'
  );

  // ============================================================================
  // 4. GEMINI API HELPERS, BATCH PACKING & KEY HEADER TRANSPORT
  // ============================================================================
  console.log('--- Running Test Suite 4: Gemini API Helpers & Errors ---');

  assert(resolveGeminiModelId('lite') === 'gemini-3.1-flash-lite', 'Gemini API', 'Maps lite tier to Gemini 3.1 Flash Lite');
  assert(resolveGeminiModelId('flash35lite') === 'gemini-3.5-flash-lite', 'Gemini API', 'Maps flash35lite tier to Gemini 3.5 Flash Lite');
  assert(resolveGeminiModelId('flash38') === 'gemini-3.8-flash', 'Gemini API', 'Maps flash38 tier to Gemini 3.8 Flash');
  assert(resolveGeminiModelId('hydrogen') === 'gemini-4-hydrogen', 'Gemini API', 'Maps hydrogen tier to Gemini 4 Hydrogen');
  assert(resolveGeminiModelId('standard') === 'gemini-helium', 'Gemini API', 'Maps standard tier to Gemini Helium');
  assert(resolveGeminiModelId('high') === 'gemini-3.1-pro-preview', 'Gemini API', 'Maps high tier to Gemini 3.1 Pro Preview');

  const chain = getGeminiExecutionChain('standard');
  const liteChain = getGeminiExecutionChain('flash35lite');
  assert(
    chain.length === 1 &&
      chain[0] === 'gemini-helium' &&
      liteChain.length === 1 &&
      liteChain[0] === 'gemini-3.5-flash-lite',
    'Gemini API',
    'Uses single selected Gemini model without multi-model fallback'
  );

  // Verify x-goog-api-key header and absence of ?key= query parameter
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedKeyHeader = '';
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      const h = (init?.headers || {}) as Record<string, string>;
      capturedKeyHeader = h['x-goog-api-key'] || '';
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const headerProbe = await executeGeminiSchemaCall<{ ok: boolean }>({
      apiKey: 'AIzaSyHeaderTest123456',
      prompt: 'Return ok true',
      modelQuality: 'lite',
    });
    assert(
      headerProbe.ok === true &&
        !capturedUrl.includes('?key=') &&
        capturedKeyHeader === 'AIzaSyHeaderTest123456',
      'Gemini API',
      'Sends Gemini API key in x-goog-api-key header instead of URL query params'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verify packSceneBatches respects 10-beat max cap cleanly
  const sampleScenesForBatch = Array.from({ length: 6 }, (_, idx) => ({
    index: idx + 1,
    narratorLine: `Scene ${idx + 1}.`,
    estimatedSeconds: 3,
    beats: Array.from({ length: 4 }, (__, bIdx) => ({
      beatIndex: bIdx + 1,
      textSpan: 'beat words',
      estimatedSeconds: 1,
    })),
  }));
  const packed = packSceneBatches(sampleScenesForBatch, 10);
  assert(
    packed.length === 3 && packed.every((batch) => batch.reduce((s, sc) => s + sc.beats.length, 0) <= 10),
    'Gemini API',
    'Packs scenes into batches capped at 10 beats max'
  );

  assert(
    resolveThinkingLevelForModel('gemini-4-hydrogen', 'minimal') === 'low',
    'Gemini API',
    'Normalizes minimal thinking level to low for Gemini 4 Hydrogen'
  );

  const fakeGeminiKey = 'AIzaSySecretTestKey987654';
  const redactedErr = sanitizeGeminiErrorMessage(
    `Request failed for key ${fakeGeminiKey} (503) overloaded`,
    fakeGeminiKey,
    'gemini-4-hydrogen'
  );
  assert(!redactedErr.includes(fakeGeminiKey), 'Gemini API', 'Redacts Gemini API key from error message');
  assert(redactedErr.toLowerCase().includes('503'), 'Gemini API', 'Maps 503 overloaded cleanly');

  const msg429 = formatGemini429Error('Error 429 limit: 0', 'gemini-3.1-pro-preview');
  assert(msg429.includes('Flash Lite') && msg429.includes('429'), 'Gemini API', 'Maps 429 zero-limit cleanly');

  const parsedFenced = robustJsonParse<{ ok: boolean }>('<think>checking</think>\n```json\n{"ok": true}\n```');
  assert(parsedFenced.ok === true, 'Gemini API', 'Parses JSON wrapped in <think> tags and code fences');

  const extractedText = extractGeminiResponseText({
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'internal reasoning' },
            { text: '{"hello":"world"}' },
          ],
        },
      },
    ],
  });
  assert(extractedText === '{"hello":"world"}', 'Gemini API', 'Ignores internal thought parts when extracting text');

  // ============================================================================
  // 5. SINGLE-BEAT QUICK REWRITE SERVICE
  // ============================================================================
  console.log('--- Running Test Suite 5: Single-Beat Quick Rewrite ---');

  const sampleResult: StoryGenerationResult = assembleStoryResult({
    req: video3sReq,
    bible: testBible,
    scenes: [
      {
        index: 1,
        narratorLine: 'A small stickman opens a mysterious red envelope.',
        estimatedSeconds: 3,
        beats: [sanitizedI2V],
      },
    ],
    timingSource: 'estimated',
  });
  sampleResult.title = 'The Red Envelope';

  const rewritePrompt = buildSingleBeatRewritePrompt({
    result: sampleResult,
    scene: sampleResult.scenes[0],
    beat: sanitizedI2V,
    prevBeat: null,
    nextBeat: null,
    format: 'short',
    instruction: 'Zoom closer onto his shocked eyebrows.',
  });
  assert(
    rewritePrompt.includes('minimalist_flat') && rewritePrompt.includes('~3s clip'),
    'Quick Rewrite',
    'Includes locked style family and 3s I2V rules in rewrite prompt'
  );

  const normalizedRewrite = normalizeRewrittenBeat({
    rawPrompt: 'Tight close-up of Leo widening his eyes. Audio: quick inhale. --ar 9:16',
    rawStartFramePrompt: 'Close-up of Leo holding red envelope. Camera zooms in. --ar 9:16',
    rawI2vMotionPrompt: 'Leo widens his eyes in surprise. Audio: quick gasp. --ar 9:16',
    rawShotType: 'Extreme Close-Up',
    originalBeat: sanitizedI2V,
    result: sampleResult,
    format: 'short',
  });
  assert(
    normalizedRewrite.userRewritten === true &&
      Boolean(normalizedRewrite.i2vMotionPrompt?.startsWith('(~3s clip)')) &&
      !normalizedRewrite.i2vMotionPrompt?.includes('--ar') &&
      !normalizedRewrite.startFramePrompt?.toLowerCase().includes('zooms in'),
    'Quick Rewrite',
    'Enforces I2V start-frame stillness and 3s motion compliance on rewritten beat'
  );

  // ============================================================================
  // 6. AI ASSISTANT PARSER, SANITIZER & STORY CONTEXT
  // ============================================================================
  console.log('--- Running Test Suite 6: AI Assistant Service ---');

  const cleanedAsst = cleanAssistantText('**Hello**\u2014here is your prompt 🚀');
  assert(
    !cleanedAsst.includes('*') && !cleanedAsst.includes('\u2014') && !cleanedAsst.includes('🚀'),
    'AI Assistant',
    'Strips asterisks, em dashes, and emojis from assistant output'
  );

  const assistantMsgWithTags =
    'Here is your thumbnail prompt.\n[COPYABLE_PROMPT title="Cover Thumbnail Prompt"]Vertical 9:16 stickman cover --ar 9:16[/COPYABLE_PROMPT]\n[REVISE_BEAT scene=1 beat=1](~3s clip) Updated beat motion[/REVISE_BEAT]\n[APPLY_CHARACTER_STYLE]minimalist ink stickman on clean white paper[/APPLY_CHARACTER_STYLE]';
  const segs = parseMessageSegments(assistantMsgWithTags, 'msg1');
  assert(
    segs.some((s) => s.type === 'copyable_prompt' && s.title === 'Cover Thumbnail Prompt'),
    'AI Assistant',
    'Parses [COPYABLE_PROMPT] Thumbnail & CTA prompt blocks'
  );
  assert(
    segs.some((s) => s.type === 'revise_beat' && s.scene === 1 && s.beat === 1),
    'AI Assistant',
    'Parses [REVISE_BEAT] block cleanly'
  );
  assert(
    segs.some((s) => s.type === 'apply_character_style'),
    'AI Assistant',
    'Parses [APPLY_CHARACTER_STYLE] block cleanly'
  );

  const ctxSummary = buildStoryContextSummary(sampleResult, 'short');
  assert(
    ctxSummary.includes('minimalist_flat') && ctxSummary.includes('~3s clip duration'),
    'AI Assistant',
    'Includes style family and 3s duration in Assistant context summary'
  );

  assert(
    detectRequestedExtractionScope('extract only the surface texture, no characters') === 'texture_only',
    'AI Assistant',
    'Detects texture-only extraction scope accurately'
  );

  const sendableIds = selectSendableAttachmentIds([], [
    { id: '1', name: 'a.png', mimeType: 'image/png', dataUrl: 'x', base64Data: 'y', role: 'both' },
  ]);
  assert(sendableIds.has('1'), 'AI Assistant', 'Selects active binary attachment IDs');

  const prefix = buildAttachmentContextPrefix([
    { id: '1', name: 'a.png', mimeType: 'image/png', dataUrl: 'x', base64Data: 'y', role: 'both' },
  ]);
  assert(prefix.includes('Reference Image 1'), 'AI Assistant', 'Builds clear attachment prefix');

  // ============================================================================
  // 7. MARKDOWN EXPORT & ROUND-TRIP IMPORT
  // ============================================================================
  console.log('--- Running Test Suite 7: Markdown Export & Import ---');

  const displayBeat = getDisplayPromptForBeat(sanitizedI2V, sampleResult);
  assert(
    Boolean(displayBeat.startFramePrompt) && displayBeat.primaryPrompt.startsWith('(~3s clip)'),
    'Markdown Export',
    'Resolves Start Frame and Flow Motion prompts for I2V beat'
  );
  assert(
    resolveBeatClipSeconds(sanitizedI2V, sampleResult.scenes[0], 3) === 3,
    'Markdown Export',
    'Resolves exact 3s clip length'
  );

  const copyAllText = buildCopyAllPromptsText(sampleResult);
  assert(
    copyAllText.includes('Start Frame:') && copyAllText.includes('Flow Motion:'),
    'Markdown Export',
    'Formats Copy All Prompts cleanly for I2V'
  );

  const md = generateProductionMarkdown(sampleResult, 'short', 'TikTok');
  assert(isProductionStoryboardMarkdown(md), 'Markdown Import', 'Recognizes exported Markdown storyboard');

  const parsedMdItem = parseProductionStoryboardMarkdown(md);
  assert(
    parsedMdItem.result.scenes.length === 1 &&
      parsedMdItem.result.generationMode === 'video' &&
      parsedMdItem.result.videoWorkflow === 'i2v' &&
      parsedMdItem.result.targetVideoDuration === 3 &&
      Boolean(parsedMdItem.result.scenes[0].beats[0].startFramePrompt),
    'Markdown Import',
    'Round-trips TikTok 3s Flow I2V Markdown storyboard accurately'
  );

  const parsedViaEntry = parseMarkdownFileToHistoryItem(md);
  assert(parsedViaEntry.result.scenes.length === 1, 'Markdown Import', 'Imports via parseMarkdownFileToHistoryItem');

  assert(
    (ALLOWED_STORYFRAME_EXPORT_EXTENSIONS as readonly string[]).includes('.json') &&
      (ALLOWED_STORYFRAME_EXPORT_EXTENSIONS as readonly string[]).includes('.md') &&
      !(ALLOWED_STORYFRAME_EXPORT_EXTENSIONS as readonly string[]).includes('.edl') &&
      !(ALLOWED_STORYFRAME_EXPORT_EXTENSIONS as readonly string[]).includes('.csv'),
    'Universal Import',
    'Restricts imports strictly to .json and .md/.markdown'
  );

  let rejectedCsv = false;
  try {
    await importAnyStoryFrameFile('legacy.csv', 'a,b,c');
  } catch {
    rejectedCsv = true;
  }
  assert(rejectedCsv, 'Universal Import', 'Rejects retired CSV files cleanly');

  const importedMdSummary = await importAnyStoryFrameFile('stickman.md', md);
  assert(importedMdSummary.kind === 'storyboard', 'Universal Import', 'Imports .md storyboard into History');

  // ============================================================================
  // 8. WORKSPACE + PACING
  // ============================================================================
  console.log('--- Running Test Suite 8: Workspace & Utilities ---');

  const paceOk = evaluateVideoClipVoiceoverPace('A stickman opens an envelope.', 3);
  assert(!paceOk.isTight, 'Pacing', 'Marks 5-word 3s clip as comfortable pace');

  const paceTight = evaluateVideoClipVoiceoverPace(
    'Suddenly the tiny stickman grabbed every single envelope off the mahogany desk and dashed outside.',
    3
  );
  assert(paceTight.isTight, 'Pacing', 'Flags 15-word 3s clip as tight pace');

  const wpmStats = calculatePacing('Hello world one two three.', 2);
  assert(wpmStats.wordsPerMinute === 150, 'Pacing', 'Calculates exact WPM speaking cadence');

  // (h) Checkpoints, planner version key, and stale-plan compatibility invalidation
  const ckKey = buildCheckpointKey(plan3s.cleanNarration, undefined, 'short', 'video', 'standard', 'stickman', 3);
  saveGroundedCheckpoint({
    key: ckKey,
    totalWords: plan3s.totalWords,
    updatedAt: Date.now(),
    bible: testBible,
    plannedScenes: plan3s.plannedScenes,
    completedScenes: [],
  });
  const loadedCkpt = getGroundedCheckpoint(ckKey);
  const ckptSum = summarizeGroundedCheckpoint(ckKey);
  assert(
    PLANNER_VERSION === 'p2' &&
      ckKey.includes('_p2_') &&
      Boolean(loadedCkpt?.bible) &&
      ckptSum?.hasBible === true,
    'Checkpoint',
    'Includes planner version p2 in checkpoint key, saves, and summarizes checkpoint'
  );
  assert(
    arePlannedScenesCompatible(planImg.plannedScenes, planImg.plannedScenes) &&
      !arePlannedScenesCompatible(
        [
          {
            ...planImg.plannedScenes[0],
            estimatedSeconds: 99,
          },
          ...planImg.plannedScenes.slice(1),
        ],
        planImg.plannedScenes
      ),
    'Checkpoint',
    'Detects and rejects stale cached plannedScenes when planner timings or splits change'
  );
  clearGroundedCheckpoint(ckKey);
  assert(getGroundedCheckpoint(ckKey) === null, 'Checkpoint', 'Clears checkpoint cleanly');

  // Copied beats & fingerprint
  const fp = buildStoryFingerprint(sampleResult);
  const beatKey = buildBeatCopyKey(1, 1);
  assert(beatKey === 's1-b1', 'Copied Beats', 'Builds expected beat copy key');
  const updatedMap = markBeatCopied(fp, 1, 1, displayBeat.primaryPrompt);
  assert(
    isBeatCopiedMatch(updatedMap, 1, 1, displayBeat.primaryPrompt) &&
      countCopiedBeats(updatedMap, [{ sceneIndex: 1, beatIndex: 1, promptText: displayBeat.primaryPrompt }]) === 1 &&
      Object.keys(loadCopiedBeatsMap(fp)).length === 1,
    'Copied Beats',
    'Tracks copied beat prompts accurately'
  );
  clearCopiedBeatsForStory(fp);

  // Style presets & workspace backup
  clearAllStylePresets();
  const presetSave = saveStylePreset({
    name: 'Stickman Ink',
    characterStyle: 'minimalist stickman with expressive faces',
    includeFormatAndDuration: false,
  });
  const appliedPreset = applyStylePresetToState(presetSave.saved);
  assert(
    loadStylePresets().length === 1 &&
      appliedPreset.characterStyle === 'minimalist stickman with expressive faces',
    'Style Presets',
    'Saves and applies custom style presets'
  );
  deleteStylePreset(presetSave.saved.id);

  const backup = buildWorkspaceBackup();
  const restored = await restoreWorkspaceBackup(backup, 'merge');
  assert(typeof restored.historyCount === 'number' && typeof restored.presetsCount === 'number', 'Workspace', 'Builds and restores workspace backup cleanly');

  // AI usage
  resetAiUsage();
  extractAndRecordGeminiUsage(
    { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 25, totalTokenCount: 175 } },
    'gemini-4-hydrogen'
  );
  const snap = getAiUsageSnapshot();
  assert(
    snap.allTime.totalTokens === 175 && formatCompactTokenCount(1500) === '1.50k',
    'AI Usage',
    'Records and formats Gemini token usage cleanly'
  );

  // History title helper
  assert(extractStoryTitle('') === 'Untitled Story', 'History', 'Provides fallback title for empty input');

  // ============================================================================
  // 9. STORY FLOW, CONTINUITY LEDGER & MAYA ATTIC REGRESSION SUITE
  // ============================================================================
  console.log('--- Running Test Suite 9: Story Flow & Continuity Ledger ---');

  const atticSentences = [
    'The attic is silent until Maya pushes aside the heavy velvet curtain.',
    'Golden sunlight catches dust motes, illuminating an abandoned violin case tucked behind old trunks.',
    'She opens the lid to reveal dark, polished wood that hums with a faint, otherworldly vibration.',
    'When Maya draws the bow across the strings, the attic transforms.',
    'Swirling blue and gold lights chase away the shadows, filling the cramped space with cosmic energy.',
    'The walls dissolve into an infinite star-filled concert hall.',
    'Maya plays with absolute focus until the final note echoes into the silence.',
    'She stands alone again, cradling the magic against her chest.',
  ];

  const atticSplitS2 = splitSentenceIntoPhraseBeats(atticSentences[1]);
  assert(
    JSON.stringify(atticSplitS2) ===
      JSON.stringify([
        'Golden sunlight catches dust motes,',
        'illuminating an abandoned violin case',
        'tucked behind old trunks.',
      ]),
    'Story Flow Splitter',
    'Keeps modifiers with violin case and splits Maya Scene 2 cleanly'
  );

  const bannedTailTokens = new Set([
    'the', 'a', 'an', 'of', 'to', 'with', 'and', 'in', 'on', 'at', 'for', 'from', 'into',
    'abandoned', 'faint', 'dark', 'gold', 'heavy', 'velvet', 'old', 'is', 'are', 'was', 'were',
    'illuminating', 'cradling', 'pushes', 'aside', 'opens', 'draws', 'plays', 'stands',
  ]);
  const allAtticSplitsClean = atticSentences.every((sentence) => {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assertSceneBeatsJoinToNarration(sentence, beats);
    return beats.every((b, idx) => {
      const words = b.split(/\s+/).filter(Boolean);
      const lastWord = words[words.length - 1].toLowerCase().replace(/[^a-z'-]/g, '');
      const notTiny = words.length >= 3;
      const validEnd = idx === beats.length - 1 || !bannedTailTokens.has(lastWord);
      return notTiny && validEnd;
    });
  });
  assert(
    allAtticSplitsClean,
    'Story Flow Splitter',
    'Produces >=3-word beats with zero stranded modifiers/verbs across all 8 attic sentences'
  );

  const atticBible: StoryBible = {
    cast: [
      {
        id: 'maya',
        name: 'Maya',
        role: 'Protagonist',
        visualLock:
          'Maya is an 18-year-old girl with a dark low-poly bob haircut, expressive sprite-like eyes, a worn grey tunic, and dark trousers.',
        shortLock: '18-year-old girl with dark low-poly bob hair, grey tunic, and dark trousers',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'velvet_curtain',
        name: 'Velvet Curtain',
        shortLock: 'heavy floor-length deep purple drape hanging across the narrow attic doorway',
        firstSceneIndex: 1,
      },
      {
        id: 'attic_window',
        name: 'Attic Window',
        shortLock: 'small gable window on the left timber wall slanting warm golden light across floorboards',
        firstSceneIndex: 1,
      },
      {
        id: 'wooden_trunks',
        name: 'Wooden Trunks',
        shortLock: 'stacked weathered oak storage chests with brass clasps tucked along the back corner',
        firstSceneIndex: 2,
      },
      {
        id: 'violin_case',
        name: 'Violin Case',
        shortLock: 'contoured pear-shaped brown hard-shell case with brass latches and worn leather handle',
        firstSceneIndex: 2,
      },
      {
        id: 'violin',
        name: 'Violin',
        shortLock: 'contoured hourglass dark polished mahogany instrument with f-holes, slender neck, and maple bridge',
        firstSceneIndex: 3,
      },
      {
        id: 'bow',
        name: 'Bow',
        shortLock: 'slender curved wooden stick strung with pale horsehair and an ebony frog',
        firstSceneIndex: 4,
      },
    ],
    locations: [
      {
        id: 'the_attic',
        name: 'The Attic',
        visualLock:
          'Cluttered gable attic with dusty pine floorboards, exposed timber rafters, and stacked storage chests. Sunlight enters from a left gable window.',
      },
      {
        id: 'cosmic_hall',
        name: 'Cosmic Concert Hall',
        visualLock:
          'Expansive open star-lit arena with shimmering semi-transparent geometric floor grid extending toward dark horizon.',
      },
    ],
    spatialMap:
      'High gable window on the left wall casts warm golden sunbeams across dusty pine floorboards toward stacked wooden trunks and a contoured violin case tucked in the back right corner, opposite the purple velvet doorway curtain.',
    effectLadder: [
      { level: 1, description: 'Calm stillness, floating dust motes in natural sunlight' },
      { level: 2, description: 'Faint localized shimmer around the violin bridge' },
      { level: 3, description: 'Swirling electric blue and gold ribbons filling the attic' },
      { level: 4, description: 'Attic walls dissolving into a vast starry concert hall' },
      { level: 5, description: 'Radiant peak performance before gentle fade back' },
    ],
    sceneEffectLevels: [
      { sceneIndex: 1, maxLevel: 1 },
      { sceneIndex: 2, maxLevel: 1 },
      { sceneIndex: 3, maxLevel: 2 },
      { sceneIndex: 4, maxLevel: 3 },
      { sceneIndex: 5, maxLevel: 3 },
      { sceneIndex: 6, maxLevel: 4 },
      { sceneIndex: 7, maxLevel: 4 },
      { sceneIndex: 8, maxLevel: 1 },
    ],
    colorScript: [
      { sceneIndex: 1, palette: 'Muted dusty browns and purples', lightHue: 'Dim warm daylight', forbiddenHues: ['electric blue', 'neon'] },
      { sceneIndex: 2, palette: 'Warm sunlit amber and muted wood brown', lightHue: 'Golden afternoon sunlight', forbiddenHues: ['electric blue', 'neon'] },
      { sceneIndex: 3, palette: 'Dark polished mahogany with tiny blue glint', lightHue: 'Faint electric blue shimmer at bridge', forbiddenHues: ['explosion'] },
    ],
    events: ['Maya enters attic', 'Sunbeam reveals violin case', 'Maya opens case', 'Maya plays violin'],
    withheld: ['Cosmic concert hall'],
    forbidden: ['blocky violin', 'explosions'],
    worldStyle: 'Retro 32-bit low-poly aesthetic with vertex-snapped geometry and pixelated textures',
    styleTag: 'Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting',
    colorPalette: 'Warm dusty attic browns transitioning to electric blue and gold',
    lighting: 'Directional flat vertex lighting matching scene mood',
    era: 'Late 1990s early 3D console aesthetic',
    payoffImage: 'Maya stands calmly in sunlit attic cradling the contoured mahogany violin.',
    styleFamily: 'stylized_3d',
    assumptions: [],
  };

  // Lock injection: comma prose, possessives intact, close-up trait scoping, single styleTag, concrete location sentence
  const faceCloseUpBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'low-angle',
      castIds: ['maya'],
      locationId: 'cosmic_hall',
      imagePrompt:
        "Maya (Maya is low-poly...)'s face in profile gazes at the bridge, set in Cosmic Concert Hall. Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting. Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting.",
    },
    { beatIndex: 2, textSpan: 'until the final note echoes', estimatedSeconds: 2.1 },
    atticBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 7 }
  );
  assert(
    !faceCloseUpBeat.imagePrompt.includes('(') &&
      !faceCloseUpBeat.imagePrompt.includes(")'s") &&
      !faceCloseUpBeat.imagePrompt.includes('set in ') &&
      !faceCloseUpBeat.imagePrompt.toLowerCase().includes('trousers') &&
      faceCloseUpBeat.imagePrompt.includes("Maya's face in profile gazes at the bridge. Details: Maya:") &&
      (faceCloseUpBeat.imagePrompt.match(/Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting/gi) || []).length === 1,
    'Story Flow Validation',
    'Fixes possessives, scopes face close-up Details lock, drops set-in stub, and emits styleTag once'
  );

  // Curved prop lock injection & hands close-up check
  const handsCloseUpText = injectCastVisualLocks(
    "Maya's hands grip the brass latch cleanly.",
    ['maya'],
    atticBible,
    3,
    'Close-Up'
  );
  assert(
    !handsCloseUpText.includes('(') &&
      handsCloseUpText.includes("Maya's hands") &&
      !handsCloseUpText.toLowerCase().includes('bob hair'),
    'Story Flow Validation',
    'Keeps hand close-up scoped away from unrelated hair/face traits'
  );

  const propInjectedText = injectPropVisualLocks(
    'Golden light falls across the Violin Case nestled beside Wooden Trunks.',
    ['violin_case', 'wooden_trunks'],
    atticBible,
    2
  );
  assert(
    propInjectedText.includes('contoured pear-shaped brown hard-shell case') &&
      propInjectedText.includes('stacked weathered oak storage chests'),
    'Story Flow Validation',
    'Injects identical curved prop silhouette locks into frame prose without parentheses'
  );

  // All 7 ledger validators (a-g) + colorScript
  const brokenScenes = [
    {
      index: 2,
      narratorLine: atticSentences[1],
      estimatedSeconds: 5.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Golden sunlight catches dust motes,',
          shotType: 'Wide Shot',
          cameraAngle: 'high-angle',
          visibleIds: ['attic_window', 'wooden_trunks'], // (a) intentionally omits violin_case!
          states: ['case:closed'],
          imagePrompt:
            'Wide Shot, high-angle, Sunbeams cut past Attic Window onto Wooden Trunks in electric blue haze. Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting. Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
        {
          beatIndex: 2,
          textSpan: 'illuminating an abandoned violin case',
          shotType: 'Close-Up',
          cameraAngle: 'eye-level',
          visibleIds: ['violin_case'],
          states: ['case:open'], // (d) opens without opening beat!
          imagePrompt:
            'Close-Up, eye-level, A jagged rectangular structure that represents an abandoned object sits partially open in the Violin Case (broken paren. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
    {
      index: 3,
      narratorLine: atticSentences[2],
      estimatedSeconds: 4.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'with a faint, otherworldly vibration.',
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          visibleIds: ['maya', 'violin'],
          imagePrompt:
            'Medium Shot, eye-level, Maya gazes as the entire attic begins to glitch around the jagged blocky Violin. Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
  ];
  const ledgerFlags = validateContinuityAndLedger(brokenScenes, atticBible, 'image');
  const flagCodes = new Set(ledgerFlags.map((f) => f.code));
  assert(
    flagCodes.has('missing_prop_setup') &&
      flagCodes.has('placeholder_wording') &&
      flagCodes.has('curved_prop_shape') &&
      flagCodes.has('ungrounded_state_change') &&
      flagCodes.has('effect_level_exceeded') &&
      flagCodes.has('broken_lock_or_sentence') &&
      flagCodes.has('style_tag_count') &&
      flagCodes.has('color_script_conflict'),
    'Continuity Ledger',
    'Detects all 7 ledger/continuity failures (a-g) plus color script hue violation'
  );

  // Separate Era and Setting export & round-trip import without " - "
  const atticAssembled = assembleStoryResult({
    req: {
      story: atticSentences.join(' '),
      characterStyle: 'Retro low-poly 32-bit',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
    },
    bible: atticBible,
    scenes: brokenScenes,
  });
  const atticMd = generateProductionMarkdown(atticAssembled, 'short', 'TikTok');
  const atticImported = parseProductionStoryboardMarkdown(atticMd);
  assert(
    atticMd.includes('- **Era:** Late 1990s early 3D console aesthetic') &&
      atticMd.includes('- **Setting:** The Attic, Cosmic Concert Hall') &&
      !atticMd.includes('Era & Setting') &&
      !atticMd.includes('console aesthetic - The Attic') &&
      atticImported.result.styleProfile.era === 'Late 1990s early 3D console aesthetic' &&
      atticImported.result.styleProfile.setting === 'The Attic, Cosmic Concert Hall',
    'Markdown Export',
    'Exports and round-trips Era and Setting separately without stray hyphen'
  );

  // Full Maya Attic E2E run through executeDirectPipeline (mocked Gemini JSON + 1 repair pass)
  const atticFullStory = atticSentences.join(' ');
  const atticPlan = planNarrationClips({
    story: atticFullStory,
    characterStyle: 'Retro low-poly 32-bit',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });
  const e2eReq: GenerateStoryRequest = {
    story: atticFullStory,
    characterStyle: 'Retro low-poly 32-bit',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    modelQuality: 'lite',
  };
  let mockStageCall = 0;
  const origFetchForE2E = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      mockStageCall++;
      const bodyStr = String(init?.body || '');
      let payloadObj: any = {};
      if (bodyStr.includes('Produce the JSON Story Bible')) {
        payloadObj = atticBible;
      } else if (bodyStr.includes('FLAGGED BEATS TO REWRITE')) {
        payloadObj = {
          scenes: [
            {
              sceneIndex: 2,
              effectLevel: 1,
              beats: [
                {
                  beatIndex: 2,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  castIds: [],
                  locationId: 'the_attic',
                  visibleIds: ['attic_window', 'wooden_trunks', 'violin_case'],
                  states: ['case:closed', 'light:sunbeam'],
                  imagePrompt:
                    'Warm golden sunbeam highlights the Violin Case tucked right behind Wooden Trunks on dusty floorboards.',
                },
              ],
            },
          ],
        };
      } else {
        // Parse which scenes were requested in this batch
        const scenesPayload = atticPlan.plannedScenes
          .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
          .map((ps) => ({
            sceneIndex: ps.index,
            effectLevel: ps.index <= 2 || ps.index === 8 ? 1 : ps.index === 3 ? 2 : ps.index <= 5 ? 3 : 4,
            beats: ps.beats.map((b) => {
              // Deliberately inject a placeholder on Scene 2 Beat 2 so single repair pass executes cleanly!
              if (ps.index === 2 && b.beatIndex === 1) {
                return {
                  beatIndex: 1,
                  shotType: 'Wide Shot',
                  cameraAngle: 'high-angle',
                  cameraMovement: 'Static Crisp Frame',
                  castIds: [],
                  locationId: 'the_attic',
                  visibleIds: ['attic_window', 'wooden_trunks', 'violin_case'],
                  states: ['case:closed', 'light:sunbeam'],
                  imagePrompt:
                    'Golden sunlight pours through Attic Window across dusty air onto Wooden Trunks and the corner Violin Case.',
                };
              }
              if (ps.index === 2 && b.beatIndex === 2) {
                return {
                  beatIndex: 2,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  castIds: [],
                  locationId: 'the_attic',
                  visibleIds: ['violin_case'],
                  states: ['case:closed', 'light:sunbeam'],
                  imagePrompt: 'Warm light hits a dusty structure that represents an abandoned object on the attic floor.',
                };
              }
              const usesCase = ps.index === 2 || ps.index === 3;
              const usesMaya = ps.index !== 2 && ps.index !== 6;
              return {
                beatIndex: b.beatIndex,
                shotType: b.beatIndex % 2 === 1 ? 'Medium Shot' : 'Close-Up',
                cameraAngle: b.beatIndex % 2 === 1 ? 'eye-level' : 'low-angle',
                cameraMovement: 'Static Crisp Frame',
                castIds: usesMaya ? ['maya'] : [],
                locationId: ps.index === 6 || ps.index === 7 ? 'cosmic_hall' : 'the_attic',
                visibleIds: [
                  ...(usesMaya ? ['maya'] : []),
                  ...(usesCase ? ['violin_case'] : []),
                  ...(ps.index >= 3 ? ['violin'] : []),
                ],
                actorState: usesMaya ? 'Maya attentive by the instrument' : 'Empty attic corner',
                imagePrompt: usesMaya
                  ? `Maya focuses carefully in ${ps.index >= 6 ? 'Cosmic Concert Hall' : 'The Attic'}${usesCase ? ' beside the Violin Case' : ''}${ps.index >= 3 ? ' holding the Violin' : ''}.`
                  : `Dusty floorboards and ${usesCase ? 'the resting Violin Case behind Wooden Trunks' : 'starry geometric grid'}.`,
              };
            }),
          }));
        payloadObj = { scenes: scenesPayload };
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const atticResult = await executeDirectPipeline(e2eReq, 'AIzaSyMockAtticTestKey12345');
    const s2b1 = atticResult.scenes[1]?.beats[0]?.imagePrompt || '';
    const s2b2 = atticResult.scenes[1]?.beats[1]?.imagePrompt || '';
    const allPrompts = atticResult.scenes.flatMap((s) => s.beats.map((b) => b.imagePrompt));
    const beatsWithCase = atticResult.scenes
      .flatMap((s) => s.beats)
      .filter((b) => /\bViolin Case\b/i.test(b.imagePrompt));

    assert(
      s2b1.includes('Attic Window') &&
        /sunlight|sunbeam/i.test(s2b1) &&
        s2b1.includes('Wooden Trunks') &&
        s2b1.includes('Violin Case'),
      'Direct Pipeline E2E',
      'Maya Scene 2 Beat 1 establishes window, sunlight, wooden trunks, and violin case'
    );
    assert(
      /sunbeam|light/i.test(s2b2) && s2b2.includes('Violin Case') && !/\brepresents\b/i.test(s2b2),
      'Direct Pipeline E2E',
      'Repairs Scene 2 Beat 2 so the lit violin case replaces vague placeholder wording'
    );
    assert(
      beatsWithCase.length >= 4 &&
        beatsWithCase.every((b) =>
          b.imagePrompt.includes('contoured pear-shaped brown hard-shell case with brass latches and worn leather handle')
        ),
      'Direct Pipeline E2E',
      'Uses identical violin case silhouette lock across every beat showing it'
    );
    assert(
      allPrompts.every(
        (p) =>
          !/\brepresents\b/i.test(p) &&
          (p.match(/Retro 32-bit low-poly aesthetic, pixelated textures, flat-shaded lighting/gi) || []).length === 1 &&
          (p.match(/\(/g) || []).length === (p.match(/\)/g) || []).length
      ),
      'Direct Pipeline E2E',
      'All Maya attic prompts are free of placeholders, unbalanced parens, and duplicate styleTags'
    );
    assert(
      mockStageCall >= 3 &&
        atticResult.styleProfile.era === 'Late 1990s early 3D console aesthetic' &&
        atticResult.styleProfile.setting === 'The Attic, Cosmic Concert Hall',
      'Direct Pipeline E2E',
      'Executes Story Bible + scene batches + single ledger repair pass with separate Era & Setting'
    );
  } finally {
    globalThis.fetch = origFetchForE2E;
  }

  // ============================================================================
  // TEST SUITE 10: APOLLO 11 PART 8 (VIEW LOCKS, WHEREABOUTS, VERB PAYOFF, MOTIFS, PALETTE, TIMING)
  // ============================================================================
  console.log('--- Running Test Suite 10: Apollo 11 Regression & Part 8 Verification ---');

  const apolloSentences = [
    'The Apollo 11 mission marked the first time humans stepped onto the lunar surface.',
    'On July 16, 1969, a Saturn V rocket launched from Kennedy Space Center, carrying astronauts Neil Armstrong, Buzz Aldrin, and Michael Collins.',
    'After traveling three days to reach the Moon, Armstrong and Aldrin entered the lunar module, the Eagle.',
    'Collins remained in the command module, Columbia, orbiting above.',
    'On July 20, the Eagle landed in the Sea of Tranquility.',
    'Armstrong became the first human to step onto the surface, famously declaring the event a giant leap for mankind.',
    'The astronauts collected soil samples, deployed experiments, and planted the United States flag.',
    'They spent roughly 21 hours on the surface before rejoining Collins in orbit.',
    'The crew splashed down safely in the Pacific Ocean on July 24.',
    'This achievement fundamentally changed human understanding of exploration and paved the way for future space travel and scientific discovery.',
  ];
  const apolloStory = apolloSentences.join(' ');

  // 10.1 Timing + Splitter: zero sub-1.0s non-clause beats on Apollo 11, while single-clause "Go." is preserved
  const apolloPlan = planNarrationClips({
    story: apolloStory,
    characterStyle: 'Low-polygon 1990s retro console 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });
  const allApolloSubSecondBad = apolloPlan.plannedScenes
    .flatMap((sc) => sc.beats)
    .filter((b) => b.estimatedSeconds < 1.0 && !isFullClauseText(b.textSpan));
  const goClauseSplit = splitSentenceIntoPhraseBeats('Go.');
  assert(
    allApolloSubSecondBad.length === 0 &&
      goClauseSplit.length === 1 &&
      isFullClauseText('Go.') &&
      /\blaunched\b/i.test(apolloPlan.plannedScenes[1].keyAction || '') &&
      (apolloPlan.plannedScenes[8].keyActors || []).some((a) => /\bcrew\b/i.test(a)) &&
      !(apolloPlan.plannedScenes[1].keyActors || []).includes('On July'),
    'Apollo 11 Timing & Plan',
    'Avoids sub-1.0s non-clause splits across Apollo 11, preserves "Go.", and extracts keyAction/keyActors'
  );

  // 10.2 Missing locations auto-created before writing beats + Pacific Ocean vs Earth Orbit isolation
  const incompleteApolloBible: StoryBible = {
    cast: [
      {
        id: 'neil_armstrong',
        name: 'Neil Armstrong',
        role: 'Mission Commander',
        visualLock: 'Low-poly astronaut figure in crisp white pressurized space suit with reflective gold visor and rigid posture.',
        shortLock: 'astronaut in white pressurized space suit with reflective gold visor',
        exteriorLock: 'astronaut in crisp white pressurized space suit with reflective gold visor',
        interiorLock: 'astronaut seated in white pressurized suit with clear open visor inside cabin',
        detailLock: 'thick white pressurized boots with ribbed grey soles',
        firstSceneIndex: 2,
      },
      {
        id: 'buzz_aldrin',
        name: 'Buzz Aldrin',
        role: 'Lunar Module Pilot',
        visualLock: 'Low-poly astronaut figure in white pressurized space suit with dark chest control pack and crisp stripes.',
        shortLock: 'astronaut in white pressurized space suit with chest control pack',
        exteriorLock: 'astronaut in white pressurized space suit with chest control pack',
        interiorLock: 'astronaut seated in white suit beside toggle switches inside cramped cabin',
        detailLock: 'white pressurized gloves and ribbed gauntlet cuffs',
        firstSceneIndex: 2,
      },
      {
        id: 'michael_collins',
        name: 'Michael Collins',
        role: 'Command Module Pilot',
        visualLock: 'Low-poly pilot in simple blue flight suit inside command module cabin with unhelmeted face.',
        shortLock: 'pilot in blue flight suit inside capsule with unhelmeted face',
        exteriorLock: 'pilot in blue flight suit with clear capsule porthole glass',
        interiorLock: 'pilot in blue flight suit with unhelmeted face inside capsule cabin',
        detailLock: 'unhelmeted pilot face behind clear helmet rim',
        firstSceneIndex: 2,
      },
    ],
    props: [
      {
        id: 'saturn_v',
        name: 'Saturn V Rocket',
        shortLock: 'tall cylindrical white rocket with black paint rings and multi-nozzle engine cluster',
        firstSceneIndex: 2,
      },
      {
        id: 'lunar_module_eagle',
        name: 'Lunar Module Eagle',
        shortLock: 'golden foil-wrapped landing craft with four spindly legs and angular metallic struts',
        exteriorLock: 'golden foil-wrapped landing craft with four spindly legs and angular metallic struts',
        interiorLock: 'cramped angular metallic cockpit cabin with glowing dial clusters and toggle panels',
        detailLock: 'textured metallic hatch latch and angular ascent instrument switches',
        firstSceneIndex: 3,
      },
      {
        id: 'command_module_columbia',
        name: 'Command Module Columbia',
        shortLock: 'conical capsule with heat-shielded base and dark grey exterior hull panels',
        exteriorLock: 'conical capsule with heat-shielded base and dark grey exterior hull panels',
        interiorLock: 'cramped conical cabin lined with curved grey switchboards and navigation optics',
        firstSceneIndex: 4,
      },
    ],
    motifs: ['Sea of Tranquility horizon', 'Saturn V launch pad', 'Lunar Module Eagle', 'United States flag'],
    whereabouts: [
      { sceneIndex: 2, castId: 'neil_armstrong', place: 'Kennedy Space Center', insideOutside: 'inside', suited: 'suited' },
      { sceneIndex: 2, castId: 'buzz_aldrin', place: 'Kennedy Space Center', insideOutside: 'inside', suited: 'suited' },
      { sceneIndex: 2, castId: 'michael_collins', place: 'Kennedy Space Center', insideOutside: 'inside', suited: 'suited' },
      { sceneIndex: 3, castId: 'neil_armstrong', place: 'Lunar Module Interior', insideOutside: 'inside', suited: 'suited' },
      { sceneIndex: 3, castId: 'buzz_aldrin', place: 'Lunar Module Interior', insideOutside: 'inside', suited: 'suited' },
      { sceneIndex: 4, castId: 'michael_collins', place: 'Command Module Interior', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 6, castId: 'neil_armstrong', place: 'Sea of Tranquility', insideOutside: 'outside', suited: 'suited' },
      { sceneIndex: 6, castId: 'buzz_aldrin', place: 'Sea of Tranquility', insideOutside: 'outside', suited: 'suited' },
      { sceneIndex: 9, castId: 'neil_armstrong', place: 'Pacific Ocean', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 9, castId: 'buzz_aldrin', place: 'Pacific Ocean', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 9, castId: 'michael_collins', place: 'Pacific Ocean', insideOutside: 'inside', suited: 'unsuited' },
    ],
    paletteAccents: [
      { element: 'Lunar Module Eagle', colors: 'metallic gold' },
      { element: 'Saturn V Rocket', colors: 'orange exhaust plume, white hull, black markings' },
      { element: 'Pacific Ocean & sky', colors: 'deep blue ocean, pale blue morning sky' },
      { element: 'United States flag', colors: 'red, white, blue' },
    ],
    locations: [
      {
        id: 'kennedy_space_center',
        name: 'Kennedy Space Center',
        visualLock: 'Flat concrete launch pad under cloudless blue sky with steel umbilical tower.',
        exteriorLock: 'Flat concrete launch pad under cloudless blue sky with steel umbilical tower',
      },
      {
        id: 'sea_of_tranquility',
        name: 'Sea of Tranquility',
        visualLock: 'Vast grey cratered lunar plain beneath black sky lit by harsh sunlight.',
        exteriorLock: 'Vast grey cratered lunar plain beneath black sky lit by harsh sunlight',
      },
      {
        id: 'earth_orbit',
        name: 'Earth Orbit',
        visualLock: 'Black background void filled with star points and glowing blue Earth sphere.',
        exteriorLock: 'Black background void filled with star points and glowing blue Earth sphere',
      },
    ],
    events: ['Saturn V launch', 'Eagle entry', 'Moon landing', 'Pacific splashdown'],
    withheld: ['Lunar dust footprint before Scene 6'],
    forbidden: ['monochrome'],
    worldStyle: 'Low-polygon faceted 3D rendering with clean geometric surfaces',
    styleTag: 'Low-polygon 3D rendering, flat-shaded facets, crisp geometric lighting',
    colorPalette: 'High-contrast monochrome, lunar grey, metallic gold, deep space black',
    lighting: 'Hard single-point sunlight casting crisp geometric shadows',
    era: 'July 1969 Apollo 11 era',
    styleFamily: 'stylized_3d',
    assumptions: [],
  };

  const completedApolloBible = await ensureMissingBibleLocations(
    incompleteApolloBible,
    apolloPlan.plannedScenes,
    { story: apolloStory, characterStyle: 'Low-poly 3D', format: 'short', platform: 'TikTok', durationMode: 'automatic', generationMode: 'image' },
    ''
  );
  const locNamesLower = completedApolloBible.locations.map((l) => l.name.toLowerCase());
  assert(
    locNamesLower.some((n) => n.includes('pacific ocean')) &&
      locNamesLower.some((n) => n.includes('lunar module interior')) &&
      locNamesLower.some((n) => n.includes('command module interior')),
    'Apollo 11 Missing Locations',
    'Creates Pacific Ocean, Lunar Module Interior, and Command Module Interior locks before writing beats'
  );

  // 10.3 View-aware Details injection, two characters each get their own lock, interior omits "four spindly legs", label/style clean
  const dualInteriorBeat = validateAndSanitizeBeat(
    {
      shotType: 'Low-angle',
      cameraAngle: 'Low-Angle',
      view: 'interior',
      castIds: ['neil_armstrong', 'buzz_aldrin'],
      locationId: 'lunar_module_interior',
      visibleIds: ['lunar_module_eagle'],
      imagePrompt:
        'A close perspective on 1990s retro video game style Neil Armstrong and Buzz Aldrin checking dials inside the Lunar Module Eagle, PS1 era graphics.',
    },
    { beatIndex: 4, textSpan: 'the lunar module, the Eagle.', estimatedSeconds: 2.1 },
    completedApolloBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );
  assert(
    normalizeShotType('Low-angle') === 'Medium Shot' &&
      normalizeCameraAngle('Low-Angle') === 'low-angle' &&
      dualInteriorBeat.shotType === 'Medium Shot' &&
      dualInteriorBeat.cameraAngle === 'low-angle' &&
      !dualInteriorBeat.imagePrompt.includes('four spindly legs') &&
      !dualInteriorBeat.imagePrompt.includes('1990s retro video game') &&
      !dualInteriorBeat.imagePrompt.includes('PS1 era graphics') &&
      !dualInteriorBeat.imagePrompt.includes('close perspective on') &&
      dualInteriorBeat.imagePrompt.includes('Details: Neil Armstrong:') &&
      dualInteriorBeat.imagePrompt.includes('Buzz Aldrin:'),
    'Apollo 11 View Locks & Labels',
    'Normalizes Low-angle label, strips writer style/framing leaks, uses interior Details locks for both crew members without landing legs'
  );

  // 10.4 Boots detail shot never injects full-body posture/visor locks
  const bootsDetailBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'low-angle',
      view: 'detail',
      castIds: ['neil_armstrong'],
      locationId: 'sea_of_tranquility',
      imagePrompt: 'White astronaut boots press into dusty grey regolith beside crisp dark shadows.',
    },
    { beatIndex: 3, textSpan: 'stepped onto the lunar surface.', estimatedSeconds: 2.1 },
    completedApolloBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  assert(
    !bootsDetailBeat.imagePrompt.toLowerCase().includes('reflective gold visor') &&
      !bootsDetailBeat.imagePrompt.toLowerCase().includes('rigid posture') &&
      !bootsDetailBeat.imagePrompt.toLowerCase().includes('vast grey cratered lunar plain'),
    'Apollo 11 Detail Lock',
    'Scopes boots-only detail beat away from visor, posture, and wide location locks'
  );

  // 10.5 Validator detects whereabouts violation, abstract invented props, palette monochrome/out-of-bounds, missing verb payoff
  const apolloViolationScenes: Scene[] = [
    {
      index: 2,
      narratorLine: apolloSentences[1],
      estimatedSeconds: 9.4,
      keyAction: 'launched',
      keyActors: ['Neil Armstrong', 'Buzz Aldrin', 'Michael Collins'],
      beats: [
        {
          beatIndex: 1,
          textSpan: 'On July 16, 1969, a Saturn V rocket launched',
          shotType: 'Wide Establishing',
          cameraAngle: 'low-angle',
          view: 'exterior',
          castIds: ['buzz_aldrin'],
          locationId: 'kennedy_space_center',
          showsKeyAction: false,
          showsActors: false,
          imagePrompt:
            'Wide Establishing, low-angle, Buzz Aldrin standing on the launch pad looking up towards the massive rocket under purple sunset clouds. Low-polygon 3D rendering, flat-shaded facets, crisp geometric lighting. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
    {
      index: 10,
      narratorLine: apolloSentences[9],
      estimatedSeconds: 8.1,
      isAbstractNarration: true,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'for future space travel and scientific discovery.',
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'kennedy_space_center',
          isAbstractNarration: true,
          imagePrompt:
            'Medium Shot, eye-level, A lunar map rests beside a compass and pencil under a glowing console display screen. Low-polygon 3D rendering, flat-shaded facets, crisp geometric lighting. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
  ];
  const apolloViolationIssues = validateContinuityAndLedger(apolloViolationScenes, completedApolloBible, 'image');
  const apolloViolationCodes = new Set(apolloViolationIssues.map((i) => i.code));
  assert(
    apolloViolationCodes.has('whereabouts_mismatch') &&
      apolloViolationCodes.has('missing_verb_payoff') &&
      apolloViolationCodes.has('abstract_unapproved_prop') &&
      apolloViolationCodes.has('palette_out_of_bounds'),
    'Apollo 11 Validators',
    'Flags Buzz Aldrin outside pad when inside capsule, missing liftoff verb payoff, unapproved abstract Scene 10 props, and monochrome/purple/sunset hues'
  );

  // 10.6 Full mocked Apollo 11 E2E run asserting all 8 Apollo regression guarantees
  const apolloNormalizedBible: StoryBible = {
    ...completedApolloBible,
    colorPalette: 'Lunar grey, metallic gold, industrial tan, deep space black, and blue accents',
  };
  const origFetchForApollo = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || '');
      let payloadObj: any = {};
      if (bodyStr.includes('Produce the JSON Story Bible')) {
        payloadObj = incompleteApolloBible;
      } else if (bodyStr.includes('Create complete Story Bible location locks')) {
        payloadObj = {
          locations: [
            {
              id: 'pacific_ocean',
              name: 'Pacific Ocean',
              visualLock: 'Deep blue sunlit ocean waves beneath pale morning sky.',
              exteriorLock: 'Deep blue sunlit ocean waves beneath pale morning sky',
              interiorLock: 'Bright ocean daylight streaming through capsule porthole',
              detailLock: 'Crisp blue water spray against conical capsule base',
            },
            {
              id: 'lunar_module_interior',
              name: 'Lunar Module Interior',
              visualLock: 'Cramped metallic lunar cockpit filled with geometric toggle switches and amber instrument displays.',
              exteriorLock: 'Metallic cockpit seen through triangular cabin windows',
              interiorLock: 'Cramped metallic lunar cockpit filled with geometric toggle switches and amber instrument displays',
              detailLock: 'Close toggle switch bank and glowing telemetry panel',
            },
            {
              id: 'command_module_interior',
              name: 'Command Module Interior',
              visualLock: 'Conical grey capsule interior lined with navigation optics and illuminated dial arrays.',
              exteriorLock: 'Conical capsule porthole reflecting sunlight',
              interiorLock: 'Conical grey capsule interior lined with navigation optics and illuminated dial arrays',
              detailLock: 'Close navigation dial cluster inside cabin bulkhead',
            },
          ],
        };
      } else {
        const scenesPayload = apolloPlan.plannedScenes
          .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
          .map((ps) => ({
            sceneIndex: ps.index,
            effectLevel: 1,
            beats: ps.beats.map((b) => {
              if (ps.index === 2 && /launched/i.test(b.textSpan)) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Low-angle',
                  cameraAngle: 'Low-Angle',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'exterior',
                  focusId: 'saturn_v',
                  lighting: 'natural',
                  castIds: [],
                  locationId: 'kennedy_space_center',
                  visibleIds: ['saturn_v'],
                  showsKeyAction: true,
                  showsActors: false,
                  imagePrompt:
                    'Saturn V Rocket stands in the center midground slightly left of the steel umbilical tower, nose pointed upward as it blasts skyward in dramatic liftoff and a roaring orange exhaust plume clears the launch pad under bright morning sunlight from the upper right.',
                };
              }
              if (ps.index === 2) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Close-Up',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  focusId: 'neil_armstrong',
                  lighting: 'amber',
                  castIds: ['neil_armstrong', 'buzz_aldrin', 'michael_collins'],
                  locationId: 'command_module_interior',
                  visibleIds: [],
                  showsKeyAction: false,
                  showsActors: true,
                  imagePrompt:
                    'Neil Armstrong, Buzz Aldrin, and Michael Collins sit buckled side by side across the foreground left and center cabin couches, gazes fixed upward on cockpit dials while gripping harness straps under warm amber instrument light from the right.',
                };
              }
              if (ps.index === 3) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  focusId: 'neil_armstrong',
                  lighting: 'amber',
                  castIds: ['neil_armstrong', 'buzz_aldrin'],
                  locationId: 'lunar_module_interior',
                  visibleIds: ['lunar_module_eagle'],
                  showsKeyAction: true,
                  showsActors: true,
                  showsQuantityProxy: b.beatIndex === 1,
                  imagePrompt:
                    'Neil Armstrong stands in the left foreground and Buzz Aldrin leans beside him on the right inside the Lunar Module Eagle cockpit, eyes fixed on three glowing cockpit dial gauges while their gloved hands toggle switches under amber light from above.',
                };
              }
              if (ps.index === 4 || ps.index === 8) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  focusId: 'michael_collins',
                  lighting: 'amber',
                  castIds: ['michael_collins'],
                  locationId: 'command_module_interior',
                  visibleIds: ['command_module_columbia'],
                  showsKeyAction: true,
                  showsActors: true,
                  showsQuantityProxy: ps.index === 8 && b.beatIndex === 1,
                  imagePrompt:
                    'Michael Collins sits centered in the left midground inside the Command Module Columbia cabin, gaze steady on three glowing navigation dial gauges across the right bulkhead while one hand holds a checklist under soft amber light from the upper left.',
                };
              }
              if (ps.index === 9) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: b.beatIndex === 1 ? 'Medium Shot' : 'Wide Establishing',
                  cameraAngle: b.beatIndex === 1 ? 'eye-level' : 'high-angle',
                  cameraMovement: 'Static Crisp Frame',
                  view: b.beatIndex === 1 ? 'interior' : 'exterior',
                  focusId: b.beatIndex === 1 ? 'neil_armstrong' : 'command_module_columbia',
                  lighting: 'natural',
                  castIds: b.beatIndex === 1 ? ['neil_armstrong', 'buzz_aldrin', 'michael_collins'] : [],
                  locationId: 'pacific_ocean',
                  visibleIds: ['command_module_columbia'],
                  showsKeyAction: b.beatIndex === 2,
                  showsActors: b.beatIndex === 1,
                  imagePrompt:
                    b.beatIndex === 1
                      ? 'Neil Armstrong sits in the left foreground beside Buzz Aldrin and Michael Collins on the right inside the capsule cabin, all three unhelmeted faces looking forward with hands braced on couch rails as bright blue ocean daylight streams through the upper right porthole.'
                      : 'Command Module Columbia bobs steadily in the center midground on rolling deep blue Pacific Ocean waves, angled slightly toward the right horizon with crisp white foam rings under bright morning sunlight pouring from the upper left sky.',
                };
              }
              if (ps.index === 10) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Wide Establishing',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'exterior',
                  focusId: 'sea_of_tranquility',
                  lighting: 'natural',
                  castIds: [],
                  locationId: 'sea_of_tranquility',
                  visibleIds: [],
                  imagePrompt:
                    'The red, white, and blue United States flag stands planted upright in the center foreground slightly left of deep boot prints, facing rightward across the cratered Sea of Tranquility horizon beneath crisp black space as harsh sunlight shines from the upper left.',
                };
              }
              if (ps.index === 1) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: b.beatIndex === 3 ? 'Close-Up' : b.beatIndex === 1 ? 'Wide Establishing' : 'Medium Shot',
                  cameraAngle: b.beatIndex === 1 ? 'eye-level' : 'low-angle',
                  cameraMovement: 'Static Crisp Frame',
                  view: b.beatIndex === 3 ? 'detail' : 'exterior',
                  focusId: b.beatIndex === 3 ? 'neil_armstrong' : 'sea_of_tranquility',
                  lighting: 'natural',
                  castIds: [],
                  locationId: 'sea_of_tranquility',
                  visibleIds: [],
                  showsKeyAction: b.beatIndex === 3,
                  showsActors: b.beatIndex === 3,
                  imagePrompt:
                    b.beatIndex === 3
                      ? 'White pressurized astronaut boots press firmly in the lower center foreground slightly right, toes angled forward as the left sole imprints dusty grey regolith beside crisp dark geometric shadows cast by harsh white sunlight from the upper left.'
                      : 'The cratered Sea of Tranquility stretches across the midground from left to right horizon beneath an ink-black sky, angled ridges catching sharp highlights while long dark boulder shadows fall rightward under harsh white sunlight from the upper left.',
                };
              }
              const hasCrew = ps.index === 6 || ps.index === 7;
              return {
                beatIndex: b.beatIndex,
                shotType: b.beatIndex % 2 === 1 ? 'Wide Shot' : 'Medium Shot',
                cameraAngle: b.beatIndex % 2 === 1 ? 'eye-level' : 'low-angle',
                cameraMovement: 'Static Crisp Frame',
                view: 'exterior',
                focusId: hasCrew ? 'neil_armstrong' : 'lunar_module_eagle',
                lighting: 'natural',
                castIds: hasCrew ? ['neil_armstrong', 'buzz_aldrin'] : [],
                locationId: 'sea_of_tranquility',
                visibleIds: ps.index === 5 ? ['lunar_module_eagle'] : [],
                showsKeyAction: true,
                showsActors: true,
                imagePrompt: hasCrew
                  ? ps.index === 7
                    ? 'Neil Armstrong stands on the left midground beside Buzz Aldrin on the right, both astronauts facing toward the United States flag with gloved hands steadying the aluminum pole and soil scoop in crisp white sunlight falling from the upper left.'
                    : 'Neil Armstrong stands in the left foreground turning his helmet toward Buzz Aldrin in the right midground, boots planted firmly in grey lunar regolith with arms bent carefully for balance under harsh white sunlight streaming from the upper right.'
                  : 'Lunar Module Eagle settles onto the cratered Sea of Tranquility plain in the center midground slightly left, cockpit windows facing toward the right horizon with metallic gold foil legs braced against dusty grey dust while harsh sunlight streams from the upper left.',
              };
            }),
          }));
        payloadObj = { scenes: scenesPayload };
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const apolloResult = await executeDirectPipeline(
      {
        story: apolloStory,
        characterStyle: 'Low-polygon 1990s retro console 3D',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
        modelQuality: 'lite',
      },
      'AIzaSyMockApolloTestKey12345'
    );
    const apolloMd = generateProductionMarkdown(apolloResult, 'short', 'TikTok');
    const interiorBeats = apolloResult.scenes.flatMap((s) => s.beats).filter((b) => b.view === 'interior');
    const pacificBeats = apolloResult.scenes[8]?.beats || [];
    const scene2LiftoffOk = (apolloResult.scenes[1]?.beats || []).some(
      (b) => b.showsKeyAction && /\bliftoff\b/i.test(b.imagePrompt)
    );
    const scene9CrewOk = (apolloResult.scenes[8]?.beats || []).some(
      (b) => b.showsActors && /Neil Armstrong/i.test(b.imagePrompt) && /Buzz Aldrin/i.test(b.imagePrompt)
    );
    const scene10Ok = (apolloResult.scenes[9]?.beats || []).every(
      (b) => !/\b(?:compass|pencil|lunar map|display screen)\b/i.test(b.imagePrompt)
    );
    const remainingIssues = validateContinuityAndLedger(
      apolloResult.scenes,
      apolloNormalizedBible,
      'image'
    );

    assert(
      interiorBeats.every((b) => !/\bfour spindly legs\b/i.test(b.imagePrompt)) &&
        pacificBeats.every((b) => !/\b(?:star void|star points|earth sphere|glowing blue earth)\b/i.test(b.imagePrompt)) &&
        scene2LiftoffOk &&
        scene9CrewOk &&
        !apolloMd.includes('Low-angle · low-angle') &&
        scene10Ok &&
        !/\bmonochrome\b/i.test(apolloResult.styleProfile.colorPalette || '') &&
        remainingIssues.length === 0,
      'Apollo 11 E2E',
      'Passes all Apollo 11 checks: view locks, Pacific Ocean isolation, Scene 2 liftoff, Scene 9 crew, no Low-angle · low-angle, Scene 10 motifs, clean palette',
      JSON.stringify(remainingIssues)
    );
  } finally {
    globalThis.fetch = origFetchForApollo;
  }

  // ============================================================================
  // TEST SUITE 11: WWI PIGEON PART 9 (SPECIFICS, POSE-NEUTRAL LOCKS, STATE PROPAGATION)
  // ============================================================================
  console.log('--- Running Test Suite 11: WWI Pigeon Regression & Part 9 Verification ---');

  const wwiSentences = [
    'In October 1918, during World War I, nearly two hundred American soldiers were trapped behind enemy lines in France.',
    'Surrounded by German forces and running out of food and ammunition, their situation grew desperate.',
    'To make matters worse, their own artillery began firing on them by mistake.',
    'The soldiers had only one way to send a message: a homing pigeon named Cher Ami.',
    'Major Charles Whittlesey wrote a note explaining their exact location and begging the artillery to stop.',
    "He attached the note to the bird's leg and released it.",
    'German soldiers spotted Cher Ami and opened fire.',
    'The bird was shot in the chest and blinded in one eye, and one leg was nearly severed.',
    'Despite these severe injuries, Cher Ami flew twenty-five miles in twenty-five minutes.',
    'The message arrived safely, the shelling stopped, and 194 soldiers were rescued.',
    'France later awarded the brave bird the Croix de Guerre medal for its heroic service.',
  ];
  const wwiStory = wwiSentences.join(' ');

  // 11.1 Quantity cues (excluding dates) + Implied agents + Cause-before-effect detection
  const wwiPlan = planNarrationClips({
    story: wwiStory,
    characterStyle: 'Low-polygon PS1 3D graphics',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });
  const scene1Qty = wwiPlan.plannedScenes[0].quantityCues || [];
  const scene9Qty = wwiPlan.plannedScenes[8].quantityCues || [];
  const scene10Qty = wwiPlan.plannedScenes[9].quantityCues || [];
  const dateOnlyCheck = extractQuantityCuesAndAgents('In October 1918, France stood calm.');
  assert(
    scene1Qty.some((q) => /two\s+hundred/i.test(q)) &&
      scene9Qty.some((q) => /twenty[-\s]?five\s+miles/i.test(q)) &&
      scene9Qty.some((q) => /twenty[-\s]?five\s+minutes/i.test(q)) &&
      scene10Qty.some((q) => /194\s+soldiers/i.test(q)) &&
      dateOnlyCheck.quantityCues.length === 0 &&
      (wwiPlan.plannedScenes[2].impliedAgents || []).includes('artillery battery crew') &&
      Boolean(wwiPlan.plannedScenes[2].requiresCauseBeforeEffect) &&
      (wwiPlan.plannedScenes[9].impliedAgents || []).includes('relief troops') &&
      (wwiPlan.plannedScenes[9].impliedAgents || []).includes('receiving officer') &&
      (wwiPlan.plannedScenes[10].impliedAgents || []).includes('presenting officer'),
    'WWI Part 9',
    'Extracts visual quantity cues (excluding dates like October 1918) and implied agents + cause-before-effect'
  );

  // 11.2 Pose-neutral lock sanitizer strips verbs, -ing participles, placement, sky clauses, caps at 15 words
  const cleanedOfficerLock = sanitizePoseNeutralLock(
    'Low-poly officer in muddy olive-drab coat, Brodie helmet, and leather belt crouching in a dirt trench under an overcast sky',
    15
  );
  const cleanedPigeonLock = sanitizePoseNeutralLock(
    'Low-poly slate-gray homing pigeon with outstretched wings flying through smoky skies',
    15
  );
  const cleanedRifleLock = sanitizePoseNeutralLock(
    'Wooden-stocked bolt-action rifle held by a soldier along a muddy trench parapet',
    15
  );
  assert(
    !hasVerbEndingInIng(cleanedOfficerLock) &&
      !hasVerbEndingInIng(cleanedPigeonLock) &&
      !hasVerbEndingInIng(cleanedRifleLock) &&
      !/crouching|trench|overcast/i.test(cleanedOfficerLock) &&
      !/flying|smoky\s+skies/i.test(cleanedPigeonLock) &&
      !/held\s+by|parapet/i.test(cleanedRifleLock) &&
      cleanedOfficerLock.split(/\s+/).filter(Boolean).length <= 15 &&
      cleanedPigeonLock.split(/\s+/).filter(Boolean).length <= 15 &&
      cleanedRifleLock.split(/\s+/).filter(Boolean).length <= 15,
    'WWI Part 9',
    'sanitizePoseNeutralLock removes -ing verbs, placement phrases, sky weather clauses, and enforces <= 15 words'
  );

  // 11.3 ensureImpliedAgentsInBible adds missing implied agents & Cher Ami persistent wound timeline
  const rawWwiBible: StoryBible = {
    cast: [
      {
        id: 'major_charles_whittlesey',
        name: 'Major Charles Whittlesey',
        role: 'Commander of the trapped battalion',
        visualLock: 'Olive-drab WWI officer coat, round wire-rimmed glasses, Brodie helmet, Sam Browne belt, weathered face.',
        shortLock: 'olive-drab WWI officer coat, round wire-rimmed glasses, Brodie helmet, Sam Browne belt',
        exteriorLock: 'olive-drab WWI officer coat, round wire-rimmed glasses, Brodie helmet, Sam Browne belt',
        interiorLock: 'olive-drab WWI officer coat, round wire-rimmed glasses, Sam Browne belt',
        detailLock: 'round wire-rimmed glasses, weathered face, flat-brimmed Brodie helmet',
        signature: ['round wire-rimmed glasses', 'Sam Browne belt', 'Brodie helmet'],
        firstSceneIndex: 1,
      },
      {
        id: 'cher_ami',
        name: 'Cher Ami',
        role: 'Heroic homing pigeon',
        visualLock: 'Slate-gray homing pigeon with dark speckled head, white wingtips, thin red legs, brass capsule.',
        shortLock: 'slate-gray homing pigeon, dark speckled head, white wingtips, thin red legs',
        exteriorLock: 'slate-gray homing pigeon, dark speckled head, white wingtips, thin red legs',
        interiorLock: 'slate-gray homing pigeon, dark speckled head, white wingtips, brass leg capsule',
        detailLock: 'slate-gray plumage, dark speckled head, white wingtips, thin red legs, brass leg capsule',
        signature: ['white wingtips', 'dark speckled head', 'thin red legs', 'brass leg capsule'],
        firstSceneIndex: 4,
      },
      {
        id: 'american_soldiers',
        name: 'American Soldiers',
        role: 'Trapped infantrymen',
        visualLock: 'Muddy olive-drab wool tunics, steel Brodie helmets, wrapped wool puttees, scuffed dark boots.',
        shortLock: 'muddy olive-drab wool tunics, steel Brodie helmets, wrapped wool puttees',
        exteriorLock: 'muddy olive-drab wool tunics, steel Brodie helmets, wrapped wool puttees',
        detailLock: 'olive-drab wool sleeve cuffs and muddy leather gloves',
        signature: ['steel Brodie helmets', 'wrapped puttees'],
        firstSceneIndex: 1,
      },
      {
        id: 'german_soldiers',
        name: 'German Soldiers',
        role: 'Surrounding enemy forces',
        visualLock: 'Field-gray wool uniforms, coal-scuttle Stahlhelm helmets, black leather ammunition belts, dark boots.',
        shortLock: 'field-gray wool uniforms, coal-scuttle Stahlhelm helmets, leather belts',
        exteriorLock: 'field-gray wool uniforms, coal-scuttle Stahlhelm helmets, leather belts',
        detailLock: 'field-gray wool sleeves and black leather belts',
        signature: ['coal-scuttle Stahlhelm helmets', 'field-gray uniforms'],
        firstSceneIndex: 2,
      },
    ],
    props: [
      {
        id: 'bolt_action_rifle',
        name: 'Bolt Action Rifle',
        shortLock: 'walnut wooden stock, steel bolt handle, dark barrel, worn leather sling',
        detailLock: 'walnut wood grain stock, steel bolt handle, leather sling',
        firstSceneIndex: 1,
      },
      {
        id: 'message_note',
        name: 'Message Note',
        shortLock: 'small cream paper note with folded edges',
        detailLock: 'textured cream paper rectangle with dark smudged pencil lines',
        stateVariants: [
          { state: 'blank', lock: 'small crisp blank cream paper sheet with clean borders' },
          { state: 'written', lock: 'cream paper note with dark smudged handwritten pencil coordinates' },
          { state: 'in_capsule', lock: 'tiny rolled cream paper inside metallic brass leg capsule' },
        ],
        firstSceneIndex: 5,
      },
      {
        id: 'croix_de_guerre_medal',
        name: 'Croix De Guerre Medal',
        shortLock: 'bronze cross medal on green-and-red striped silk ribbon',
        detailLock: 'embossed bronze cross medal on green-and-red striped silk ribbon',
        stateVariants: [
          { state: 'on_chest', lock: 'bronze cross medal with green-and-red ribbon against slate-gray chest' },
        ],
        firstSceneIndex: 11,
      },
    ],
    motifs: ['Brodie helmet', 'brass message capsule', 'wooden crate'],
    locations: [
      {
        id: 'argonne_forest_trench',
        name: 'Argonne Forest Trench',
        visualLock: 'Muddy earthen trench walls with splintered tree stumps, sandbags, wooden duckboards, barbed wire.',
        exteriorLock: 'muddy earthen trench, splintered tree stumps, sandbags, tangled barbed wire',
        lightingVariants: [
          { lighting: 'overcast', lock: 'muddy earthen trench, sandbags, tangled barbed wire under muted gray sky' },
          { lighting: 'clearing', lock: 'muddy earthen trench, wooden duckboards, parted clouds with pale golden beams' },
        ],
      },
      {
        id: 'artillery_position',
        name: 'Artillery Position',
        visualLock: 'Sandbagged Allied gun pit with olive-drab howitzer cannon and stacked brass shells.',
        exteriorLock: 'sandbagged gun pit, olive-drab howitzer cannon, stacked brass shell casings',
      },
      {
        id: 'surrounding_forest_ridge',
        name: 'Surrounding Forest Ridge',
        visualLock: 'Wooded ridge with dark pine trees, mossy boulders, shallow dirt foxholes.',
        exteriorLock: 'wooded ridge, dark pine trees, mossy boulders, shallow foxholes',
      },
      {
        id: 'smoky_argonne_sky',
        name: 'Smoky Argonne Sky',
        visualLock: 'Muted slate cloud banks, drifting gray smoke plumes, distant treetops.',
        exteriorLock: 'muted slate cloud layers, gray smoke plumes, distant pine treetops',
        lightingVariants: [
          { lighting: 'clearing', lock: 'parting pale clouds, thinning gray haze, bright golden horizon light' },
        ],
      },
      {
        id: 'allied_command_post',
        name: 'Allied Command Post',
        visualLock: 'Olive-drab canvas command tents, wooden supply crates, steel radio mast, muddy ground.',
        exteriorLock: 'olive-drab canvas tents, stacked wooden supply crates, tall radio antenna',
      },
      {
        id: 'french_ceremony_courtyard',
        name: 'French Ceremony Courtyard',
        visualLock: 'Cobblestone courtyard, pale limestone facades, French tricolor flags in warm sunlight.',
        exteriorLock: 'cobblestone courtyard, limestone building walls, French tricolor flags',
        lightingVariants: [
          { lighting: 'golden', lock: 'sunlit cobblestone courtyard, limestone walls, French tricolor flags, warm gold glow' },
        ],
      },
    ],
    paletteAccents: [
      { element: 'American uniforms', colors: 'olive-drab, earthy brown, muted khaki' },
      { element: 'German uniforms', colors: 'field-gray, charcoal' },
      { element: 'Artillery flashes', colors: 'bright amber, thermal orange, soot gray' },
      { element: 'Cher Ami', colors: 'slate-gray, white, crimson, red' },
      { element: 'Croix de Guerre medal', colors: 'warm bronze, forest green, crimson red, blue' },
    ],
    colorScript: [
      { sceneIndex: 1, palette: 'olive-drab, brown, slate gray', lightHue: 'overcast gray daylight', forbiddenHues: ['golden', 'crimson'] },
      { sceneIndex: 8, palette: 'slate gray, crimson, thermal orange', lightHue: 'amber gunfire flashes', forbiddenHues: ['golden'] },
      { sceneIndex: 10, palette: 'olive-drab, cream, warm gold', lightHue: 'clearing daylight', forbiddenHues: [] },
      { sceneIndex: 11, palette: 'warm bronze, forest green, red, gold', lightHue: 'golden sunlight', forbiddenHues: [] },
    ],
    events: ['Battalion trapped', 'Friendly artillery fires', 'Cher Ami dispatched', 'Cher Ami wounded in flight', 'Message delivered and battalion rescued', 'Medal ceremony'],
    withheld: ['Rescued soldiers before Scene 10', 'Medal before Scene 11'],
    forbidden: ['pedestal', 'display stand', 'purple'],
    worldStyle: 'Low-polygon PS1-era 3D graphics with crisp pixelated textures and flat-shaded facets',
    styleTag: 'Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood',
    colorPalette: 'Earthy browns, olive-drab, field-gray, slate gray, amber orange, crimson, bronze, green, red, blue',
    lighting: 'Overcast battlefield daylight with amber artillery flashes, clearing to warm golden sunlight',
    era: 'October 1918, World War I',
    styleFamily: 'stylized_3d',
    assumptions: [],
  };

  const wwiFullBible = ensureImpliedAgentsInBible(rawWwiBible, wwiPlan.plannedScenes);
  const wwiCastIds = new Set(wwiFullBible.cast.map((c) => c.id));
  assert(
    wwiCastIds.has('artillery_battery_crew') &&
      wwiCastIds.has('relief_troops') &&
      wwiCastIds.has('presenting_officer') &&
      wwiCastIds.has('receiving_officer') &&
      (wwiFullBible.stateTimeline || []).some(
        (st) =>
          st.castId === 'cher_ami' &&
          st.fromSceneIndex === 8 &&
          st.visibleMarkers.some((m) => /crimson/i.test(m)) &&
          st.visibleMarkers.some((m) => /eye/i.test(m))
      ),
    'WWI Part 9',
    'ensureImpliedAgentsInBible adds artillery crew, relief troops, presenting & receiving officers, and Cher Ami wound timeline'
  );

  // 11.4 Focus-aware entity lock, Whittlesey signature glasses, state-aware variants (crate note, medal on chest, golden daylight)
  const whittleseyFaceBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'detail',
      focusId: 'major_charles_whittlesey',
      lighting: 'overcast',
      castIds: ['major_charles_whittlesey'],
      locationId: 'argonne_forest_trench',
      imagePrompt:
        'Major Charles Whittlesey fills the center foreground slightly left inside the damp trench, round eyes staring downward through his lenses as gloved fingers fold the note under pale overcast light from above.',
    },
    { beatIndex: 4, textSpan: 'and begging the artillery to stop.', estimatedSeconds: 2.6 },
    wwiFullBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5 }
  );
  const cherAmiCloseBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'detail',
      focusId: 'cher_ami',
      lighting: 'overcast',
      castIds: ['cher_ami', 'major_charles_whittlesey'],
      locationId: 'argonne_forest_trench',
      imagePrompt:
        'Cher Ami occupies the center foreground facing left, slate-gray chest feathers ruffling softly while dark eyes watch Whittlesey hands steadying its perch beneath muted overcast light from upper left.',
    },
    { beatIndex: 4, textSpan: 'named Cher Ami.', estimatedSeconds: 1.3 },
    wwiFullBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 4 }
  );
  const crateNoteBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      focusId: 'major_charles_whittlesey',
      lighting: 'overcast',
      castIds: ['major_charles_whittlesey'],
      visibleIds: ['message_note'],
      states: ['note:blank'],
      locationId: 'argonne_forest_trench',
      imagePrompt:
        'Major Charles Whittlesey crouches in the left midground beside a wooden crate, leaning forward with pencil poised over the blank cream paper sheet as gray daylight filters from the upper right.',
    },
    { beatIndex: 1, textSpan: 'Major Charles Whittlesey', estimatedSeconds: 1.3 },
    wwiFullBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5 }
  );
  const medalCeremonyBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      focusId: 'cher_ami',
      lighting: 'golden',
      castIds: ['cher_ami', 'presenting_officer'],
      visibleIds: ['croix_de_guerre_medal'],
      states: ['medal:on_chest'],
      locationId: 'french_ceremony_courtyard',
      imagePrompt:
        'Cher Ami stands tall on a low limestone block in the right foreground facing left as the presenting officer pins the bronze medal onto its crimson-stained chest under warm golden sunlight from the upper right.',
    },
    { beatIndex: 3, textSpan: 'the Croix de Guerre medal', estimatedSeconds: 2.1 },
    wwiFullBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 11 }
  );

  assert(
    /round wire-rimmed glasses/i.test(whittleseyFaceBeat.imagePrompt) &&
      !/gloved hands|sleeve cuffs/i.test(cherAmiCloseBeat.imagePrompt) &&
      /white wingtips|dark speckled head|chest feathers|plumage/i.test(cherAmiCloseBeat.imagePrompt) &&
      !/tucked inside|capsule/i.test(crateNoteBeat.imagePrompt) &&
      !/display stand/i.test(medalCeremonyBeat.imagePrompt) &&
      !/overcast/i.test(medalCeremonyBeat.imagePrompt) &&
      /crimson|eye|limp|injured leg/i.test(medalCeremonyBeat.imagePrompt),
    'WWI Part 9',
    'Applies Whittlesey glasses signature, blocks gloved hands from Cher Ami close-ups, uses state-aware note/medal/lighting variants, and carries persistent Cher Ami wound markers'
  );

  // 11.5 Validator detects every broken WWI storyboard pattern from attachment
  const brokenWwiScenes: Scene[] = [
    {
      index: 3,
      narratorLine: wwiSentences[2],
      estimatedSeconds: 5.5,
      keyAction: 'firing',
      keyActors: ['American Soldiers', 'Artillery Battery Crew'],
      impliedAgents: ['artillery battery crew'],
      beats: [
        {
          beatIndex: 1,
          textSpan: 'To make matters worse,',
          shotType: 'Wide Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          castIds: ['american_soldiers'],
          locationId: 'argonne_forest_trench',
          showsKeyAction: true,
          showsActors: true,
          imagePrompt:
            'Wide Shot, low-angle, American soldiers look up as a steel shell streaks downward. Details: Bolt Action Rifle: Wooden-stocked bolt-action rifle held by a soldier along a muddy trench parapet. Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
    {
      index: 4,
      narratorLine: wwiSentences[3],
      estimatedSeconds: 6.9,
      beats: [
        {
          beatIndex: 4,
          textSpan: 'named Cher Ami.',
          shotType: 'Close-Up',
          cameraAngle: 'eye-level',
          view: 'detail',
          focusId: 'cher_ami',
          castIds: ['cher_ami'],
          locationId: 'argonne_forest_trench',
          imagePrompt:
            'Close-Up, eye-level, Cher Ami rests calmly in gloved hands. Details: Cher Ami: gloved hands and sleeve cuffs. Major Charles Whittlesey: Pixelated low-poly gloved hands. Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 1.3,
        },
      ],
    },
    {
      index: 5,
      narratorLine: wwiSentences[4],
      estimatedSeconds: 6.9,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Major Charles Whittlesey',
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          castIds: ['major_charles_whittlesey'],
          locationId: 'argonne_forest_trench',
          imagePrompt:
            'Medium Shot, eye-level, Major Charles Whittlesey writes a note on a wooden crate in the trench. Details: Major Charles Whittlesey: olive-drab coat crouching in mud. Message Note: Tiny rolled cream paper note tucked inside a metallic brass capsule on leg. Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 1.3,
        },
      ],
    },
    {
      index: 9,
      narratorLine: wwiSentences[8],
      estimatedSeconds: 5.1,
      quantityCues: ['twenty-five miles', 'twenty-five minutes'],
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Despite these severe injuries,',
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          castIds: ['cher_ami'],
          locationId: 'smoky_argonne_sky',
          showsQuantityProxy: false,
          imagePrompt:
            'Medium Shot, low-angle, Cher Ami glides steadily through smoky clouds in the sky. Details: Cher Ami: Low-poly slate-gray homing pigeon with outstretched wings flying through smoky skies. Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 1.7,
        },
      ],
    },
    {
      index: 11,
      narratorLine: wwiSentences[10],
      estimatedSeconds: 6.4,
      impliedAgents: ['presenting officer'],
      beats: [
        {
          beatIndex: 3,
          textSpan: 'the Croix de Guerre medal',
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          lighting: 'golden',
          castIds: ['cher_ami'],
          locationId: 'french_ceremony_courtyard',
          imagePrompt:
            'Medium Shot, eye-level, Cher Ami stands on the sunlit cobblestone pedestal wearing the bronze medal on chest. Details: Croix De Guerre Medal: Bronze medal pinned to a small wooden display stand. Argonne Forest Trench: muddy trench under an overcast sky. Low-poly PS1 3D graphics, crisp pixelated textures, retro console mood. Vertical 9:16 portrait composition. --ar 9:16',
          estimatedSeconds: 2.1,
        },
      ],
    },
  ];
  const brokenWwiIssues = validateContinuityAndLedger(brokenWwiScenes, wwiFullBible, 'image');
  const brokenWwiCodes = new Set(brokenWwiIssues.map((i) => i.code));
  assert(
    brokenWwiCodes.has('body_too_short') &&
      brokenWwiCodes.has('details_too_long') &&
      brokenWwiCodes.has('pose_or_verb_in_lock') &&
      brokenWwiCodes.has('wrong_entity_detail_lock') &&
      brokenWwiCodes.has('missing_signature_feature') &&
      brokenWwiCodes.has('state_variant_mismatch') &&
      brokenWwiCodes.has('missing_persistent_state') &&
      brokenWwiCodes.has('missing_cause_or_agent') &&
      brokenWwiCodes.has('unapproved_invented_prop') &&
      brokenWwiCodes.has('missing_quantity_proxy'),
    'WWI Part 9',
    'Flags all 10 Part 9 defect codes across the broken WWI storyboard fixture',
    `Missing codes from: ${Array.from(brokenWwiCodes).join(', ')}`
  );

  // 11.6 Full mocked WWI Cher Ami E2E pipeline run + prompt-level quality & continuity checks
  const origFetchForWwi = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || '');
      let payloadObj: any = {};
      if (bodyStr.includes('Produce the JSON Story Bible')) {
        payloadObj = rawWwiBible;
      } else {
        const scenesPayload = wwiPlan.plannedScenes
          .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
          .map((ps) => {
            const totalBeats = ps.beats.length;
            return {
              sceneIndex: ps.index,
              effectLevel: ps.index === 3 || ps.index === 7 || ps.index === 8 ? 2 : 1,
              beats: ps.beats.map((b, idx) => {
                const isOdd = idx % 2 === 0;
                const shotType =
                  idx === 0 && totalBeats > 1
                    ? 'Wide Establishing'
                    : idx === totalBeats - 1 && totalBeats > 2
                      ? 'Close-Up'
                      : isOdd
                        ? 'Medium Shot'
                        : 'Wide Shot';
                const cameraAngle =
                  idx % 3 === 0 ? 'eye-level' : idx % 3 === 1 ? 'low-angle' : 'high-angle';

                if (ps.index === 1) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: shotType === 'Close-Up' ? 'detail' : 'exterior',
                    focusId: shotType === 'Close-Up' ? 'bolt_action_rifle' : 'american_soldiers',
                    lighting: 'overcast',
                    castIds: shotType === 'Close-Up' ? ['american_soldiers'] : ['major_charles_whittlesey', 'american_soldiers'],
                    locationId: 'argonne_forest_trench',
                    visibleIds: ['bolt_action_rifle'],
                    showsKeyAction: idx === 0,
                    showsActors: true,
                    showsQuantityProxy: idx === 0,
                    imagePrompt:
                      shotType === 'Close-Up'
                        ? 'Muddy gloved hands grip a walnut-stocked bolt-action rifle resting on wet sandbags in the center foreground slightly left, wrist bent and barrel angled toward the upper right as pale gray daylight highlights the steel bolt handle and damp canvas sling.'
                        : 'Major Charles Whittlesey stands on the left midground beside crowded rows of trapped American soldiers stretching shoulder-to-shoulder along the muddy trench wall to the right, gazes fixed upward toward splintered treetops while clutching rifles under flat overcast gray light from above.',
                  };
                }
                if (ps.index === 2) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: shotType === 'Close-Up' ? 'detail' : 'exterior',
                    focusId: shotType === 'Close-Up' ? 'american_soldiers' : 'german_soldiers',
                    lighting: 'overcast',
                    castIds: shotType === 'Close-Up' ? ['american_soldiers'] : ['german_soldiers'],
                    locationId: shotType === 'Close-Up' ? 'argonne_forest_trench' : 'surrounding_forest_ridge',
                    visibleIds: shotType === 'Close-Up' ? [] : ['bolt_action_rifle'],
                    showsKeyAction: idx === 0,
                    showsActors: true,
                    imagePrompt:
                      shotType === 'Close-Up'
                        ? 'Muddy leather boots and wrapped puttees rest in the left foreground beside open empty ration tins and sparse brass cartridges on wet duckboards, toes angled rightward as cool gray overcast light from the upper left catches scratched tin rims.'
                        : 'German soldiers crouch across the mossy forest ridge from left midground to right background behind dark pine trunks, gazes squinting down rifle sights toward the valley while arms brace walnut rifle stocks under muted overcast gray sky from above.',
                  };
                }
                if (ps.index === 3) {
                  // Cause BEFORE effect: Beat 1 shows artillery battery firing; later beats show trench impact
                  const isCauseBeat = idx === 0;
                  return {
                    beatIndex: b.beatIndex,
                    shotType: isCauseBeat ? 'Medium Shot' : idx === 1 ? 'Wide Shot' : 'Close-Up',
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: idx === 2 ? 'detail' : 'exterior',
                    focusId: isCauseBeat ? 'artillery_battery_crew' : 'american_soldiers',
                    lighting: isCauseBeat ? 'amber' : 'overcast',
                    castIds: isCauseBeat ? ['artillery_battery_crew'] : ['american_soldiers'],
                    locationId: isCauseBeat ? 'artillery_position' : 'argonne_forest_trench',
                    visibleIds: ['bolt_action_rifle'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: isCauseBeat
                      ? 'An artillery battery crew braces in the left foreground beside an olive-drab howitzer cannon aimed right, gazes angled forward as gunners yank the lanyard and orange muzzle flash lights the gun pit from the muzzle on the right.'
                      : idx === 2
                        ? 'Muddy trench duckboards and rusted shell fragments rest in the lower center foreground under heavy smoke, while American soldiers crouch tightly against wet earthen walls with anxious gazes directed toward the sky under overcast daylight from above.'
                        : 'American soldiers press low along muddy trench duckboards across the midground from left to right, faces shielded behind lifted arms while steel shells strike distant ridge earth and bright amber sparks scatter under smoky gray sky from above.',
                  };
                }
                if (ps.index === 4) {
                  const isDetail = shotType === 'Close-Up';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: isDetail ? 'detail' : 'exterior',
                    focusId: isDetail ? 'cher_ami' : 'major_charles_whittlesey',
                    lighting: 'overcast',
                    castIds: isDetail ? ['cher_ami'] : ['major_charles_whittlesey', 'cher_ami'],
                    locationId: 'argonne_forest_trench',
                    visibleIds: [],
                    showsKeyAction: idx === totalBeats - 1,
                    showsActors: true,
                    imagePrompt: isDetail
                      ? 'Cher Ami perches in the center foreground slightly right, dark speckled head tilted left with sharp dark eyes meeting the camera as slate-gray chest feathers settle above thin red legs under cool overcast daylight from the upper left.'
                      : 'Major Charles Whittlesey kneels in the left midground beside a wicker pigeon carrier on a wooden crate to the right, eyes fixed through round wire-rimmed glasses while both hands lift Cher Ami carefully under pale gray sky from above.',
                  };
                }
                if (ps.index === 5) {
                  const isBlankFirst = idx === 0;
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: shotType === 'Close-Up' ? 'detail' : 'exterior',
                    focusId: shotType === 'Close-Up' ? 'message_note' : 'major_charles_whittlesey',
                    lighting: 'overcast',
                    castIds: shotType === 'Close-Up' ? [] : ['major_charles_whittlesey'],
                    locationId: 'argonne_forest_trench',
                    visibleIds: ['message_note'],
                    states: [isBlankFirst ? 'note:blank' : 'note:written'],
                    showsKeyAction: idx >= 1,
                    showsActors: idx === 0,
                    imagePrompt:
                      shotType === 'Close-Up'
                        ? 'A small cream paper note rests flat in the center foreground slightly left across rough crate wood, angled diagonally as dark pencil coordinates cross the sheet while pale gray daylight falls evenly from the upper left corner.'
                        : 'Major Charles Whittlesey hunches in the left midground beside a muddy supply crate, round wire-rimmed glasses angled down toward the cream paper note as his right hand grips a stubby pencil under cool overcast daylight from the upper right.',
                  };
                }
                if (ps.index === 6) {
                  const isLegCapsuleDetail = idx === 0;
                  return {
                    beatIndex: b.beatIndex,
                    shotType: isLegCapsuleDetail ? 'Close-Up' : idx === 1 ? 'Medium Shot' : 'Wide Shot',
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: isLegCapsuleDetail ? 'detail' : 'exterior',
                    focusId: isLegCapsuleDetail ? 'cher_ami' : 'major_charles_whittlesey',
                    lighting: 'overcast',
                    castIds: isLegCapsuleDetail ? ['cher_ami'] : ['major_charles_whittlesey', 'cher_ami'],
                    locationId: 'argonne_forest_trench',
                    visibleIds: ['message_note'],
                    states: ['note:in_capsule'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: isLegCapsuleDetail
                      ? 'Cher Ami rests calmly in the center foreground facing right while the tiny brass leg capsule clasps shut around the rolled cream note on its thin red leg, bright metallic cylinder gleaming softly under cool gray light from the upper left.'
                      : 'Major Charles Whittlesey stands tall in the left foreground beside the muddy parapet, raising both open hands skyward as his upward gaze follows Cher Ami climbing toward the smoky sky on the right under diffuse gray daylight from above.',
                  };
                }
                if (ps.index === 7) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: 'exterior',
                    focusId: 'german_soldiers',
                    lighting: idx === totalBeats - 1 ? 'amber' : 'overcast',
                    castIds: ['german_soldiers', 'cher_ami'],
                    locationId: 'surrounding_forest_ridge',
                    visibleIds: ['bolt_action_rifle'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'German soldiers stand clustered across the left midground ridge, helmets tilted upward as their eyes track Cher Ami soaring across the upper right background sky while rifle barrels aim high and amber muzzle sparks flash against pine shadows from the left.',
                  };
                }
                if (ps.index === 8) {
                  const isBeforeStrike = idx === 0;
                  const isEyeClose = idx === 2;
                  const isLegClose = idx === 3;
                  const bodyText = isBeforeStrike
                    ? 'Cher Ami flies centered in the left midground across drifting gray smoke clouds, slate-gray wings spread wide and dark head pointed rightward as pale overcast light breaks dimly from the upper right above shattered forest treetops.'
                    : isEyeClose
                      ? 'One dark eye on Cher Ami squeezes tightly shut in the center foreground facing left beside a dark crimson stain across its speckled head, feathers ruffled by harsh wind under dim amber light flaring from the right.'
                      : isLegClose
                        ? 'Cher Ami hangs in the center foreground slightly left facing right with its limp injured leg dangling below crimson-stained tail feathers, the tiny brass capsule still clasped fast while cool smoky daylight falls from the upper left.'
                        : 'Cher Ami pitches leftward in the center foreground facing toward the far horizon across smoky air, slate-gray chest stained deep crimson with one eye squeezed shut and limp injured leg tucked tight as wings beat strongly under gray daylight from above.';
                  return {
                    beatIndex: b.beatIndex,
                    shotType: isEyeClose ? 'Extreme Close-Up' : isLegClose ? 'Close-Up' : shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: isEyeClose || isLegClose ? 'detail' : 'exterior',
                    focusId: 'cher_ami',
                    lighting: isBeforeStrike ? 'overcast' : 'amber',
                    castIds: ['cher_ami'],
                    locationId: 'smoky_argonne_sky',
                    visibleIds: [],
                    showsKeyAction: !isBeforeStrike,
                    showsActors: true,
                    imagePrompt: bodyText,
                  };
                }
                if (ps.index === 9) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: 'exterior',
                    focusId: 'cher_ami',
                    lighting: 'clearing',
                    castIds: ['cher_ami'],
                    locationId: 'smoky_argonne_sky',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    showsQuantityProxy: idx === 1,
                    imagePrompt:
                      'Cher Ami glides steadily from left foreground with head pointed toward the far right horizon high above three distinct landscape zones of ridge, shattered canopy, and winding valley below, crimson-stained chest catching shifting sun angle and shadow length under parting daylight from upper right.',
                  };
                }
                if (ps.index === 10) {
                  const isArrivalBeat = idx === 0;
                  const isQuietBeat = idx === 1;
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: 'exterior',
                    focusId: isArrivalBeat ? 'cher_ami' : 'relief_troops',
                    lighting: 'clearing',
                    castIds: isArrivalBeat
                      ? ['cher_ami', 'receiving_officer']
                      : isQuietBeat
                        ? ['american_soldiers']
                        : ['relief_troops', 'american_soldiers'],
                    locationId: isArrivalBeat ? 'allied_command_post' : 'argonne_forest_trench',
                    visibleIds: isArrivalBeat ? ['message_note'] : [],
                    states: isArrivalBeat ? ['note:in_capsule'] : [],
                    showsKeyAction: true,
                    showsActors: true,
                    showsQuantityProxy: idx === totalBeats - 1,
                    imagePrompt: isArrivalBeat
                      ? 'Cher Ami perches on a wooden crate in the right foreground beside canvas tents as a receiving officer kneels on the left, gaze focused intently on unclasping the brass capsule from its injured leg under pale clearing daylight from the upper right.'
                      : isQuietBeat
                        ? 'American soldiers rise slowly in the center midground from quiet trench walls on the left toward clear treetops on the right, muddy faces lifting skyward as thinning smoke clears under warm beams of daylight from the upper right.'
                        : 'Relief troops in clean khaki uniforms stride into the trench from the left foreground with gazes fixed on long packed rows of rescued American soldiers climbing up to the right, arms supporting weary shoulders under warm clearing daylight from above.',
                  };
                }
                // Scene 11: Ceremony courtyard, golden sunlight, presenting officer, medal on chest, NO pedestal
                return {
                  beatIndex: b.beatIndex,
                  shotType,
                  cameraAngle,
                  cameraMovement: 'Static Crisp Frame',
                  view: 'exterior',
                  focusId: 'cher_ami',
                  lighting: 'golden',
                  castIds: ['cher_ami', 'presenting_officer'],
                  locationId: 'french_ceremony_courtyard',
                  visibleIds: ['croix_de_guerre_medal'],
                  states: ['medal:on_chest'],
                  showsKeyAction: idx >= 1,
                  showsActors: true,
                  imagePrompt:
                    'A presenting officer stands in the left midground beside fluttering French tricolor flags in the sunlit courtyard, gaze fixed downward while leaning with extended hands to pin the bronze Croix De Guerre medal onto Cher Ami in the right foreground with crimson chest stain under warm golden sunlight from the upper right.',
                };
              }),
            };
          });
        payloadObj = { scenes: scenesPayload };
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const wwiResult = await executeDirectPipeline(
      {
        story: wwiStory,
        characterStyle: 'Low-polygon PS1 3D graphics',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
        modelQuality: 'lite',
      },
      'AIzaSyMockWwiTestKey12345'
    );

    const generatedWwiBible = wwiResult.storyBible || wwiFullBible;
    const wwiIssues = validateContinuityAndLedger(wwiResult.scenes, generatedWwiBible, 'image');
    const allWwiBeats = wwiResult.scenes.flatMap((s) => s.beats);

    let badBodyDebug = '';
    const bodyAndDetailsOk = allWwiBeats.every((b) => {
      const tagEsc = generatedWwiBible.styleTag?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') || '';
      const noTail = b.imagePrompt
        .replace(/\bVertical\s+9:16\s+portrait\s+composition\.\s*--ar\s+9:16$/i, '')
        .trim()
        .replace(new RegExp(`[,\\s.]*${tagEsc}[.]*$`, 'i'), '')
        .trim();
      const parts = noTail.split(/\bDetails:\s*/i);
      const bodyOnly = (parts[0] || '')
        .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
        .trim();
      const wordCount = bodyOnly.split(/\s+/).filter(Boolean).length;
      const detailsSeg = parts[1] ? `Details: ${parts[1]}` : '';
      const detailsRatio = detailsSeg ? detailsSeg.length / b.imagePrompt.length : 0;
      const lockValues = (parts[1] || '')
        .split(/\.\s+(?=[A-Z0-9])/)
        .map((s) => (s.includes(':') ? s.slice(s.indexOf(':') + 1).trim() : s))
        .filter(Boolean);
      const locksIngClean = lockValues.every((lv) => !hasVerbEndingInIng(lv));
      const ok = wordCount >= 35 && detailsRatio < 0.35 && locksIngClean;
      if (!ok && !badBodyDebug) {
        badBodyDebug = `beat=${b.beatIndex}(${b.textSpan}): wc=${wordCount}, ratio=${detailsRatio.toFixed(2)}, ing=${!locksIngClean}, details="${detailsSeg}"`;
      }
      return ok;
    });

    const whittleseyBeatsOk = allWwiBeats
      .filter((b) => (b.castIds || []).includes('major_charles_whittlesey') && b.view !== 'detail')
      .every((b) => /round wire-rimmed glasses/i.test(b.imagePrompt));

    let badCherDebug = '';
    const cherAmiHeadOrBodyBeatsOk = allWwiBeats
      .filter((b) => (b.castIds || []).includes('cher_ami') && !/\b(?:leg|capsule)\b/i.test(b.imagePrompt.split(/\bDetails:/i)[0] || ''))
      .every((b) => {
        const ok = /white wingtips|dark speckled head/i.test(b.imagePrompt);
        if (!ok && !badCherDebug) {
          badCherDebug = `beat=${b.beatIndex}(${b.textSpan}): "${b.imagePrompt}"`;
        }
        return ok;
      });

    const cherAmiNoGlovesOk = allWwiBeats
      .filter((b) => b.focusId === 'cher_ami')
      .every((b) => !/Details:[^.]*\bCher Ami:[^.]*\b(?:gloved hands|sleeve cuffs)/i.test(b.imagePrompt));

    const goldenNoOvercastOk = allWwiBeats
      .filter((b) => b.lighting === 'golden' || b.lighting === 'clearing')
      .every((b) => !/\bovercast\b/i.test(b.imagePrompt));

    const cherAmiWoundPersistentOk = wwiResult.scenes
      .filter((s) => s.index >= 8)
      .flatMap((s) => s.beats.map((b) => ({ sceneIndex: s.index, b })))
      .filter(({ sceneIndex, b }) => (sceneIndex > 8 || b.beatIndex >= 2) && (b.castIds || []).includes('cher_ami'))
      .every(({ b }) => /crimson|eye\s+(?:shut|squeezes)|injured\s+leg|limp/i.test(b.imagePrompt));

    const scene3Beats = wwiResult.scenes[2]?.beats || [];
    const batteryIdx = scene3Beats.findIndex((b) => /\bartillery\s+battery/i.test(b.imagePrompt));
    const impactIdx = scene3Beats.findIndex((b) => /\bshells?\s+strike|amber\s+sparks/i.test(b.imagePrompt));
    const scene3CauseBeforeEffectOk = batteryIdx !== -1 && (impactIdx === -1 || batteryIdx < impactIdx);

    const scene10PromptAll = (wwiResult.scenes[9]?.beats || []).map((b) => b.imagePrompt).join(' ');
    const scene11PromptAll = (wwiResult.scenes[10]?.beats || []).map((b) => b.imagePrompt).join(' ');

    assert(
      wwiIssues.length === 0 &&
        bodyAndDetailsOk &&
        whittleseyBeatsOk &&
        cherAmiHeadOrBodyBeatsOk &&
        cherAmiNoGlovesOk &&
        goldenNoOvercastOk &&
        cherAmiWoundPersistentOk &&
        scene3CauseBeforeEffectOk &&
        /relief\s+troops/i.test(scene10PromptAll) &&
        /receiving\s+officer/i.test(scene10PromptAll) &&
        /presenting\s+officer/i.test(scene11PromptAll) &&
        !/\bpedestal\b/i.test(scene11PromptAll),
      'WWI Part 9 E2E',
      'Passes all WWI Cher Ami E2E checks: 35+ word bodies, <35% Details, zero -ing locks, signature glasses/wingtips, pose-neutral/state-aware variants, persistent wounds, artillery cause-before-effect, relief/receiving/presenting officers, and zero pedestal',
      `Issues: ${JSON.stringify(wwiIssues)} | flags: body=${bodyAndDetailsOk} (${badBodyDebug}), whittlesey=${whittleseyBeatsOk}, cherSig=${cherAmiHeadOrBodyBeatsOk} (${badCherDebug}), noGlove=${cherAmiNoGlovesOk}, noOvercast=${goldenNoOvercastOk}, wound=${cherAmiWoundPersistentOk}, s3=${scene3CauseBeforeEffectOk}`
    );
  } finally {
    globalThis.fetch = origFetchForWwi;
  }

  // ============================================================================
  // 13. SINGLE-MODEL PIPELINE, LEDGER, SLOT COMPILER & INLINE SELF-HEALING GATE
  // ============================================================================
  console.log('--- Running Test Suite 13: Single-Model Pipeline, Ledger & Inline Repair ---');

  {
    assert(
      resolveThinkingLevelForModel('gemini-3.8-flash', 'minimal') === 'minimal' &&
        resolveThinkingLevelForModel('gemini-4-hydrogen', 'minimal') === 'low',
      'Gemini API',
      'Applies model-specific thinking level constraints cleanly'
    );

    const origFetchAssistantSingle = globalThis.fetch;
    const assistantSingleModelsHit: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):generateContent/);
        const model = m ? m[1] : 'unknown';
        assistantSingleModelsHit.push(model);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: `Handled cleanly by ${model}.` }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const reply = await sendChatMessage(
        [],
        'Tighten Scene 1 pacing.',
        'AIzaSyTestSingleAssistant123',
        'flash35lite'
      );
      assert(
        reply.includes('gemini-3.5-flash-lite') &&
          JSON.stringify(assistantSingleModelsHit) === JSON.stringify(['gemini-3.5-flash-lite']),
        'Single-Model Assistant',
        'Calls the selected single Gemini model directly for assistant chat'
      );
    } finally {
      globalThis.fetch = origFetchAssistantSingle;
    }

    // Flow I2V Start Frame continuity audit & repair with single selected model
    const origFetchI2V = globalThis.fetch;
    let i2vRepairModelHit = '';
    const i2vModelsHit: string[] = [];
    try {
      const i2vBible: StoryBible = {
        cast: [
          {
            id: 'maya',
            name: 'Maya',
            role: 'Explorer',
            visualLock: 'Young woman with braided dark hair and olive canvas jacket.',
            shortLock: 'young woman, braided dark hair, olive canvas jacket',
            detailLock: 'braided dark hair, olive sleeve cuff',
            signature: ['braided dark hair', 'olive canvas jacket'],
          },
        ],
        props: [
          {
            id: 'brass_compass',
            name: 'Brass Compass',
            shortLock: 'antique tarnished brass pocket compass with glass lid',
            detailLock: 'tarnished brass bezel and blued steel needle',
          },
        ],
        motifs: ['compass needle'],
        locations: [
          {
            id: 'attic_room',
            name: 'Attic Room',
            visualLock: 'Dusty timber attic rafters, tall arched window, stacked wooden trunks.',
            interiorLock: 'dusty timber attic rafters, arched window, wooden trunks',
          },
        ],
        paletteAccents: [{ element: 'Jacket', colors: 'olive green' }],
        colorScript: [],
        events: ['Maya inspects compass'],
        withheld: [],
        forbidden: [],
        worldStyle: '35mm editorial storybook photography with crisp film grain',
        styleTag: '35mm editorial photography, crisp film grain',
        colorPalette: 'Warm amber, olive green, dusty brown',
        lighting: 'Warm golden window beams',
        era: 'Timeless coastal town',
        styleFamily: 'photoreal',
        assumptions: [],
      };

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):(?:streamG|g)enerateContent/);
        const model = m ? m[1] : 'unknown';
        i2vModelsHit.push(model);
        const bodyRaw = typeof init?.body === 'string' ? init.body : '';
        const bodyText = bodyRaw.toLowerCase();

        if (bodyText.includes('produce the json story bible')) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(i2vBible) }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (bodyText.includes('create complete story bible location locks')) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ locations: [] }) }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (bodyText.includes('flagged beats to rewrite') || bodyText.includes('rewrite only scene')) {
          i2vRepairModelHit = model;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          scenes: [
                            {
                              sceneIndex: 1,
                              beats: [
                                {
                                  beatIndex: 1,
                                  shotType: 'Medium Shot',
                                  cameraAngle: 'eye-level',
                                  view: 'interior',
                                  focusId: 'maya',
                                  lighting: 'golden',
                                  castIds: ['maya'],
                                  visibleIds: ['brass_compass'],
                                  locationId: 'attic_room',
                                  imagePrompt:
                                    'Centered inside the Attic Room under golden sunlight from the arched window at upper left, Maya wears her braided dark hair and olive canvas jacket while examining the antique tarnished brass pocket compass on a wooden trunk.',
                                },
                              ],
                            },
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        scenes: [
                          {
                            sceneIndex: 1,
                            beats: [
                              {
                                beatIndex: 1,
                                shotType: 'Medium Shot',
                                cameraAngle: 'eye-level',
                                view: 'interior',
                                focusId: 'maya',
                                lighting: 'golden',
                                castIds: ['maya'],
                                visibleIds: ['brass_compass'],
                                locationId: 'attic_room',
                                startFramePrompt:
                                  'A mysterious object sits nearby, representing discovery inside the room while waiting.',
                                i2vMotionPrompt:
                                  '(~3s clip) Medium Shot, eye-level, Maya tilts the brass compass toward the window light as dust drifts slowly past. Smooth push-in move. Audio: Subtle floorboards creaking.',
                                imagePrompt:
                                  '(~3s clip) Medium Shot, eye-level, Maya tilts the brass compass toward the window light as dust drifts slowly past. Smooth push-in move. Audio: Subtle floorboards creaking.',
                              },
                            ],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const i2vResult = await executeDirectPipeline(
        {
          story: 'In the dusty attic, Maya inspects a tarnished brass compass.',
          characterStyle: '35mm editorial storybook photography',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'video',
          videoWorkflow: 'i2v',
          targetVideoDuration: 3,
          modelQuality: 'standard',
        },
        'AIzaSyTestI2VStartFrameKey123'
      );

      const firstBeat = i2vResult.scenes[0]?.beats[0];
      assert(
        i2vRepairModelHit === 'gemini-helium' &&
          i2vModelsHit.length > 0 &&
          i2vModelsHit.every((m) => m === 'gemini-helium') &&
          Boolean(firstBeat?.startFramePrompt) &&
          !/representing discovery|mysterious object/i.test(firstBeat?.startFramePrompt || '') &&
          /olive canvas jacket/i.test(firstBeat?.startFramePrompt || '') &&
          /maya tilts the brass compass/i.test(firstBeat?.i2vMotionPrompt || ''),
        'Flow I2V Start Frame Audit',
        'Audits and repairs broken I2V startFramePrompt on the selected single model while preserving i2vMotionPrompt'
      );
    } finally {
      globalThis.fetch = origFetchI2V;
    }

    // Beat State Ledger + Slot Compiler + Micro-Batch Packing unit checks
    const ledgerTestBible: StoryBible = {
      cast: [
        {
          id: 'maya',
          name: 'Maya',
          role: 'Explorer',
          visualLock: 'Young woman with braided dark hair and olive canvas jacket.',
          shortLock: 'young woman, braided dark hair, olive canvas jacket',
          detailLock: 'braided dark hair, olive sleeve cuff',
          signature: ['braided dark hair', 'olive canvas jacket'],
          firstSceneIndex: 1,
        },
        {
          id: 'owl',
          name: 'Barn Owl',
          role: 'Companion',
          visualLock: 'Small white and tan barn owl with dark eyes.',
          shortLock: 'small white barn owl with dark eyes',
          detailLock: 'pale barn owl wing feathers',
          signature: ['barn owl feathers'],
          firstSceneIndex: 3,
        },
      ],
      stateTimeline: [
        {
          castId: 'maya',
          fromSceneIndex: 2,
          condition: 'Torn sleeve caught on attic nail',
          visibleMarkers: ['torn left jacket sleeve'],
        },
      ],
      props: [
        {
          id: 'brass_compass',
          name: 'Brass Compass',
          shortLock: 'antique tarnished brass compass',
          detailLock: 'tarnished brass bezel',
          firstSceneIndex: 1,
        },
        {
          id: 'silver_key',
          name: 'Silver Key',
          shortLock: 'ornate tarnished silver skeleton key',
          detailLock: 'ornate silver key bow',
          firstSceneIndex: 3,
        },
      ],
      motifs: ['compass glow'],
      locations: [
        {
          id: 'attic_room',
          name: 'Attic Room',
          visualLock: 'Dusty timber attic rafters and tall arched window.',
          interiorLock: 'dusty timber attic rafters, arched window',
          exteriorLock: 'steep shingle roof gable',
        },
      ],
      paletteAccents: [{ element: 'Jacket', colors: 'olive green' }],
      colorScript: [{ sceneIndex: 1, palette: 'warm amber', lightHue: 'golden sunlight' }],
      events: ['Maya inspects compass'],
      withheld: [],
      forbidden: [],
      worldStyle: '35mm editorial storybook photography with crisp film grain',
      styleTag: '35mm editorial photography, crisp film grain',
      colorPalette: 'Warm amber and olive',
      lighting: 'Golden window beams',
      era: 'Timeless coastal town',
      styleFamily: 'photoreal',
      assumptions: [],
      beatLedger: [
        {
          sceneIndex: 1,
          beatIndex: 1,
          locationId: 'attic_room',
          view: 'interior',
          castIds: ['maya', 'owl'], // owl arrives Scene 3 -> spoiler must be stripped
          visibleIds: ['brass_compass', 'silver_key'], // silver_key arrives Scene 3 -> spoiler must be stripped
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
        },
        {
          sceneIndex: 1,
          beatIndex: 2,
          locationId: 'attic_room',
          view: 'interior',
          castIds: ['maya'],
          visibleIds: ['brass_compass'],
          shotType: 'Wide Shot', // duplicate consecutive (shotType, cameraAngle)
          cameraAngle: 'eye-level',
        },
        {
          sceneIndex: 3,
          beatIndex: 1,
          locationId: 'attic_room',
          view: 'interior',
          castIds: ['maya', 'owl'],
          visibleIds: ['silver_key'],
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
        },
      ],
    };

    const ledgerTestPlanned = [
      {
        index: 1,
        narratorLine: 'Maya opens the dusty trunk.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'Maya opens', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'the dusty trunk.', estimatedSeconds: 3 },
        ],
      },
      {
        index: 2,
        narratorLine: 'She tears her sleeve on a nail.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 1, textSpan: 'She tears her sleeve on a nail.', estimatedSeconds: 4 }],
      },
      {
        index: 3,
        narratorLine: 'An owl drops a silver key.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 1, textSpan: 'An owl drops a silver key.', estimatedSeconds: 4 }],
      },
    ];

    const compiledLedgerBible = compileStoryBeatLedger(ledgerTestBible, ledgerTestPlanned);
    const s1b1Ledger = compiledLedgerBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 1);
    const s1b2Ledger = compiledLedgerBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 2);
    const s3b1Ledger = compiledLedgerBible.beatLedger?.find((e) => e.sceneIndex === 3 && e.beatIndex === 1);

    assert(
      s1b1Ledger?.castIds?.includes('maya') === true &&
        !s1b1Ledger?.castIds?.includes('owl') &&
        !s1b1Ledger?.visibleIds?.includes('silver_key') &&
        s3b1Ledger?.castIds?.includes('owl') === true &&
        s3b1Ledger?.visibleIds?.includes('silver_key') === true &&
        !(
          s1b1Ledger?.shotType === s1b2Ledger?.shotType &&
          s1b1Ledger?.cameraAngle === s1b2Ledger?.cameraAngle
        ),
      'Beat State Ledger',
      'Filters pre-arrival cast/prop spoilers out of earlier beats and rotates duplicate consecutive framing'
    );

    const compiledStillBeat = compileBeatFromSlots(
      {
        beatIndex: 1,
        subjectPlacement: 'Maya stands center left near the wooden trunk Details: leaked',
        physicalAction: 'lifts the brass compass toward golden sunlight --ar 16:9',
        beatCue: 'dust motes drifting across rough rafters',
      },
      { beatIndex: 1, textSpan: 'She tears her sleeve on a nail.', estimatedSeconds: 4 },
      compiledLedgerBible,
      {
        sceneIndex: 2,
        beatIndex: 1,
        locationId: 'attic_room',
        view: 'interior',
        lighting: 'golden',
        castIds: ['maya'],
        visibleIds: ['brass_compass'],
        shotType: 'Medium Shot',
        cameraAngle: 'eye-level',
      },
      {
        format: 'short',
        generationMode: 'image',
        isI2V: false,
        sceneIndex: 2,
        sceneNarration: 'She tears her sleeve on a nail.',
      }
    );

    const arMatches = compiledStillBeat.imagePrompt.match(/--ar\s+[0-9:]+/gi) || [];
    const detailsMatches = compiledStillBeat.imagePrompt.match(/\bDetails:/g) || [];
    assert(
      compiledStillBeat.imagePrompt.includes('Attic Room') &&
        compiledStillBeat.imagePrompt.includes('torn left jacket sleeve') &&
        compiledStillBeat.imagePrompt.includes('35mm editorial photography') &&
        arMatches.length === 1 &&
        detailsMatches.length === 1,
      'Slot Compiler',
      'Assembles location anchor, slots, active stateTimeline markers, single Details block, and single --ar without leaked tokens'
    );

    const compiledI2VBeat = compileBeatFromSlots(
      {
        beatIndex: 1,
        subjectPlacement: 'Maya stands beside the arched attic window',
        physicalAction: 'holding the tarnished brass compass steady in her palm',
        beatCue: 'warm golden sunlight catching dust motes',
        motionAction: 'Maya slowly tilts the compass lid open while camera pushes gently forward.',
        ambientAudio: 'Soft floorboards creaking',
      },
      { beatIndex: 1, textSpan: 'Maya inspects the compass.', estimatedSeconds: 3 },
      compiledLedgerBible,
      s1b1Ledger,
      {
        format: 'short',
        generationMode: 'video',
        isI2V: true,
        targetVideoDuration: 3,
        sceneIndex: 1,
        sceneNarration: 'Maya inspects the compass.',
      }
    );
    assert(
      Boolean(compiledI2VBeat.startFramePrompt) &&
        compiledI2VBeat.startFramePrompt!.includes('olive canvas jacket') &&
        compiledI2VBeat.i2vMotionPrompt?.includes('(~3s clip)') === true &&
        compiledI2VBeat.i2vMotionPrompt?.includes('Soft floorboards creaking') === true,
      'Slot Compiler I2V',
      'Compiles still startFramePrompt and separate i2vMotionPrompt from creative slots and audio cues'
    );

    const microSample = [
      { index: 1, narratorLine: 'One.', estimatedSeconds: 6, beats: [{ beatIndex: 1, textSpan: 'One.', estimatedSeconds: 3 }, { beatIndex: 2, textSpan: 'Two.', estimatedSeconds: 3 }] },
      { index: 2, narratorLine: 'Two.', estimatedSeconds: 6, beats: [{ beatIndex: 1, textSpan: 'Three.', estimatedSeconds: 3 }, { beatIndex: 2, textSpan: 'Four.', estimatedSeconds: 3 }] },
      { index: 3, narratorLine: 'Three.', estimatedSeconds: 12, beats: [{ beatIndex: 1, textSpan: 'A.', estimatedSeconds: 3 }, { beatIndex: 2, textSpan: 'B.', estimatedSeconds: 3 }, { beatIndex: 3, textSpan: 'C.', estimatedSeconds: 3 }, { beatIndex: 4, textSpan: 'D.', estimatedSeconds: 3 }] },
      { index: 4, narratorLine: 'Four.', estimatedSeconds: 9, beats: [{ beatIndex: 1, textSpan: 'E.', estimatedSeconds: 3 }, { beatIndex: 2, textSpan: 'F.', estimatedSeconds: 3 }, { beatIndex: 3, textSpan: 'G.', estimatedSeconds: 3 }] },
      { index: 5, narratorLine: 'Five.', estimatedSeconds: 6, beats: [{ beatIndex: 1, textSpan: 'H.', estimatedSeconds: 3 }, { beatIndex: 2, textSpan: 'I.', estimatedSeconds: 3 }] },
    ];
    const packedMicro = packMicroSceneBatches(microSample, 2, 6);
    assert(
      packedMicro.length === 3 &&
        packedMicro[0].length === 2 &&
        packedMicro[1].length === 1 &&
        packedMicro[2].length === 2,
      'Micro-Batch Packer',
      'Groups planned scenes into micro-batches capped at 2 scenes and 6 beats'
    );

    // Inline Self-Healing Micro-Batch Gate E2E: repairs batch 1 defect BEFORE batch 2 runs
    const origFetchInlineGate = globalThis.fetch;
    const inlineTaskSequence: string[] = [];
    try {
      const fourSceneStory = [
        'In the sunlit attic, Maya opens an old wooden trunk.',
        'She lifts a glowing compass from inside the velvet lining.',
        'At the courtyard gate, Leo waits beneath tall stone arches.',
        'Together they follow the needle toward the quiet harbor.',
      ].join(' ');
      const plannedInline = planNarrationClips({
        story: fourSceneStory,
        characterStyle: '35mm editorial storybook photography',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
        modelQuality: 'standard',
      });

      const inlineBible: StoryBible = {
        cast: [
          {
            id: 'maya',
            name: 'Maya',
            role: 'Explorer',
            visualLock: 'Young woman with braided dark hair and olive canvas jacket.',
            shortLock: 'young woman, braided dark hair, olive canvas jacket',
            detailLock: 'braided dark hair, olive canvas cuff',
            signature: ['braided dark hair', 'olive canvas jacket'],
          },
          {
            id: 'leo',
            name: 'Leo',
            role: 'Companion',
            visualLock: 'Young man wearing navy wool coat and knit scarf.',
            shortLock: 'young man, navy wool coat, knit scarf',
            detailLock: 'navy wool cuff, knit scarf',
            signature: ['navy wool coat', 'knit scarf'],
          },
        ],
        props: [
          {
            id: 'brass_compass',
            name: 'Brass Compass',
            shortLock: 'antique tarnished brass pocket compass',
            detailLock: 'tarnished brass bezel',
          },
        ],
        motifs: ['compass needle'],
        locations: [
          {
            id: 'attic_room',
            name: 'Attic Room',
            visualLock: 'Dusty timber attic rafters and tall window.',
            interiorLock: 'dusty timber attic rafters, tall window',
          },
          {
            id: 'courtyard_gate',
            name: 'Courtyard Gate',
            visualLock: 'Tall limestone archway beside harbor cobblestones.',
            exteriorLock: 'tall limestone archway, harbor cobblestones',
          },
        ],
        paletteAccents: [{ element: 'Jacket', colors: 'olive green' }],
        colorScript: [],
        events: ['Trunk opened', 'Gate meeting'],
        withheld: [],
        forbidden: [],
        worldStyle: '35mm editorial storybook photography with natural film grain',
        styleTag: '35mm editorial photography, natural film grain',
        colorPalette: 'Warm amber, olive green, navy blue',
        lighting: 'Warm daylight beams',
        era: 'Timeless coastal town',
        styleFamily: 'photoreal',
        assumptions: [],
      };

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):(?:streamG|g)enerateContent/);
        const model = m ? m[1] : 'unknown';
        const bodyRaw = typeof init?.body === 'string' ? init.body : '';
        const bodyText = bodyRaw.toLowerCase();

        if (bodyText.includes('produce the json story bible')) {
          inlineTaskSequence.push(`story_bible:${model}`);
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(inlineBible) }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (bodyText.includes('create complete story bible location locks')) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ locations: [] }) }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (bodyText.includes('flagged beats to rewrite') || bodyText.includes('rewrite only scene')) {
          inlineTaskSequence.push(`continuity_repair:${model}`);
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          scenes: [
                            {
                              sceneIndex: 2,
                              beats: [
                                {
                                  beatIndex: 1,
                                  shotType: 'Medium Shot',
                                  cameraAngle: 'low-angle',
                                  view: 'interior',
                                  focusId: 'maya',
                                  lighting: 'golden',
                                  castIds: ['maya'],
                                  visibleIds: ['brass_compass'],
                                  locationId: 'attic_room',
                                  subjectPlacement: 'Maya kneels center right beside the open velvet-lined wooden trunk',
                                  physicalAction: 'holding the antique tarnished brass compass steadily with both hands',
                                  beatCue: 'warm sunlit dust motes floating beneath dusty attic rafters',
                                },
                              ],
                            },
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        inlineTaskSequence.push(`scene_writer:${model}`);
        const sceneMatches = [...bodyRaw.matchAll(/Scene\s+(\d+)\s+Narration:/g)];
        const outScenes = sceneMatches.map((match) => {
          const sIdx = Number(match[1]);
          const planned = plannedInline.plannedScenes.find((p) => p.index === sIdx)!;
          return {
            sceneIndex: sIdx,
            beats: planned.beats.map((b, bPos) => {
              const isDefectiveBatch1 = sIdx === 2 && b.beatIndex === 1;
              if (isDefectiveBatch1) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'low-angle',
                  view: 'interior',
                  focusId: 'maya',
                  lighting: 'golden',
                  castIds: ['maya'],
                  visibleIds: ['brass_compass'],
                  locationId: 'attic_room',
                  imagePrompt:
                    'A mysterious glowing shape inside a quiet room, representing hope and wonder.',
                };
              }
              return {
                beatIndex: b.beatIndex,
                shotType: (sIdx + bPos) % 2 === 0 ? 'Wide Shot' : 'Medium Shot',
                cameraAngle: (sIdx + bPos) % 2 === 0 ? 'eye-level' : 'high-angle',
                view: sIdx <= 2 ? 'interior' : 'exterior',
                focusId: sIdx <= 2 ? 'maya' : 'leo',
                lighting: 'golden',
                castIds: sIdx <= 2 ? ['maya'] : ['maya', 'leo'],
                visibleIds: ['brass_compass'],
                locationId: sIdx <= 2 ? 'attic_room' : 'courtyard_gate',
                subjectPlacement:
                  sIdx <= 2
                    ? 'Maya stands foreground left beside the wooden trunk'
                    : 'Maya and Leo stand center frame beneath the limestone archway',
                physicalAction:
                  sIdx <= 2
                    ? 'checking the antique tarnished brass compass dial carefully'
                    : 'walking steadily along harbor cobblestones toward the quiet pier',
                beatCue: 'natural sunlight catching architectural stone edges and film texture',
              };
            }),
          };
        });

        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ scenes: outScenes }) }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const inlineGateResult = await executeDirectPipeline(
        {
          story: fourSceneStory,
          characterStyle: '35mm editorial storybook photography',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'image',
          modelQuality: 'standard',
        },
        'AIzaSyTestInlineGateKey123'
      );

      const firstRepairIdx = inlineTaskSequence.indexOf('continuity_repair:gemini-helium');
      const secondWriterIdx = inlineTaskSequence.lastIndexOf('scene_writer:gemini-helium');
      const repairedScene2Prompt = inlineGateResult.scenes.find((s) => s.index === 2)?.beats[0]?.imagePrompt || '';

      assert(
        firstRepairIdx !== -1 &&
          secondWriterIdx !== -1 &&
          firstRepairIdx < secondWriterIdx &&
          !/representing hope/i.test(repairedScene2Prompt) &&
          /olive canvas jacket/i.test(repairedScene2Prompt),
        'Inline Self-Healing Micro-Batch',
        'Repairs flagged Scene 2 defect inline using single selected model BEFORE launching scene_writer for micro-batch 2',
        `sequence=${JSON.stringify(inlineTaskSequence)}`
      );
    } finally {
      globalThis.fetch = origFetchInlineGate;
    }
  }

  // ============================================================================
  // TEST SUITE 14: PART 12 LIGHTHOUSE REGRESSION & SANITIZER / LEDGER VERIFICATION
  // ============================================================================
  console.log('--- Running Test Suite 14: Part 12 Lighthouse Regression & Sanitizer ---');

  {
    // 1. Splitter test for non-final beat ending
    const lighthouseSplitTestSentence = "Through the frosted glass, he saw it: not a ship, but a pair of massive, glowing eyes rising from the churning water.";
    const splitResultBeats = splitSentenceIntoPhraseBeats(lighthouseSplitTestSentence);
    const nonFinalBeats = splitResultBeats.slice(0, -1);
    const splitWords = nonFinalBeats.map((b) => b.trim());
    const validEndings = splitWords.every((w) => {
      const lastClean = w.replace(/[^a-zA-Z]/g, '').toLowerCase();
      return (
        !isAdjectiveLike(lastClean) &&
        !isAdverbLike(lastClean) &&
        !isParticipleIng(lastClean) &&
        lastClean !== 'of' &&
        !['massive', 'glowing', 'rising', 'sometimes', 'of'].includes(lastClean)
      );
    });

    assert(
      validEndings && splitResultBeats.length >= 2,
      'Part 12 Splitter',
      'Non-final beats never end on adjective, adverb, participle, or before "of"',
      `Split beats: ${JSON.stringify(splitWords)}`
    );

    // 2. Prompt sanitizer & sanitizer rules unit tests
    const dummyBible: StoryBible = {
      worldStyle: 'photoreal dark horror',
      styleTag: 'photoreal dark horror',
      colorPalette: 'steel gray, kerosene yellow',
      lighting: 'amber',
      era: 'Late 19th Century',
      styleFamily: 'photoreal',
      cast: [
        { id: 'silas', name: 'Silas', role: 'Keeper', visualLock: 'translucent skin, grease-covered hands, worn wool sweater', detailLock: 'grease-covered hands, worn sleeve cuffs' },
      ],
      props: [
        { id: 'crank_handle', name: 'Crank Handle', shortLock: 'iron handle' },
        { id: 'beam_lever', name: 'Beam Lever', shortLock: 'rust lever' },
      ],
      locations: [
        { id: 'lantern_room', name: 'Lantern Room', visualLock: 'circular chamber, brass lens, iron machinery.', fixedElements: ['metal grating', 'iron railing', 'steel pillar', 'wooden stool', 'frosted windows'] },
        { id: 'lighthouse_exterior', name: 'Lighthouse Exterior', visualLock: 'towering stone structure, jagged black sea cliffs.', exteriorLock: 'towering stone structure, jagged black sea cliffs' },
      ],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };

    const dirtyPrompt = "Wide Establishing, eye-level, Inside Lighthouse Exterior under overcast light, midground center, facing away, Silas stands in the center, gazing intently at frosted windows. Silas stands in the center, gazing intently at frosted windows. Interior of lanternRoom. lanternRoom, controlLever, massive glass lens.";
    const sanitized = validateAndSanitizeBeat(
      {
        imagePrompt: dirtyPrompt,
        shotType: 'Wide Establishing',
        cameraAngle: 'eye-level',
        view: 'exterior',
        locationId: 'lighthouse_exterior',
        lighting: 'overcast',
        beamState: 'off',
      },
      { beatIndex: 1, textSpan: 'Silas stood', estimatedSeconds: 2 },
      dummyBible,
      { format: 'short', generationMode: 'image', isI2V: false }
    );

    assert(
      !sanitized.imagePrompt.includes('lanternRoom') &&
        !sanitized.imagePrompt.includes('controlLever') &&
        !sanitized.imagePrompt.includes('Interior of') &&
        !sanitized.imagePrompt.includes('Inside Lighthouse Exterior') &&
        sanitized.imagePrompt.includes('At Lighthouse Exterior'),
      'Part 12 Sanitizer',
      'Strips internal names, Interior of stubs, duplicate shot labels, repeated sentences, and enforces At <Exterior>'
    );

    // 3. Hand & lever crops use hands lock, never organ lock
    const handCropBeat = validateAndSanitizeBeat(
      {
        imagePrompt: 'Close-Up, high-angle, Inside Lantern Room under amber light, foreground center, Silas presses his hand into the lens housing. Details: Silas: Visible heart chambers beneath chest skin.',
        shotType: 'Close-Up',
        cameraAngle: 'high-angle',
        view: 'detail',
        locationId: 'lantern_room',
        lighting: 'amber',
        castIds: ['silas'],
      },
      { beatIndex: 2, textSpan: 'polishing the lens', estimatedSeconds: 2 },
      dummyBible,
      { format: 'short', generationMode: 'image', isI2V: false }
    );

    assert(
      !handCropBeat.imagePrompt.includes('Visible heart chambers') &&
        /grease-covered hands/i.test(handCropBeat.imagePrompt),
      'Part 12 Lock Selection',
      'Hand detail crops use hands lock strictly, never organ/chest lock'
    );

    // 4. Midground center 20% cap test via enforcePlacementVariety
    const mockScenesForVariety: Scene[] = [
      {
        index: 1,
        narratorLine: 'Test scene',
        estimatedSeconds: 10.0,
        beats: [
          { beatIndex: 1, textSpan: 'a', imagePrompt: 'Wide Establishing, eye-level, midground center, Silas stands...', shotType: 'Wide Establishing', cameraAngle: 'eye-level', estimatedSeconds: 2.0 },
          { beatIndex: 2, textSpan: 'b', imagePrompt: 'Medium Shot, low-angle, midground center, Silas leans...', shotType: 'Medium Shot', cameraAngle: 'low-angle', estimatedSeconds: 2.0 },
          { beatIndex: 3, textSpan: 'c', imagePrompt: 'Close-Up, eye-level, midground center, Silas looks...', shotType: 'Close-Up', cameraAngle: 'eye-level', estimatedSeconds: 2.0 },
          { beatIndex: 4, textSpan: 'd', imagePrompt: 'Wide Shot, high-angle, midground center, Silas stands...', shotType: 'Wide Shot', cameraAngle: 'high-angle', estimatedSeconds: 2.0 },
          { beatIndex: 5, textSpan: 'e', imagePrompt: 'Medium Shot, low-angle, midground center, Silas walks...', shotType: 'Medium Shot', cameraAngle: 'low-angle', estimatedSeconds: 2.0 },
        ],
      },
    ];

    const variedScenes = enforcePlacementVariety(mockScenesForVariety);
    const variedFlatBeats = variedScenes.flatMap((s) => s.beats);
    const midgroundCenterTotal = variedFlatBeats.filter((b) => extractCanonicalPlacement(b.imagePrompt || '') === 'midground center').length;
    let consecutiveRepeats = 0;
    for (let k = 1; k < variedFlatBeats.length; k++) {
      const pPrev = extractCanonicalPlacement(variedFlatBeats[k - 1].imagePrompt || '');
      const pCurr = extractCanonicalPlacement(variedFlatBeats[k].imagePrompt || '');
      if (pPrev && pCurr && pPrev === pCurr) consecutiveRepeats++;
    }

    assert(
      midgroundCenterTotal <= Math.floor(variedFlatBeats.length * 0.2) && consecutiveRepeats === 0,
      'Part 12 Variety & Placement',
      'Enforces 20% midground center cap and zero consecutive neighbor placement repetitions',
      `midgroundCenterTotal=${midgroundCenterTotal}/${variedFlatBeats.length}, consecutiveRepeats=${consecutiveRepeats}`
    );
  }

  // ============================================================================
  // TEST SUITE 15: PART 13 ANTIQUE SHOP ENFORCEMENT (RULES 1-11 + E2E REPAIR)
  // ============================================================================
  console.log('\n--- Suite 15: Part 13 Antique Shop Enforcement ---');
  {
    // 15.1 Rule 8 Exact Splitter Unit Tests + Full Antique Shop Story
    const s2Line = 'Clara pushed the brass bell chime aside and stepped into the dim aisle.';
    const s6Line = 'There it sat, covered in a thin veil of neglect.';
    const s9Line =
      'Instead, the air in the room shimmered, and the walls began to dissolve into the hazy memory of a garden she had not visited in twenty years.';
    const s4Line = 'The shop owner, a man with spectacles thick as bottle glass, did not look up from his ledger.';

    const antiqueShopStory = [
      'The antique shop smelled of dust and forgotten apologies.',
      s2Line,
      'She was looking for a specific music box, one with a cracked lid and a melody that played slightly out of tune.',
      s4Line,
      'He simply pointed toward a velvet-lined shelf in the back.',
      s6Line,
      'Clara touched the worn wood, and the shop grew unnaturally quiet.',
      'When she wound the key, the song did not play.',
      s9Line,
      'She stepped forward, leaving the shop behind, finally ready to fix the mistake she had made as a child.',
    ].join(' ');

    const antiqueSentences = splitTextIntoSentences(antiqueShopStory);
    let anyBannedSplitEnd = false;
    let allJoinExact = true;
    const allAntiqueBeats: string[] = [];

    for (const sent of antiqueSentences) {
      const beats = splitSentenceIntoPhraseBeats(sent);
      try {
        assertSceneBeatsJoinToNarration(sent, beats);
      } catch {
        allJoinExact = false;
      }
      for (let i = 0; i < beats.length; i++) {
        allAntiqueBeats.push(beats[i]);
        if (i < beats.length - 1) {
          const invalid = hasInvalidSplitEnding(beats[i], beats[i + 1]);
          const lastWord = beats[i].toLowerCase().replace(/[^a-z]+$/g, '').split(/\s+/).pop() || '';
          if (invalid.invalid || ['thin', 'hazy', 'thick', 'brass', 'stepped'].includes(lastWord)) {
            anyBannedSplitEnd = true;
          }
        }
      }
    }
    assert(
      antiqueSentences.length === 10 && allJoinExact && !anyBannedSplitEnd,
      'Part 13 Rule 8 Splitter',
      'Splits all 10 antique shop sentences cleanly; zero beats end on thin, hazy, thick, brass, stepped, or invalid grammar cuts',
      `beats=${allAntiqueBeats.join(' | ')}`
    );

    // 15.2 Deterministic helpers (Placeholders, Lock Deduplication, Sound Words, Era Anachronisms, Style Split, Restatement)
    assert(
      sanitizePlaceholderLockValue('N/A') === '' &&
        sanitizePlaceholderLockValue('unknown') === '' &&
        stripPlaceholderDetailsFromPrompt('Details: Antique Shop Exterior: N/A. Clara: messy dark hair.') ===
          'Details: Clara: messy dark hair.',
      'Part 13 Rule 1 Placeholders',
      'Strips "X: N/A", "unknown", and empty lock lines deterministically'
    );
    assert(
      deduplicateLockClauses('gnarled hands, thick bottle-glass spectacles, thick circular glasses') ===
        'gnarled hands, thick bottle-glass spectacles',
      'Part 13 Rule 7 Deduplication',
      'Deduplicates equivalent eyewear clauses within a single cast lock'
    );
    assert(
      detectSoundWordsInImagePrompt('The iron clapper swings to softly ring once while clicks echo in silence.').length === 4 &&
        detectSoundWordsInImagePrompt(
          sanitizeSoundWordsForImagePrompt('The iron clapper swings to softly ring once while clicks echo in silence.')
        ).length === 0,
      'Part 13 Rule 10 Sound Words',
      'Replaces banned sound words (ring, click, echo, melody, silence) with visible physical effects'
    );
    assert(
      detectEraAnachronisms('early 20th century', 'Gnarled hands guide a quill across paper.').includes('quill') &&
        detectEraAnachronisms(
          'early 20th century',
          sanitizeEraAnachronisms('Gnarled hands guide a quill across paper.', 'early 20th century')
        ).length === 0,
      'Part 13 Rule 10 Era Check',
      'Flags and replaces era anachronisms (quill -> fountain pen in early 20th century)'
    );

    const restateAnalysis = analyzeFinalClauseOverlap(
      'Inside Antique Shop Exterior under gray light, dilapidated brick shop stands quietly on a street, dilapidated brick shop stands silently on desolate street.'
    );
    assert(
      restateAnalysis.isRestatement && restateAnalysis.overlapRatio > 0.6,
      'Part 13 Rule 4 Restatement',
      'Detects final clauses repeating >60% of earlier body words'
    );

    // 15.3 Broken Antique Shop Fixture Detection across all Part 13 rules
    const antiquePlan = planNarrationClips({
      story: antiqueShopStory,
      characterStyle: 'Gritty, decayed photorealism with dusty atmospheric tones',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
    });

    const rawAntiqueBible: StoryBible = {
      cast: [
        {
          id: 'clara',
          name: 'Clara',
          role: 'Protagonist searching for a lost memory',
          visualLock:
            'Woman in late twenties with pale tired skin, messy dark hair, stained tan trench coat over cotton dress, and scuffed dark brown leather boots.',
          shortLock: 'messy dark hair, pale skin, stained tan trench coat, hollow eyes',
          exteriorLock: 'messy dark hair, pale skin, stained tan trench coat, hollow eyes',
          interiorLock: 'messy dark hair, pale skin, stained tan trench coat, hollow eyes',
          detailLock: 'pale fingers, chipped fingernails, thin gold ring on left hand',
          faceLock: 'messy dark hair, pale tired skin, hollow dark eyes',
          handsLock: 'pale trembling fingers, chipped fingernails, thin gold ring on left hand',
          bootsLock: 'scuffed dark brown leather lace-up boots with worn wooden heels',
          signature: ['messy dark hair', 'tan trench coat', 'thin gold ring'],
          firstSceneIndex: 2,
        },
        {
          id: 'shop_owner',
          name: 'Shop Owner',
          role: 'Mysterious custodian of the antique shop',
          visualLock:
            'Elderly man with thin graying beard, thick circular bottle-glass spectacles, stained leather apron over threadbare shirt, gnarled liver-spotted hands.',
          shortLock: 'elderly man, thick circular glasses, leather apron, graying beard',
          interiorLock: 'elderly man, thick circular glasses, leather apron, hunched skeletal frame',
          detailLock: 'thick bottle-glass spectacles, gnarled liver-spotted hands',
          faceLock: 'thick bottle-glass spectacles, watery eyes, thin graying beard',
          handsLock: 'gnarled liver-spotted hands, frayed threadbare shirt cuffs',
          bootsLock: 'cracked black leather shoes with dusty soles',
          signature: ['thick circular glasses', 'leather apron', 'gnarled liver-spotted hands'],
          firstSceneIndex: 4,
        },
      ],
      props: [
        {
          id: 'brass_bell_chime',
          name: 'Brass Bell Chime',
          shortLock: 'tarnished brass bell chime on twisted wire frame with iron clapper',
          exteriorLock: 'tarnished brass bell chime on twisted wire frame with iron clapper',
          interiorLock: 'verdigris tarnished brass bell chime, twisted wire frame, iron clapper',
          detailLock: 'green oxidized brass bell chime, frayed wire, stationary iron clapper',
          firstSceneIndex: 1,
        },
        {
          id: 'music_box',
          name: 'Music Box',
          shortLock: 'small dark stained wooden box with cracked lid and tarnished brass hinges',
          interiorLock: 'small dark stained wooden music box, cracked lid, tarnished brass hinges',
          detailLock: 'jagged crack across dark wooden lid, oxidized brass key, steel comb',
          firstSceneIndex: 6,
        },
      ],
      locations: [
        {
          id: 'antique_shop_exterior',
          name: 'Antique Shop Exterior',
          visualLock: 'Decaying brick shop facade with peeling black paint door frame and crooked rusted iron sign.',
          exteriorLock: 'decaying brick facade, peeling black door frame, crooked rusted iron sign',
          fixedElements: ['wooden door', 'rusted iron sign', 'brick facade'],
        },
        {
          id: 'antique_shop_interior',
          name: 'Antique Shop Interior',
          visualLock: 'Cramped narrow aisles with towering shelves of antique clocks, oddities, worn wooden floorboards, hanging lamp.',
          interiorLock: 'cramped aisles, towering shelves of antique clocks, worn wooden floorboards',
          fixedElements: ['shelves', 'clocks', 'hanging lamp', 'wooden floorboards', 'counter', 'ledger'],
        },
        {
          id: 'memory_garden',
          name: 'Memory Garden',
          visualLock: 'Hazy overgrown garden with pale wilted flowers, twisted spectral trees, and soft silver grass.',
          exteriorLock: 'overgrown garden, twisted spectral trees, pale flowers, soft silver grass',
          moodTag: 'memory-like, ethereal',
          fixedElements: ['twisted spectral trees', 'pale flowers', 'silver grass'],
        },
      ],
      whereabouts: [
        { sceneIndex: 1, castId: 'clara', place: 'Antique Shop Exterior', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 2, castId: 'clara', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 3, castId: 'clara', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 4, castId: 'shop_owner', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 5, castId: 'shop_owner', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 6, castId: 'clara', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 7, castId: 'clara', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 8, castId: 'clara', place: 'Antique Shop Interior', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 9, castId: 'clara', place: 'Memory Garden', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 10, castId: 'clara', place: 'Memory Garden', insideOutside: 'outside', suited: 'unsuited' },
      ],
      paletteAccents: [
        { element: 'tarnished brass', colors: 'dull gold and verdigris green' },
        { element: 'shimmering air', colors: 'pale violet and white' },
        { element: 'garden flowers', colors: 'muted rose and dried lavender' },
      ],
      events: [
        'Shop exterior in grime',
        'Clara steps inside',
        'Clara searches shelves',
        'Owner ignores ledger',
        'Owner points to velvet-lined shelf',
        'Clara finds music box',
        'Clara touches worn wood',
        'Clara winds key',
        'Walls dissolve into Memory Garden',
        'Clara places rusted key beside cracked lid in flowers',
      ],
      withheld: ['Music box found only in Scene 6', 'Memory Garden revealed only in Scene 9'],
      forbidden: ['quill', 'modern electronics'],
      worldStyle: 'Gritty, decayed photorealism with high contrast and heavy dust textures',
      styleTag: 'Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal',
      colorPalette: 'Sepia, charcoal, dust brown, verdigris green, pale violet, muted rose, dried lavender',
      lighting: 'Low-key top-down amber interior lamp and pale overcast exterior light',
      era: 'early 20th century',
      payoffImage:
        'Clara kneels beside wilted muted rose and dried lavender flowers, placing the rusted brass key into the cracked lid lock of the music box among twisted spectral trees',
      styleFamily: 'photoreal',
      assumptions: [],
    };

    const antiqueEnrichedBible = ensureImpliedPropsAndLocationElements(rawAntiqueBible, antiquePlan.plannedScenes);
    const hasVelvetShelfProp = (antiqueEnrichedBible.props || []).some(
      (p) => p.id === 'velvet_lined_shelf' && /walnut|wood/i.test(p.shortLock) && /crimson\s+velvet/i.test(p.shortLock)
    );
    const musicBoxLedger = (antiqueEnrichedBible.objectStatusLedger || []).filter((e) => e.objectId === 'music_box');
    const styleShop = resolveStyleTagForLocation(antiqueEnrichedBible, antiqueEnrichedBible.locations[1]);
    const styleGarden = resolveStyleTagForLocation(antiqueEnrichedBible, antiqueEnrichedBible.locations[2]);

    assert(
      hasVelvetShelfProp &&
        musicBoxLedger.some((e) => e.status === 'sought' && e.sceneIndex === 3) &&
        musicBoxLedger.some((e) => e.status === 'found' && e.sceneIndex === 6) &&
        musicBoxLedger.some((e) => e.status === 'wound' && e.sceneIndex === 8) &&
        !/ethereal/i.test(styleShop.styleTag) &&
        /\bmemory-like,\s*ethereal\b/i.test(styleGarden.styleTag),
      'Part 13 Bible Enrichment',
      'Auto-adds Velvet-Lined Shelf prop with material/color, Object Status Ledger phases, and location mood style split'
    );

    const brokenAntiqueFixtureScenes: Scene[] = [
      {
        index: 1,
        narratorLine: antiqueSentences[0],
        estimatedSeconds: 3.9,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The antique shop',
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'antique_shop_exterior',
            lighting: 'overcast',
            imagePrompt:
              'Wide Establishing, eye-level, Inside Antique Shop Exterior under overcast light, centered background, a dilapidated brick antique shop stands on a desolate gray street facing the camera, crooked rusted iron sign hanging undisturbed above dusty glass while grime coats the weathered doorway, dilapidated brick shop stands quietly on desolate street under gray sky. Details: Antique Shop Exterior: Flat gray light, muted shadows, damp brick textures. Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 1.3,
          },
        ],
      },
      {
        index: 3,
        narratorLine: antiqueSentences[2],
        estimatedSeconds: 4.2,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'She was looking for a specific music box,',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            castIds: ['clara'],
            locationId: 'antique_shop_exterior',
            lighting: 'amber',
            imagePrompt:
              'Wide Shot, eye-level, Inside Antique Shop Exterior under overcast light, midground right, Clara leans forward gripping the Music Box lid and winding the rusted key while clicking echoes ring out inside the aisle under amber lamp light. Details: Clara: messy dark hair, pale skin, stained tan trench coat, hollow eyes. Music Box: small dark stained wooden box with cracked lid. Antique Shop Exterior: Flat gray light, muted shadows, damp brick textures. Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.1,
          },
        ],
      },
      {
        index: 4,
        narratorLine: antiqueSentences[3],
        estimatedSeconds: 5.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'a man with spectacles thick as bottle glass,',
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            view: 'detail',
            focusId: 'shop_owner',
            castIds: ['shop_owner'],
            locationId: 'antique_shop_interior',
            lighting: 'amber',
            imagePrompt:
              'Extreme Close-Up, eye-level, Inside Antique Shop Interior under amber light, foreground center, Shop Owner eyes peer through thick distorted lenses toward the ink ledger while gnarled hands guide a feather quill across yellowed paper beneath warm lamp glow. Details: Shop Owner: thick bottle-glass spectacles, thick circular glasses, gnarled liver-spotted hands. Gritty decayed photoreal, high contrast, unsettling, dusty. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.5,
          },
        ],
      },
      {
        index: 5,
        narratorLine: antiqueSentences[4],
        estimatedSeconds: 3.9,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'He simply pointed',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            castIds: ['shop_owner'],
            locationId: 'antique_shop_interior',
            lighting: 'amber',
            imagePrompt:
              'Medium Shot, eye-level, Inside Antique Shop Interior under amber light, midground right, Shop Owner extends a liver-spotted finger toward the dark narrow aisle behind his counter while amber bulb light falls across his stained apron. Details: Shop Owner: elderly man, thick circular glasses, leather apron, graying beard. Gritty decayed photoreal, high contrast, unsettling, dusty. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 1.5,
          },
          {
            beatIndex: 2,
            textSpan: 'toward a velvet-lined shelf in the back.',
            shotType: 'Close-Up',
            cameraAngle: 'low-angle',
            view: 'detail',
            castIds: ['shop_owner'],
            locationId: 'antique_shop_interior',
            lighting: 'amber',
            imagePrompt:
              'Close-Up, low-angle, Inside Antique Shop Interior under amber light, foreground right, Shop Owner gnarled fingertips point straight toward the distant velvet-lined shelf under warm hanging amber light. Details: Shop Owner: gnarled liver-spotted hands. Gritty decayed photoreal, high contrast, unsettling, dusty. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.4,
          },
        ],
      },
      {
        index: 9,
        narratorLine: antiqueSentences[8],
        estimatedSeconds: 4.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Instead, the air in the room shimmered,',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            castIds: ['clara'],
            locationId: 'antique_shop_interior',
            lighting: 'amber',
            imagePrompt:
              'Wide Shot, eye-level, Inside Antique Shop Interior under amber light, midground left, Clara stands rigid with head tilted toward the counter as heavy silence fills the stagnant air between old wooden shelves. Air ripples. Details: Clara: messy dark hair, pale skin, stained tan trench coat. Gritty decayed photoreal, high contrast, unsettling, dusty. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.0,
          },
          {
            beatIndex: 2,
            textSpan: 'into the hazy memory of a garden',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            castIds: ['clara'],
            locationId: 'memory_garden',
            lighting: 'clearing',
            imagePrompt:
              'Medium Shot, eye-level, Inside Memory Garden under clearing light, midground right, Clara turns slowly while scanning wilted pale flowers along silver grass beneath soft clearing daylight from above. Details: Memory Garden: N/A. Clara: messy dark hair, pale skin, stained tan trench coat. Gritty decayed photoreal, high contrast, unsettling, dusty. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.0,
          },
        ],
      },
      {
        index: 10,
        narratorLine: antiqueSentences[9],
        estimatedSeconds: 6.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'She stepped forward,',
            shotType: 'Extreme Close-Up',
            cameraAngle: 'low-angle',
            view: 'detail',
            castIds: ['clara'],
            locationId: 'memory_garden',
            lighting: 'clearing',
            imagePrompt:
              'Extreme Close-Up, low-angle, At Memory Garden under clearing light, foreground center, Clara boots press down into bent silver grass blades facing forward as cool clearing daylight catches dust across leather toes. Grass bends. Details: Clara: pale trembling fingers, chipped fingernails, thin gold ring on left hand. Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 1.5,
          },
          {
            beatIndex: 4,
            textSpan: 'the mistake she had made',
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            view: 'detail',
            castIds: ['clara'],
            locationId: 'memory_garden',
            lighting: 'clearing',
            imagePrompt:
              'Close-Up, eye-level, At Memory Garden under clearing light, foreground left, Clara extends a trembling gloved hand toward wilted white garden flowers under bright clearing sky light. Details: Clara: pale trembling fingers, thin gold ring on left hand. Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.2,
          },
          {
            beatIndex: 5,
            textSpan: 'as a child.',
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            view: 'detail',
            castIds: ['clara'],
            locationId: 'memory_garden',
            lighting: 'clearing',
            imagePrompt:
              'Close-Up, eye-level, At Memory Garden under clearing light, foreground right, Clara reaches out toward a wilted garden flower petal with fingers trembling in clear light. Details: Clara: pale trembling fingers, thin gold ring on left hand. Gritty decayed photoreal, high contrast, unsettling, dusty, memory-like, ethereal. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.3,
          },
        ],
      },
    ];

    const brokenAntiqueIssues = validateContinuityAndLedger(brokenAntiqueFixtureScenes, antiqueEnrichedBible, 'image');
    const brokenAntiqueCodes = new Set(brokenAntiqueIssues.map((i) => i.code));
    assert(
      brokenAntiqueCodes.has('placeholder_wording') &&
        brokenAntiqueCodes.has('wrong_location_preposition') &&
        brokenAntiqueCodes.has('whereabouts_mismatch') &&
        brokenAntiqueCodes.has('short_tail_sentence') &&
        brokenAntiqueCodes.has('restated_final_clause') &&
        brokenAntiqueCodes.has('premature_object_status') &&
        brokenAntiqueCodes.has('missing_destination_setup') &&
        brokenAntiqueCodes.has('wrong_entity_detail_lock') &&
        brokenAntiqueCodes.has('broken_lock_or_sentence') &&
        brokenAntiqueCodes.has('split_object_lag') &&
        brokenAntiqueCodes.has('style_tag_count') &&
        brokenAntiqueCodes.has('missing_sheet_specific') &&
        brokenAntiqueCodes.has('sound_word_in_prompt') &&
        brokenAntiqueCodes.has('era_anachronism') &&
        brokenAntiqueCodes.has('repetitive_action_stage') &&
        brokenAntiqueCodes.has('missing_payoff_image'),
      'Part 13 Broken Fixture Audit',
      'Detects all Part 13 violation codes across the broken Antique Shop storyboard',
      `Detected codes: ${Array.from(brokenAntiqueCodes).join(', ')}`
    );

    // 15.4 Full mocked Antique Shop E2E Pipeline Run with 1 repair call per failing beat
    let antiqueRepairCallCount = 0;
    const origFetchForAntique = globalThis.fetch;
    try {
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const bodyStr = String(init?.body || '');
        let payloadObj: any = {};
        if (bodyStr.includes('Produce the JSON Story Bible')) {
          payloadObj = rawAntiqueBible;
        } else if (bodyStr.includes('FLAGGED BEATS TO REWRITE')) {
          antiqueRepairCallCount++;
          const m = bodyStr.match(/TARGET Scene (\d+) Beat (\d+):/);
          const sIdx = m ? Number(m[1]) : 1;
          const bIdx = m ? Number(m[2]) : 1;
          if (sIdx === 3) {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 3,
                  effectLevel: 1,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: 'Medium Shot',
                      cameraAngle: 'high-angle',
                      view: 'interior',
                      focusId: 'clara',
                      lighting: 'amber',
                      castIds: ['clara'],
                      locationId: 'antique_shop_interior',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        'Inside Antique Shop Interior under amber light, foreground right, Clara leans forward gazing past towering wooden shelves packed with silent brass clocks and dusty glass jars, her left hand reaching to slide porcelain trinkets aside under flickering overhead bulb light.',
                    },
                  ],
                },
              ],
            };
          } else if (sIdx === 5) {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 5,
                  effectLevel: 1,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: bIdx === 1 ? 'Medium Shot' : 'Close-Up',
                      cameraAngle: bIdx === 1 ? 'eye-level' : 'low-angle',
                      view: 'interior',
                      focusId: 'shop_owner',
                      lighting: 'amber',
                      castIds: ['shop_owner'],
                      locationId: 'antique_shop_interior',
                      visibleIds: ['velvet_lined_shelf'],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        'Inside Antique Shop Interior under amber light, midground right, Shop Owner extends a gnarled liver-spotted finger peering past silent wall clocks toward the dim velvet-lined shelf set into the back corridor, his stooped shoulders angled rightward under low hanging bulb light.',
                    },
                  ],
                },
              ],
            };
          } else if (sIdx === 10 && bIdx === 1) {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 10,
                  effectLevel: 1,
                  beats: [
                    {
                      beatIndex: 1,
                      shotType: 'Extreme Close-Up',
                      cameraAngle: 'low-angle',
                      view: 'detail',
                      focusId: 'clara',
                      lighting: 'clearing',
                      castIds: ['clara'],
                      locationId: 'memory_garden',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        'At Memory Garden under clearing light, foreground right, Clara presses her left scuffed leather boot downward gazing toward twisted tree roots across silver grass as pale muted rose and dried lavender petals stir under crisp directional clearing sky light from above.',
                    },
                  ],
                },
              ],
            };
          } else {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: sIdx,
                  effectLevel: sIdx === 9 ? 3 : 1,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: 'Close-Up',
                      cameraAngle: 'high-angle',
                      view: sIdx === 10 ? 'detail' : 'interior',
                      focusId: 'clara',
                      lighting: sIdx >= 9 ? 'clearing' : 'amber',
                      castIds: ['clara'],
                      locationId: sIdx >= 9 ? 'memory_garden' : 'antique_shop_interior',
                      visibleIds: sIdx >= 6 ? ['music_box'] : [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        sIdx >= 9
                          ? 'At Memory Garden under clearing light, foreground left, Clara kneels gazing at wilted muted rose and dried lavender flowers beneath twisted spectral trees, setting the tarnished brass key into the cracked lid lock under pale clearing sky light from above.'
                          : 'Inside Antique Shop Interior under amber light, foreground left, Clara stands facing tall wooden shelves of idle brass clocks under warm hanging bulb light from above, extending one trembling hand slowly into the dusty aisle shadows.',
                    },
                  ],
                },
              ],
            };
          }
        } else {
          const placementPool = [
            'foreground left',
            'midground right',
            'foreground right',
            'midground left',
            'background left',
            'background right',
          ];
          const scenesPayload = antiquePlan.plannedScenes
            .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
            .map((ps) => ({
              sceneIndex: ps.index,
              effectLevel: ps.index === 9 ? 3 : 1,
              beats: ps.beats.map((b, idx) => {
                const shotTypes = ['Wide Establishing', 'Medium Shot', 'Close-Up', 'Wide Shot', 'Extreme Close-Up'];
                const angles = ['eye-level', 'low-angle', 'high-angle', 'over-the-shoulder'];
                const shotType = idx === 0 && ps.beats.length > 1 ? 'Wide Establishing' : shotTypes[(ps.index + idx) % shotTypes.length];
                const cameraAngle = angles[(ps.index + idx) % angles.length];
                const priorBeatsCount = antiquePlan.plannedScenes
                  .filter((p) => p.index < ps.index)
                  .reduce((sum, p) => sum + p.beats.length, 0);
                const rawPlacement = placementPool[(priorBeatsCount + idx) % placementPool.length];
                const placement =
                  ps.index === 5 && idx === 1 && rawPlacement === 'midground right'
                    ? 'midground left'
                    : rawPlacement;

                // Deliberately inject 3 failing beats across batches so 1-repair-call-per-failing-beat triggers cleanly
                if (ps.index === 3 && idx === 0) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Medium Shot',
                    cameraAngle: 'high-angle',
                    view: 'interior',
                    focusId: 'clara',
                    lighting: 'amber',
                    castIds: ['clara'],
                    locationId: 'antique_shop_exterior', // Deliberate defect: exterior location for interior action!
                    visibleIds: ['music_box'], // Deliberate defect: premature music box in Scene 3!
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'Inside Antique Shop Exterior under overcast light, midground left, Clara lifts the Music Box off the dusty shelf while amber light illuminates ticking wall clocks across the cramped shop corridor.',
                  };
                }
                if (ps.index === 5 && idx === 0) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Medium Shot',
                    cameraAngle: 'eye-level',
                    view: 'interior',
                    focusId: 'shop_owner',
                    lighting: 'amber',
                    castIds: ['shop_owner'],
                    locationId: 'antique_shop_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'Inside Antique Shop Interior under amber light, midground right, Shop Owner points a gnarled finger into the narrow back aisle beside hanging antique clocks under hanging bulb light from above. Shadows fall long.', // Deliberate defect: missing velvet-lined shelf + <4 word tail!
                  };
                }
                if (ps.index === 10 && idx === 0) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Extreme Close-Up',
                    cameraAngle: 'low-angle',
                    view: 'detail',
                    focusId: 'clara',
                    lighting: 'clearing',
                    castIds: ['clara'],
                    locationId: 'memory_garden',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'At Memory Garden under clearing light, foreground right, Clara steps her scuffed boot onto silver grass beside twisted tree roots as pale clearing daylight falls from above. Grass bends.', // Deliberate defect: <4w tail!
                  };
                }

                if (ps.index === 1) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'exterior',
                    focusId: 'brass_bell_chime',
                    lighting: 'overcast',
                    castIds: [],
                    locationId: 'antique_shop_exterior',
                    visibleIds: ['brass_bell_chime'],
                    showsKeyAction: true,
                    showsActors: false,
                    imagePrompt:
                      idx % 2 === 0
                        ? `At Antique Shop Exterior under overcast light, ${placement}, the dilapidated brick antique shop facade faces the deserted cobblestone street with a crooked rusted iron sign above the door and brass bell chime swaying softly under cool gray overcast daylight from above.`
                        : `At Antique Shop Exterior under overcast light, ${placement}, peeling black paint curls along the weather-beaten wooden doorframe facing the grim street beside the tarnished brass bell chime resting stationary against grimy brick beneath diffuse overcast daylight from overhead.`,
                  };
                }
                if (ps.index === 2) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: idx === 1 ? 'detail' : 'interior',
                    focusId: idx === 1 ? 'clara' : 'brass_bell_chime',
                    lighting: 'amber',
                    castIds: ['clara'],
                    locationId: 'antique_shop_interior',
                    visibleIds: ['brass_bell_chime'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      idx === 1
                        ? `Inside Antique Shop Interior under amber light, ${placement}, Clara reaches her pale trembling hand upward facing the green-oxidized Brass Bell Chime, leaving its iron pendulum frozen mid-swing in the warm hanging lamp light from upper left.`
                        : `Inside Antique Shop Interior under amber light, ${placement}, Clara steps past the tarnished Brass Bell Chime while gazing down the cramped dusty aisle packed with hanging antique clocks and dusty porcelain shelves under warm hanging bulb light from overhead.`,
                  };
                }
                if (ps.index === 3) {
                  const poseVerb = idx % 2 === 0 ? 'leans carefully' : 'reaches one hand';
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx % 2 === 0 ? 'Medium Shot' : 'Close-Up',
                    cameraAngle,
                    view: 'interior',
                    focusId: 'clara',
                    lighting: 'amber',
                    castIds: ['clara'],
                    locationId: 'antique_shop_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Antique Shop Interior under amber light, ${placement}, Clara ${poseVerb} past dusty porcelain vases and brass candlesticks along tall shop shelves lined with idle antique clocks, eyes scanning shadowed gaps under warm hanging lamp light from upper left.`,
                  };
                }
                if (ps.index === 4) {
                  const ownerPose = ['hunches', 'leans', 'rests hands', 'stands', 'braces fingers'][idx % 5];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx % 2 === 1 ? 'Close-Up' : 'Medium Shot',
                    cameraAngle,
                    view: idx === 1 ? 'detail' : 'interior',
                    focusId: 'shop_owner',
                    lighting: 'amber',
                    castIds: ['shop_owner'],
                    locationId: 'antique_shop_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      idx === 1
                        ? `Inside Antique Shop Interior under amber light, ${placement}, Shop Owner peers downward behind thick circular bottle-glass spectacles toward lined ledger pages beside stationary counter clocks resting motionless under warm amber hanging lamp glow from upper right.`
                        : `Inside Antique Shop Interior under amber light, ${placement}, Shop Owner ${ownerPose} behind his worn wooden shop counter gazing straight down at open ledger columns gripping a steel fountain pen beside old antique clocks under warm overhead bulb light from above.`,
                  };
                }
                if (ps.index === 5) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'interior',
                    focusId: 'shop_owner',
                    lighting: 'amber',
                    castIds: ['shop_owner'],
                    locationId: 'antique_shop_interior',
                    visibleIds: ['velvet_lined_shelf'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Antique Shop Interior under amber light, ${placement}, Shop Owner extends one gnarled finger peering past idle wall clocks toward the distant velvet-lined shelf mounted against the rear shop wall under low warm amber lamp light from above.`,
                  };
                }
                if (ps.index >= 6 && ps.index <= 8) {
                  const poseVerb6 = idx % 2 === 0 ? 'stands motionless' : 'leans forward';
                  const poseVerb7 = idx % 2 === 0 ? 'rests trembling fingers' : 'extends her pale hand';
                  const poseVerb8 = idx % 2 === 0 ? 'grips the small key' : 'braces her pale fingers';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: idx === ps.beats.length - 1 ? 'detail' : 'interior',
                    focusId: 'music_box',
                    lighting: 'amber',
                    castIds: ['clara'],
                    locationId: 'antique_shop_interior',
                    visibleIds: ps.index === 6 ? ['music_box', 'velvet_lined_shelf'] : ['music_box'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      ps.index === 6
                        ? `Inside Antique Shop Interior under amber light, ${placement}, Clara ${poseVerb6} before the dark walnut velvet-lined shelf draped in crimson velvet, gazing directly at the dust-coated Music Box beside stopped wall clocks beneath warm amber light from upper left.`
                        : ps.index === 7
                          ? `Inside Antique Shop Interior under amber light, ${placement}, Clara ${poseVerb7} gently over the cracked wooden lid of the Music Box while gazing downward as dust hangs still beside silent wall clocks under warm hanging lamp light from above.`
                          : `Inside Antique Shop Interior under amber light, ${placement}, Clara ${poseVerb8} against the rusted brass key of the Music Box peering down at motionless steel comb teeth beside idle wall clocks in warm directional amber light from upper right.`,
                  };
                }
                if (ps.index === 9) {
                  const isGardenBeat = idx >= Math.floor(ps.beats.length / 2);
                  const gardenPose = idx % 2 === 0 ? 'stands still' : 'raises her trembling hand';
                  const shopPose = idx % 2 === 0 ? 'reaches forward' : 'braces one shoulder';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: isGardenBeat ? 'exterior' : 'interior',
                    focusId: 'clara',
                    lighting: isGardenBeat ? 'clearing' : 'amber',
                    castIds: ['clara'],
                    locationId: isGardenBeat ? 'memory_garden' : 'antique_shop_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: isGardenBeat
                      ? `At Memory Garden under clearing light, ${placement}, Clara ${gardenPose} gazing around twisted spectral trees ringed by pale silver grass and wilted muted rose and dried lavender blossoms beneath soft pale clearing sky light from overhead.`
                      : `Inside Antique Shop Interior under amber light, ${placement}, Clara ${shopPose} gazing ahead as tall wooden clock shelves and stained shop walls soften into pale shimmering distortion under flickering amber lamp light from upper left.`,
                  };
                }
                // Scene 10 beats >= 2
                const isLastBeat = idx === ps.beats.length - 1;
                const midGardenPose = idx % 2 === 1 ? 'steps deliberately' : 'leans low';
                return {
                  beatIndex: b.beatIndex,
                  shotType: isLastBeat ? 'Close-Up' : shotType,
                  cameraAngle,
                  view: isLastBeat ? 'detail' : 'exterior',
                  focusId: isLastBeat ? 'music_box' : 'clara',
                  lighting: 'clearing',
                  castIds: ['clara'],
                  locationId: 'memory_garden',
                  visibleIds: ['music_box'],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt: isLastBeat
                    ? `At Memory Garden under clearing light, ${placement}, Clara kneels slowly among wilted muted rose and dried lavender flowers beneath twisted spectral trees, gazing at the cracked lid lock while setting the tarnished brass key inside the music box under crisp clearing sky light from upper left.`
                    : `At Memory Garden under clearing light, ${placement}, Clara ${midGardenPose} cradling the small wooden music box past gnarled twisted spectral trees across pale silver grass looking toward clusters of wilted muted rose and dried lavender blossoms beneath diffuse pale clearing sky light from above.`,
                };
              }),
            }));
          payloadObj = { scenes: scenesPayload };
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const antiqueResult = await executeDirectPipeline(
        {
          story: antiqueShopStory,
          characterStyle: 'Gritty, decayed photorealism with high contrast and heavy dust textures',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'image',
          modelQuality: 'lite',
        },
        'AIzaSyMockAntiqueTestKey12345'
      );

      const allAntiquePrompts = antiqueResult.scenes.flatMap((s) => s.beats.map((b) => b.imagePrompt));
      const noPlaceholders = allAntiquePrompts.every(
        (p) => !/\bN\/A\b|\bunknown\b/i.test(p) && !/[A-Za-z0-9 '&-]+:\s*\./.test(p)
      );
      const noInsideExterior = allAntiquePrompts.every(
        (p) => !/\bInside\s+Antique\s+Shop\s+Exterior\b|\bInside\s+Memory\s+Garden\b/i.test(p)
      );
      const allBodiesValidLength = antiqueResult.scenes.every((sc) =>
        sc.beats.every((b) => {
          const pure = (b.imagePrompt.split(/\bDetails:\s*/i)[0] || '')
            .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
            .trim();
          const minW = b.view === 'detail' ? 25 : 35;
          return pure.split(/\s+/).filter(Boolean).length >= minW;
        })
      );
      const scene3Clean = (antiqueResult.scenes[2]?.beats || []).every(
        (b) => !/\bmusic\s+box\b/i.test(b.imagePrompt) && !/\b(?:lifting|gripping|winding)\b/i.test(b.imagePrompt)
      );
      const scene5HasVelvetShelf = (antiqueResult.scenes[4]?.beats || []).every(
        (b) => /\bvelvet-lined\s+shelf\b/i.test(b.imagePrompt) && /\bVelvet-Lined\s+Shelf:/i.test(b.imagePrompt)
      );
      const etherealOnlyInGarden = antiqueResult.scenes.every((sc) =>
        sc.beats.every((b) => {
          const isGarden = b.locationId === 'memory_garden' || /\bAt\s+Memory\s+Garden\b/i.test(b.imagePrompt);
          return isGarden ? /\bethereal\b/i.test(b.imagePrompt) : !/\bethereal\b/i.test(b.imagePrompt);
        })
      );
      const noSoundOrQuill = allAntiquePrompts.every(
        (p) => detectSoundWordsInImagePrompt(p).length === 0 && !/\bquill\b/i.test(p)
      );
      const s10Beats = antiqueResult.scenes[9]?.beats || [];
      const s10Distinct =
        s10Beats.length >= 2 &&
        s10Beats[s10Beats.length - 1].imagePrompt !== s10Beats[s10Beats.length - 2].imagePrompt &&
        /\bkey\b/i.test(s10Beats[s10Beats.length - 1].imagePrompt);
      const remainingAntiqueIssues = validateContinuityAndLedger(
        antiqueResult.scenes,
        antiqueResult.storyBible!,
        'image'
      );

      assert(
        antiqueRepairCallCount === 3 &&
          noPlaceholders &&
          noInsideExterior &&
          allBodiesValidLength &&
          scene3Clean &&
          scene5HasVelvetShelf &&
          etherealOnlyInGarden &&
          noSoundOrQuill &&
          s10Distinct &&
          remainingAntiqueIssues.length === 0,
        'Part 13 Antique Shop E2E',
        'Repairs failing beats (1 call per failing beat) and passes all 11 Part 13 enforcement checks cleanly',
        `repairCalls=${antiqueRepairCallCount}, remaining=${JSON.stringify(remainingAntiqueIssues)}`
      );
    } finally {
      globalThis.fetch = origFetchForAntique;
    }
  }

  // ============================================================================
  // TEST SUITE 16: PART 14 CLOCKMAKER ENFORCEMENT (RULES 1-9 + E2E REPAIR)
  // ============================================================================
  console.log('\n--- Suite 16: Part 14 Clockmaker Enforcement ---');
  {
    // 16.1 Rule 9 Exact Splitter Unit Tests + Full 8-Scene Clockmaker Story
    const clockmakerSentences = [
      'The clockmaker lived in a tower that leaned slightly to the left, defying both physics and local zoning laws.',
      'Arthur spent his days assembling gears smaller than a grain of sand.',
      'He was not building clocks to tell time, but to capture it.',
      'Each timepiece was crafted to trap a single, perfect moment: the scent of rain on hot pavement, the first laugh of a newborn, the quiet hesitation before a first kiss.',
      'One Tuesday, a woman arrived at his door, clutching a broken pocket watch that did not belong to this century.',
      'She asked him to repair it, but Arthur refused.',
      'He knew that watch contained a moment meant to stay lost.',
      "He gently returned it to her hands, watched her walk back into the fog, and finally understood that his life's work was meant to be fleeting, not preserved.",
    ];
    const clockmakerStory = clockmakerSentences.join(' ');
    const parsedClockSentences = splitTextIntoSentences(clockmakerStory);
    const forbiddenTrailing = new Set(['than', 'a', "his life's", 'meant', 'contained', 'broken pocket', 'smaller']);
    let allClockJoinExact = true;
    let anyForbiddenClockCut = false;
    let pocketWatchSplit = false;
    const themeEndingBeats = splitSentenceIntoPhraseBeats(clockmakerSentences[7]);

    for (const sent of parsedClockSentences) {
      const beats = splitSentenceIntoPhraseBeats(sent);
      try {
        assertSceneBeatsJoinToNarration(sent, beats);
      } catch {
        allClockJoinExact = false;
      }
      for (let i = 0; i < beats.length - 1; i++) {
        const inv = hasInvalidSplitEnding(beats[i], beats[i + 1]);
        const low = beats[i].toLowerCase().trim();
        const lastW = low.replace(/[^a-z']+$/g, '').split(/\s+/).pop() || '';
        const lastTwoW = low.replace(/[^a-z'\s]+$/g, '').split(/\s+/).slice(-2).join(' ');
        if (
          inv.invalid ||
          forbiddenTrailing.has(lastW) ||
          forbiddenTrailing.has(lastTwoW) ||
          low.endsWith("life's")
        ) {
          anyForbiddenClockCut = true;
        }
        if (lastW === 'pocket' && /^watch\b/i.test(beats[i + 1].trim())) {
          pocketWatchSplit = true;
        }
      }
    }
    assert(
      parsedClockSentences.length === 8 &&
        allClockJoinExact &&
        !anyForbiddenClockCut &&
        !pocketWatchSplit &&
        themeEndingBeats.length <= 5 &&
        /understood that his life's work was meant to be fleeting, not preserved\.$/i.test(
          themeEndingBeats[themeEndingBeats.length - 1] || ''
        ),
      'Part 14 Rule 9 Splitter',
      'Splits all 8 clockmaker sentences cleanly with pocket watch intact, zero forbidden cuts (than/a/his life\'s/meant/contained/broken pocket), and merged theme closing',
      `anyBad=${anyForbiddenClockCut}, pocketSplit=${pocketWatchSplit}, s8=${themeEndingBeats.join(' | ')}`
    );

    // 16.2 Deterministic Sanitizers, Deduplication, Out-Of-Place Watch, & Duplicate Location Merge
    const mentalSample =
      'Arthur stands Grave, his expression one of profound, melancholic realization and purpose, while he contemplates the concept of time, emphasizing the permanence of the tower versus the transience of his gear-work.';
    const mentalClean = sanitizeMentalStatesToVisibleCues(mentalSample);
    const remainingMental = detectMentalStateWords(mentalClean);

    const dupCloak = deduplicateLockClauses('Tall woman, dark blue wool cloak, hood, leather boots, midnight blue wool cloak, eyes');
    const cloakOccurrences = (dupCloak.match(/\b(?:cloak|mantle)\b/gi) || []).length;

    const malLockRaw = 'Slender, pale hand a metallic object, dark wool cloak, pale sharp';
    const malDetected = hasMalformedLockFragment(malLockRaw);
    const malCleaned = dropMalformedLockFragments(malLockRaw);

    const detectedInsets = extractMomentInsetsFromNarration(clockmakerSentences[3]);
    const detectedPunchlines = detectVisualPunchlines(`${clockmakerSentences[0]} ${clockmakerSentences[1]}`);

    const preMergeBible: StoryBible = {
      cast: [
        {
          id: 'arthur',
          name: 'Arthur The Clockmaker',
          role: 'Master clockmaker',
          visualLock: 'Weathered bearded man with grey hair, iron headband, heavy leather tunic, leather apron, and heavy boots.',
          shortLock: 'weathered bearded man, grey beard, iron headband, leather apron',
          handsLock: 'calloused ink-stained fingers and dirt-rimmed fingernails',
          bootsLock: 'heavy scuffed leather boots with mud-caked soles',
          firstSceneIndex: 1,
        },
        {
          id: 'traveler',
          name: 'The Traveler',
          role: 'Mysterious visitor',
          visualLock: 'Tall woman wearing dark midnight blue wool cloak with hood, sharp pale face, durable leather travel boots.',
          shortLock: 'tall woman, midnight blue wool cloak, hooded pale face, durable leather boots',
          handsLock: 'pale slender fingers with crisp cuffs',
          bootsLock: 'durable scuffed dark leather travel boots',
          firstSceneIndex: 5,
        },
      ],
      props: [
        {
          id: 'broken_pocket_watch',
          name: 'Broken Pocket Watch',
          shortLock: 'tarnished bronze pocket watch with etched runic engravings and cracked glass',
          detailLock: 'etched runic engravings on bronze rim, archaic design',
          firstSceneIndex: 5,
        },
      ],
      locations: [
        {
          id: 'leaning_tower_exterior',
          name: 'Leaning Tower Exterior',
          visualLock: 'Crooked grey granite tower with rusted iron door bands.',
        },
        {
          id: 'clockmaker_tower_interior',
          name: 'Clockmaker Tower Interior',
          visualLock: 'Circular stone room filled with hanging brass and iron clocks.',
        },
        {
          id: 'clockmaker_tower_exterior',
          name: 'Clockmaker Tower Exterior',
          visualLock: 'Vertical slate tower with archaic clockwork.',
        },
      ],
      events: ['Arthur builds moment-trapping clocks', 'A traveler brings an out-of-place broken watch', 'Arthur returns it'],
      withheld: [],
      forbidden: [],
      worldStyle: 'Gritty viking-era craftsmanship photorealism',
      styleTag: 'Gritty, tactile, aged, melancholic, photoreal, rustic',
      colorPalette: 'Slate grey, rusted bronze, midnight blue, warm amber',
      lighting: 'Directional natural light',
      era: 'Viking-age fantasy era',
      styleFamily: 'photoreal',
      assumptions: [],
    };
    const mergedLocResult = mergeDuplicateLocations(preMergeBible);
    const mergedLocs = mergedLocResult.bible.locations;

    const baseClockBible: StoryBible = mergedLocResult.bible;
    const enrichedClockBible = ensureImpliedPropsAndLocationElements(
      baseClockBible,
      planNarrationClips({
        story: clockmakerStory,
        characterStyle: baseClockBible.worldStyle,
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
      }).plannedScenes
    );
    const enrichedWatch = enrichedClockBible.props?.find((p) => p.id === 'broken_pocket_watch');
    const watchIsCleanForeign = Boolean(
      enrichedWatch?.outOfPlace &&
        !/\b(?:runic|archaic|runes)\b/i.test(`${enrichedWatch.shortLock} ${enrichedWatch.detailLock || ''}`) &&
        /\b(?:machined|precision)\b/i.test(enrichedWatch.shortLock)
    );

    const repeatedShotAndBootTest = validateAndSanitizeBeat(
      {
        beatIndex: 3,
        shotType: 'Extreme Close-Up',
        cameraAngle: 'low-angle',
        view: 'detail',
        focusId: 'traveler',
        locationId: 'leaning_tower_exterior',
        lighting: 'overcast',
        castIds: ['traveler'],
        imagePrompt:
          'Extreme Close-Up, low-angle, Inside Leaning Tower Exterior under overcast light, Medium shot over-the-shoulder, foreground right, her leather travel boot pivots on wet moss-covered granite stone beside the threshold while diffuse misty daylight catches raindrops across weathered stone edges.',
      },
      { beatIndex: 3, textSpan: 'watched her walk', estimatedSeconds: 1.5 },
      enrichedClockBible,
      { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 8 }
    );

    assert(
      remainingMental.length === 0 &&
        cloakOccurrences === 1 &&
        malDetected &&
        malCleaned === 'dark wool cloak' &&
        detectedInsets.length === 3 &&
        detectedPunchlines.length >= 3 &&
        mergedLocs.length === 2 &&
        watchIsCleanForeign &&
        repeatedShotAndBootTest.imagePrompt.includes('At Leaning Tower Exterior') &&
        !/\bMedium\s+shot\s+over-the-shoulder\b/i.test(repeatedShotAndBootTest.imagePrompt.replace(/^Extreme Close-Up, low-angle, /, '')) &&
        !/\bpale\s+slender\s+fingers\b/i.test(repeatedShotAndBootTest.imagePrompt) &&
        /\bleather\s+travel\s+boots\b/i.test(repeatedShotAndBootTest.imagePrompt),
      'Part 14 Sanitizers & Enrichment',
      'Rewrites mental states, dedups duplicate cloaks, drops malformed fragments, merges duplicate tower exteriors, strips runic motifs from out-of-place watch, fixes Inside Exterior + comma-less shot repeat + boot crop lock',
      `mental=${remainingMental.join(',')}, cloaks=${cloakOccurrences}, mal=${malCleaned}, insets=${detectedInsets.length}, punch=${detectedPunchlines.length}, locs=${mergedLocs.length}, watchForeign=${watchIsCleanForeign}`
    );

    // 16.3 Broken Clockmaker Fixture Audit (Detects all Part 14 violation codes)
    const brokenClockBible: StoryBible = {
      ...baseClockBible,
      locations: [
        ...baseClockBible.locations,
        {
          id: 'clockmaker_tower_exterior',
          name: 'Clockmaker Tower Exterior',
          visualLock: 'Monolithic slate spiral tower with archaic clockwork.',
        },
      ],
    };
    const styleT = 'Gritty, tactile, aged, melancholic, photoreal, rustic.';
    const tail9 = 'Vertical 9:16 portrait composition. --ar 9:16';
    const brokenClockScenes: Scene[] = [
      {
        index: 1,
        narratorLine: clockmakerSentences[0],
        estimatedSeconds: 8.1,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The clockmaker lived',
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'leaning_tower_exterior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 2,
            imagePrompt: `Wide Establishing, eye-level, Inside Leaning Tower Exterior under overcast light, foreground center, Arthur stands motionless before the crooked granite tower walls that angle sharply overhead as coastal mist drifts across damp cobblestone steps under diffuse grey overcast light from the right. Details: Arthur The Clockmaker: weathered man, grey beard, leather tunic. ${styleT} ${tail9}`,
          },
        ],
      },
      {
        index: 2,
        narratorLine: clockmakerSentences[1],
        estimatedSeconds: 5.1,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Arthur spent his days assembling gears smaller than a grain of sand.',
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'clockmaker_tower_interior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 5.1,
            imagePrompt: `Close-Up, high-angle, Inside Clockmaker Tower Interior under overcast light, foreground center, Arthur hunches forward gazing downward at tiny brass tweezers gripping a minuscule wheel above wooden bench scratches illuminated from the upper left. Details: Arthur The Clockmaker: calloused ink-stained fingers. ${styleT} ${tail9}`,
          },
        ],
      },
      {
        index: 4,
        narratorLine: clockmakerSentences[3],
        estimatedSeconds: 10,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'the scent of rain on hot pavement,',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'clockmaker_tower_interior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 3,
            imagePrompt: `Medium Shot, eye-level, Inside Clockmaker Tower Interior under overcast light, foreground right, Arthur stands rigid facing his cluttered workbench, wiping persistent wood shavings and dust off timber planks with his leather apron under cool grey light from above. Details: Arthur The Clockmaker: weathered man, grey beard, iron headband. ${styleT} ${tail9}`,
          },
          {
            beatIndex: 2,
            textSpan: 'the first laugh of a newborn,',
            shotType: 'Close-Up',
            cameraAngle: 'over-the-shoulder',
            view: 'interior',
            locationId: 'clockmaker_tower_interior',
            lighting: 'amber',
            castIds: ['arthur'],
            estimatedSeconds: 3,
            imagePrompt: `Close-Up, over-the-shoulder, Inside Clockmaker Tower Interior under amber light, midground left, Arthur leans closely gazing down at dark timber planks while brushing sawdust away beside brass tweezers illuminated by warm amber light from upper right. Details: Arthur The Clockmaker: weathered man, grey beard, iron headband. ${styleT} ${tail9}`,
          },
        ],
      },
      {
        index: 5,
        narratorLine: clockmakerSentences[4],
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'One Tuesday, a woman arrived at his door,',
            shotType: 'Wide Establishing',
            cameraAngle: 'low-angle',
            view: 'exterior',
            locationId: 'leaning_tower_exterior',
            lighting: 'amber',
            castIds: ['traveler'],
            estimatedSeconds: 3,
            imagePrompt: `Wide Establishing, low-angle, At Leaning Tower Exterior under amber light, midground left, The Traveler approaches slowly through mist gazing at the leaning iron tower masonry before a heavy timber door illuminated from the upper left. Details: The Traveler: tall woman, dark blue wool cloak, midnight blue wool cloak, pale sharp. ${styleT} ${tail9}`,
          },
          {
            beatIndex: 2,
            textSpan: 'clutching a broken pocket watch that did not belong to this century.',
            shotType: 'Close-Up',
            cameraAngle: 'over-the-shoulder',
            view: 'exterior',
            locationId: 'leaning_tower_exterior',
            lighting: 'amber',
            castIds: ['arthur', 'traveler'],
            visibleIds: ['broken_pocket_watch'],
            estimatedSeconds: 5,
            imagePrompt: `Close-Up, over-the-shoulder, Medium shot over-the-shoulder, At Leaning Tower Exterior under amber light, foreground left, Arthur gazes at the broken pocket watch while dirt-rimmed fingers trace etched runic engravings along its archaic bronze rim illuminated from upper left. Details: The Traveler: pale hand a metallic object. Broken Pocket Watch: Etched runic engravings on bronze rim. ${styleT} ${tail9}`,
          },
        ],
      },
      {
        index: 7,
        narratorLine: clockmakerSentences[6],
        estimatedSeconds: 4.7,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'He knew that watch contained a moment meant to stay lost.',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'clockmaker_tower_interior',
            lighting: 'amber',
            castIds: ['arthur'],
            estimatedSeconds: 4.7,
            imagePrompt: `Medium Shot, high-angle, Inside Clockmaker Tower Interior under amber light, foreground center, Arthur leans forward gazing at cluttered iron gears on his workbench, his expression grave as he realizes the dangerous nature under amber light from upper left. Details: Arthur The Clockmaker: weathered man, grey beard, iron headband. ${styleT} ${tail9}`,
          },
        ],
      },
      {
        index: 8,
        narratorLine: clockmakerSentences[7],
        estimatedSeconds: 10,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'watched her walk',
            shotType: 'Extreme Close-Up',
            cameraAngle: 'low-angle',
            view: 'detail',
            focusId: 'traveler',
            locationId: 'leaning_tower_exterior',
            lighting: 'overcast',
            castIds: ['traveler'],
            estimatedSeconds: 2,
            imagePrompt: `Extreme Close-Up, low-angle, At Leaning Tower Exterior under overcast light, foreground right, The Traveler pivots her scuffed travel boot downward over wet moss-covered granite stone beside the dark threshold illuminated from upper left. Details: The Traveler: pale slender fingers, gold ring. ${styleT} ${tail9}`,
          },
          {
            beatIndex: 2,
            textSpan: 'back into the fog,',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            focusId: 'arthur',
            locationId: 'leaning_tower_exterior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 2,
            imagePrompt: `Wide Shot, eye-level, At Leaning Tower Exterior under overcast light, midground left, Arthur stands motionless facing the empty misty road while thick fog coils past grey granite blocks under cool light from above. Details: Arthur The Clockmaker: weathered man, grey beard. ${styleT} ${tail9}`,
          },
          {
            beatIndex: 3,
            textSpan: 'and finally understood',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            focusId: 'arthur',
            locationId: 'leaning_tower_exterior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 2,
            imagePrompt: `Medium Shot, eye-level, At Leaning Tower Exterior under overcast light, midground left, Arthur stands silently staring outward toward distant coastal fog as grey granite masonry rises beside him under cool diffuse sky light from above. Details: Arthur The Clockmaker: weathered man, grey beard. ${styleT} ${tail9}`,
          },
          {
            beatIndex: 4,
            textSpan: "that his life's work was meant to be fleeting, not preserved.",
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            view: 'exterior',
            focusId: 'arthur',
            locationId: 'leaning_tower_exterior',
            lighting: 'overcast',
            castIds: ['arthur'],
            estimatedSeconds: 4,
            imagePrompt: `Wide Shot, low-angle, At Leaning Tower Exterior under overcast light, midground left, Arthur stands small beneath weathered granite stonework gazing out toward the mist under cool diffuse overcast daylight from overhead. Details: Arthur The Clockmaker: weathered man, grey beard. ${styleT} ${tail9}`,
          },
        ],
      },
    ];

    const brokenClockIssues = validateContinuityAndLedger(brokenClockScenes, brokenClockBible, 'image');
    const brokenClockCodes = new Set(brokenClockIssues.map((iss) => iss.code));
    const expectedClockCodes: ContinuityIssueRecord['code'][] = [
      'duplicate_location',
      'wrong_location_preposition',
      'overcast_light_conflict',
      'scene_lighting_flip',
      'material_contradiction',
      'mental_state_in_prompt',
      'broken_lock_or_sentence',
      'wrong_entity_detail_lock',
      'out_of_place_mismatch',
      'missing_key_object',
      'missing_moment_inset',
      'missing_theme_motif',
      'consecutive_duplicate_state',
      'missing_visual_proxy',
      'lean_mismatch',
      'repeated_sentence',
    ];
    const missingAuditCodes = expectedClockCodes.filter((c) => !brokenClockCodes.has(c));
    assert(
      missingAuditCodes.length === 0,
      'Part 14 Broken Fixture Audit',
      'Detects every Part 14 violation code across the broken Clockmaker storyboard',
      missingAuditCodes.length > 0 ? `Missing codes: ${missingAuditCodes.join(', ')}` : `found=${brokenClockCodes.size} distinct codes`
    );

    // 16.4 Full Clockmaker E2E Pipeline Test (3 failing beats -> 1 repair call per failing beat -> 0 remaining issues)
    const origFetchClock = globalThis.fetch;
    let clockRepairCalls = 0;
    try {
      const clockPlan = planNarrationClips({
        story: clockmakerStory,
        characterStyle: 'Gritty viking-era craftsmanship photorealism',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
      });

      globalThis.fetch = (async (_url: any, init: any) => {
        const bodyObj = JSON.parse(String(init?.body || '{}'));
        const bodyStr = JSON.stringify(bodyObj);
        let payloadObj: any;

        if (bodyStr.includes('Produce the JSON Story Bible')) {
          payloadObj = {
            cast: [
              {
                id: 'arthur',
                name: 'Arthur The Clockmaker',
                role: 'Master clockmaker',
                visualLock: 'Weathered bearded man with grey beard, iron headband, heavy leather tunic, leather apron, heavy boots.',
                shortLock: 'weathered man, grey beard, iron headband, leather tunic, leather apron',
                exteriorLock: 'weathered man, grey beard, iron headband, heavy leather tunic',
                interiorLock: 'weathered man, grey beard, iron headband, stained leather apron',
                faceLock: 'weathered lined skin, grey beard, iron headband across brow',
                handsLock: 'calloused ink-stained fingers, dirt-rimmed fingernails',
                bootsLock: 'heavy scuffed leather boots, mud-dusted soles',
                detailLock: 'calloused ink-stained fingers, dirt-rimmed fingernails',
                signature: ['grey beard', 'iron headband', 'leather apron'],
                firstSceneIndex: 1,
              },
              {
                id: 'traveler',
                name: 'The Traveler',
                role: 'Mysterious visitor',
                visualLock: 'Tall woman in hooded midnight blue wool cloak, dark blue wool cloak, pale sharp eyes, durable leather travel boots.',
                shortLock: 'tall woman, midnight blue wool cloak, pale sharp eyes, durable boots',
                exteriorLock: 'tall woman, hooded midnight blue wool cloak, durable leather travel boots',
                interiorLock: 'tall woman, hooded midnight blue wool cloak, pale sharp eyes',
                faceLock: 'pale shadowed face beneath hood, sharp dark eyes',
                handsLock: 'pale slender fingers emerging from midnight blue wool sleeve cuffs',
                bootsLock: 'durable scuffed dark leather travel boots',
                detailLock: 'pale shadowed face, midnight blue wool cloak hood',
                signature: ['midnight blue wool cloak', 'pale sharp eyes'],
                firstSceneIndex: 5,
              },
            ],
            props: [
              {
                id: 'broken_pocket_watch',
                name: 'Broken Pocket Watch',
                outOfPlace: true,
                shortLock: 'tarnished bronze pocket watch, cracked clear crystal, frozen hands, precision machined steel gears',
                exteriorLock: 'tarnished bronze pocket watch, cracked clear crystal, frozen hands, precision machined steel gears',
                interiorLock: 'tarnished bronze pocket watch, cracked clear crystal, frozen hands, precision machined steel gears',
                detailLock: 'cracked clear crystal, frozen fine steel hands, precision machined gear teeth',
                firstSceneIndex: 5,
              },
            ],
            locations: [
              {
                id: 'leaning_tower_exterior',
                name: 'Leaning Tower Exterior',
                visualLock: 'Crooked grey granite stone tower with narrow arrow slits, heavy timber door reinforced with rusted iron bands.',
                exteriorLock: 'crooked grey granite tower, vertical timber door frame, rusted iron bands',
                fixedElements: ['timber door', 'rusted iron bands', 'granite stonework', 'door frame'],
              },
              {
                id: 'clockmaker_tower_interior',
                name: 'Clockmaker Tower Interior',
                visualLock: 'Cramped circular granite workshop lined with wooden shelves, hundreds of hanging brass and iron clocks, heavy wooden workbench.',
                interiorLock: 'circular workshop, hanging brass and iron clocks, cluttered wooden shelves',
                fixedElements: ['wooden workbench', 'clocks', 'pendulums', 'wooden shelves'],
              },
            ],
            whereabouts: [
              { sceneIndex: 1, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'leaning_tower_exterior', place: 'Leaning Tower Exterior', insideOutside: 'outside', suited: 'unsuited' },
              { sceneIndex: 2, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 3, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 4, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 5, castId: 'traveler', castName: 'The Traveler', locationId: 'leaning_tower_exterior', place: 'Leaning Tower Exterior', insideOutside: 'outside', suited: 'unsuited' },
              { sceneIndex: 5, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'leaning_tower_exterior', place: 'Leaning Tower Exterior', insideOutside: 'outside', suited: 'unsuited' },
              { sceneIndex: 6, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 6, castId: 'traveler', castName: 'The Traveler', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 7, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'clockmaker_tower_interior', place: 'Clockmaker Tower Interior', insideOutside: 'inside', suited: 'unsuited' },
              { sceneIndex: 8, castId: 'arthur', castName: 'Arthur The Clockmaker', locationId: 'leaning_tower_exterior', place: 'Leaning Tower Exterior', insideOutside: 'outside', suited: 'unsuited' },
              { sceneIndex: 8, castId: 'traveler', castName: 'The Traveler', locationId: 'leaning_tower_exterior', place: 'Leaning Tower Exterior', insideOutside: 'outside', suited: 'unsuited' },
            ],
            motifs: ['hanging brass clocks', 'swinging pendulums', 'cluttered wooden shelves'],
            events: ['Leaning tower setup', 'Gears smaller than sand', 'Moment insets', 'Traveler brings foreign watch', 'Arthur returns watch'],
            withheld: [],
            forbidden: ['runic watch engravings'],
            worldStyle: 'Gritty viking-era craftsmanship photorealism',
            styleTag: 'Gritty, tactile, aged, melancholic, photoreal, historical, rustic',
            colorPalette: 'Slate grey, rusted bronze, midnight blue, warm amber',
            lighting: 'Directional natural light',
            era: 'Viking-age fantasy era',
            payoffImage: 'Stopped clocks and open shelves seen past the open tower doorway into coastal fog',
            spatialMap: 'Tower exterior on coastal rock, interior shelves along circular granite wall, workbench center.',
            assumptions: [],
          };
        } else if (bodyStr.includes('Repair ONLY the single flagged storyboard beat')) {
          clockRepairCalls++;
          const sMatch = bodyStr.match(/TARGET Scene (\d+) Beat (\d+):/);
          const sIdx = Number(sMatch?.[1] || 1);
          const bIdx = Number(sMatch?.[2] || 1);
          if (sIdx === 1) {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 1,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: 'Wide Establishing',
                      cameraAngle: 'eye-level',
                      view: 'exterior',
                      focusId: 'arthur',
                      lighting: 'overcast',
                      castIds: ['arthur'],
                      locationId: 'leaning_tower_exterior',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        'At Leaning Tower Exterior under overcast light, foreground left, Arthur stands braced with his leather tunic beside the crooked grey granite tower leaning slightly to the left against a vertical door frame while an official zoning notice hangs nailed to the heavy timber door beneath diffuse daylight from above.',
                    },
                  ],
                },
              ],
            };
          } else if (sIdx === 4) {
            const spanText = bodyStr.toLowerCase();
            const isRain = spanText.includes('rain') || spanText.includes('pavement') || spanText.includes('scent') || bIdx <= 4;
            const isNewborn = spanText.includes('newborn') || spanText.includes('laugh') || bIdx === 5;
            const promptText = isRain
              ? 'Inside Clockmaker Tower Interior under amber light, foreground right, Arthur cradles an open brass watch crystal upward with ink-stained fingers, revealing misting rain droplets steaming off dark hot stone pavement framed inside the curved glass beside motionless wall clocks illuminated from the upper left.'
              : isNewborn
                ? 'Inside Clockmaker Tower Interior under amber light, foreground right, Arthur cradles an open brass watch crystal upward with ink-stained fingers, revealing a smiling swaddled newborn laughing inside the curved glass beside motionless wall clocks illuminated from the upper left.'
                : 'Inside Clockmaker Tower Interior under amber light, foreground right, Arthur gazes down into an open glass timepiece housing two young profiles leaning inches apart before a first kiss trapped inside the crystal beside brass gears under warm light.';
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 4,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: 'Extreme Close-Up',
                      cameraAngle: 'high-angle',
                      view: 'detail',
                      focusId: 'arthur',
                      lighting: 'amber',
                      castIds: ['arthur'],
                      locationId: 'clockmaker_tower_interior',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: promptText,
                    },
                  ],
                },
              ],
            };
          } else {
            payloadObj = {
              scenes: [
                {
                  sceneIndex: 7,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: 'Close-Up',
                      cameraAngle: 'eye-level',
                      view: 'interior',
                      focusId: 'broken_pocket_watch',
                      lighting: 'amber',
                      castIds: ['arthur'],
                      locationId: 'clockmaker_tower_interior',
                      visibleIds: ['broken_pocket_watch'],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt:
                        'Inside Clockmaker Tower Interior under amber light, foreground left, Arthur lowers his brow and sets his weathered jaw while resting dirt-rimmed fingertips beside the tarnished Broken Pocket Watch on the oak workbench amidst hanging clocks under warm amber aperture light from upper left.',
                    },
                  ],
                },
              ],
            };
          }
        } else {
          const placementPool = [
            'foreground left',
            'midground right',
            'foreground right',
            'midground left',
            'background left',
            'background right',
          ];
          const scenesPayload = clockPlan.plannedScenes
            .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
            .map((ps) => ({
              sceneIndex: ps.index,
              effectLevel: 1,
              beats: ps.beats.map((b, idx) => {
                const shotTypes = ['Wide Establishing', 'Medium Shot', 'Close-Up', 'Wide Shot', 'Extreme Close-Up'];
                const angles = ['eye-level', 'low-angle', 'high-angle', 'over-the-shoulder'];
                const shotType = idx === 0 && ps.beats.length > 1 ? 'Wide Establishing' : shotTypes[(ps.index + idx) % shotTypes.length];
                const cameraAngle = angles[(ps.index + idx) % angles.length];
                const priorBeats = clockPlan.plannedScenes
                  .filter((p) => p.index < ps.index)
                  .reduce((s, p) => s + p.beats.length, 0);
                const placement = placementPool[(priorBeats + idx) % placementPool.length];

                // Deliberately inject 3 failing beats across batches so 1-repair-call-per-failing-beat triggers cleanly
                if (ps.index === 1 && idx === 0) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Wide Establishing',
                    cameraAngle: 'eye-level',
                    view: 'exterior',
                    focusId: 'arthur',
                    lighting: 'overcast',
                    castIds: ['arthur'],
                    locationId: 'leaning_tower_exterior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'Inside Leaning Tower Exterior under overcast light, foreground center, Arthur stands braced facing the crooked grey granite tower walls angling sharply overhead across damp coastal turf under diffuse cool sky daylight from the upper right.', // Deliberate defect: no zoning notice, no slight leftward lean vs vertical door frame!
                  };
                }
                if (ps.index === 4 && idx === 2) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Medium Shot',
                    cameraAngle: 'eye-level',
                    view: 'interior',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'Inside Clockmaker Tower Interior under amber light, midground right, Arthur stands rigid before his workbench wiping wood shavings and dust off dark timber planks with his leather apron beside hanging iron clocks under warm light from upper left.', // Deliberate defect: workshop chore instead of rain-on-hot-pavement inset!
                  };
                }
                if (ps.index === 7 && idx === 0) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Medium Shot',
                    cameraAngle: 'high-angle',
                    view: 'interior',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt:
                      'Inside Clockmaker Tower Interior under amber light, foreground center, Arthur hunches forward gazing downward at iron tools scattered across oak planks, his expression solemn as he realizes the peril beneath warm directional light from the left.', // Deliberate defect: misses watch + contains mental-state word!
                  };
                }

                if (ps.index === 1) {
                  const s1Pose = idx % 2 === 1 ? 'raises his weathered chin' : 'rests one calloused hand';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'exterior',
                    focusId: 'arthur',
                    lighting: 'overcast',
                    castIds: ['arthur'],
                    locationId: 'leaning_tower_exterior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `At Leaning Tower Exterior under overcast light, ${placement}, Arthur ${s1Pose} gazing along the grey granite masonry leaning slightly left beside a straight vertical door frame while an official zoning notice stays nailed to the oak timber door beneath diffuse daylight from above.`,
                  };
                }
                if (ps.index === 2) {
                  const s2Pose = idx % 2 === 0 ? 'hunches patiently' : 'steadies his calloused fingers';
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx === 1 ? 'Extreme Close-Up' : shotType,
                    cameraAngle,
                    view: idx === 1 ? 'detail' : 'interior',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur ${s2Pose} gazing downward through dust-lit air as steel tweezers pinch a brass escapement tooth beside a single white grain of sand resting on his thumbtip beside hanging wall clocks under warm amber lamp light from upper left.`,
                  };
                }
                if (ps.index === 3) {
                  const s3Pose = idx % 2 === 0 ? 'leans gently' : 'cradles a round brass dial';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'interior',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur ${s3Pose} gazing toward rows of circular hanging clocks with slowed pendulums along the granite wall under directional warm amber window light streaming from the upper right.`,
                  };
                }
                if (ps.index === 4) {
                  const spanLow = b.textSpan.toLowerCase();
                  let actionBody = '';
                  if (/rain|pavement|scent/i.test(spanLow)) {
                    actionBody = `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur tilts an open brass watch crystal upward with ink-stained fingertips while gazing steadily down at dark workbench timber, revealing misting rain droplets steaming off dark hot stone pavement framed inside the curved glass beside motionless wall clocks illuminated from the upper left.`;
                  } else if (/newborn|laugh/i.test(spanLow)) {
                    actionBody = `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur leans forward gazing down into a gleaming watch crystal cupping a tiny swaddled newborn laughing in warm gold light framed inside the curved glass beside brass gears on his workbench under amber light from upper left.`;
                  } else if (/kiss|hesitation|before|quiet/i.test(spanLow)) {
                    actionBody = `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur steadies an engraved timepiece lens in ink-stained fingertips while gazing toward the dial, showing two young profiles leaning inches apart before a first kiss trapped inside the curved crystal under warm directional amber glow from the right.`;
                  } else {
                    const s4Verb = idx % 2 === 0 ? 'lifts' : 'turns';
                    actionBody = `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur ${s4Verb} a curved brass lens downward while gazing toward hanging brass clock pendulums along the circular granite wall under concentrated warm amber light from the upper left.`;
                  }
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Extreme Close-Up',
                    cameraAngle: 'high-angle',
                    view: 'detail',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `${actionBody} Details: Arthur The Clockmaker: weathered man, grey beard, iron headband. ${styleT} ${tail9}`,
                  };
                }
                if (ps.index === 5) {
                  const s5Pose = idx % 2 === 0 ? 'approaches steadily' : 'holds out the tarnished watch';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'exterior',
                    focusId: 'broken_pocket_watch',
                    lighting: 'overcast',
                    castIds: ['traveler', 'arthur'],
                    locationId: 'leaning_tower_exterior',
                    visibleIds: ['broken_pocket_watch'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `At Leaning Tower Exterior under overcast light, ${placement}, The Traveler ${s5Pose} gazing toward Arthur at the heavy granite doorway while presenting the foreign Broken Pocket Watch with cracked clear crystal and precision machined steel gears beneath cool overcast sky light from above.`,
                  };
                }
                if (ps.index === 6) {
                  const s6Pose = idx % 2 === 0 ? 'steps backward' : 'folds his calloused arms';
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: 'interior',
                    focusId: 'arthur',
                    lighting: 'amber',
                    castIds: ['arthur', 'traveler'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: ['broken_pocket_watch'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur ${s6Pose} turning his brow away from The Traveler and the foreign Broken Pocket Watch resting between them near cluttered shelves of clocks under directional warm amber light from upper left.`,
                  };
                }
                if (ps.index === 7) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType,
                    cameraAngle,
                    view: idx === ps.beats.length - 1 ? 'detail' : 'interior',
                    focusId: 'broken_pocket_watch',
                    lighting: 'amber',
                    castIds: ['arthur'],
                    locationId: 'clockmaker_tower_interior',
                    visibleIds: ['broken_pocket_watch'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Clockmaker Tower Interior under amber light, ${placement}, Arthur steadies his bowed head beside the cracked Broken Pocket Watch resting untouched on dark timber beneath hanging brass clocks under amber light from the upper right.`,
                  };
                }
                // Scene 8 beats: return watch at door -> boot detail -> fog retreat -> clock/pendulum motif closing
                const s8Span = b.textSpan.toLowerCase();
                if (/walk/i.test(s8Span)) {
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Extreme Close-Up',
                    cameraAngle: 'low-angle',
                    view: 'detail',
                    focusId: 'traveler',
                    locationId: 'leaning_tower_exterior',
                    lighting: 'overcast',
                    castIds: ['traveler'],
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `At Leaning Tower Exterior under overcast light, ${placement}, The Traveler turns her scuffed dark travel boot downward across wet moss-covered granite slabs away from the heavy doorway under diffuse coastal sky light from the upper left.`,
                  };
                }
                if (/fog|fleeting|preserved|understood|life/i.test(s8Span)) {
                  const isFinalM = idx === ps.beats.length - 1;
                  return {
                    beatIndex: b.beatIndex,
                    shotType: isFinalM ? 'Wide Shot' : 'Medium Shot',
                    cameraAngle: isFinalM ? 'low-angle' : 'over-the-shoulder',
                    view: 'exterior',
                    focusId: isFinalM ? 'clockmaker_tower_interior' : 'traveler',
                    lighting: 'overcast',
                    castIds: isFinalM ? ['arthur'] : ['arthur', 'traveler'],
                    locationId: 'leaning_tower_exterior',
                    visibleIds: ['broken_pocket_watch'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: isFinalM
                      ? `At Leaning Tower Exterior under overcast light, ${placement}, Arthur rests calm hands by his apron gazing through the open doorway where stopped brass clocks and hanging pendulums line timber shelves beside coastal fog under pale sky light from above.`
                      : `At Leaning Tower Exterior under overcast light, ${placement}, The Traveler walks outward clutching the Broken Pocket Watch into swirling grey fog past the crooked tower window showing stopped wall clocks and motionless pendulums under diffuse daylight from upper right.`,
                  };
                }
                return {
                  beatIndex: b.beatIndex,
                  shotType,
                  cameraAngle,
                  view: 'exterior',
                  focusId: 'broken_pocket_watch',
                  lighting: 'overcast',
                  castIds: ['arthur', 'traveler'],
                  locationId: 'leaning_tower_exterior',
                  visibleIds: ['broken_pocket_watch'],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt: `At Leaning Tower Exterior under overcast light, ${placement}, Arthur extends steady ink-stained hands to place the foreign Broken Pocket Watch back into The Traveler's palm past idle timber-shelf clocks behind the open door under pale coastal light from above.`,
                };
              }),
            }));
          payloadObj = { scenes: scenesPayload };
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const clockResult = await executeDirectPipeline(
        {
          story: clockmakerStory,
          characterStyle: 'Gritty viking-era craftsmanship photorealism',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'image',
          modelQuality: 'lite',
        },
        'AIzaSyMockClockTestKey12345'
      );

      const allClockPrompts = clockResult.scenes.flatMap((s) => s.beats.map((b) => b.imagePrompt));
      const noInsideTowerExt = allClockPrompts.every((p) => !/\bInside\s+Leaning\s+Tower\s+Exterior\b/i.test(p));
      const noInteriorOvercast = clockResult.scenes.every((sc) =>
        sc.beats.every((b) => {
          const isInt = b.view === 'interior' || b.locationId === 'clockmaker_tower_interior';
          return !isInt || (b.lighting !== 'overcast' && !/\bovercast\b/i.test(b.imagePrompt.split(/\bDetails:\s*/i)[0] || ''));
        })
      );
      const s4ActionAll = (clockResult.scenes[3]?.beats || []).map((b) => b.imagePrompt.split(/\bDetails:\s*/i)[0] || '').join(' ');
      const s4HasAllInsets =
        /\brain\b[^.]{0,50}\bpavement\b/i.test(s4ActionAll) &&
        /\bnewborn\b/i.test(s4ActionAll) &&
        /\bkiss\b/i.test(s4ActionAll);
      const s7HasWatch = (clockResult.scenes[6]?.beats || []).some(
        (b) => /\bBroken\s+Pocket\s+Watch\b/i.test(b.imagePrompt) && /\bBroken\s+Pocket\s+Watch:/i.test(b.imagePrompt)
      );
      const s8ClockMotifCount = (clockResult.scenes[7]?.beats || []).filter((b) =>
        /\b(?:clocks?|pendulums?|shelves)\b/i.test(b.imagePrompt.split(/\bDetails:\s*/i)[0] || '')
      ).length;
      const noRunicOnWatch = allClockPrompts.every((p) => {
        const watchSeg = p.match(/Broken Pocket Watch:\s*([^.]+)/i)?.[1] || '';
        return !/\b(?:runic|runes|archaic)\b/i.test(watchSeg);
      });
      const zeroMentalInStrippedBodies = clockResult.scenes.every((sc) =>
        sc.beats.every((b) => {
          const bodyOnly = b.imagePrompt
            .replace(/\s*Gritty,\s*tactile,\s*aged,\s*melancholic[^.]*\./i, '')
            .replace(/\s*Vertical 9:16 portrait composition\. --ar 9:16$/i, '');
          return detectMentalStateWords(bodyOnly).length === 0;
        })
      );
      const remainingClockIssues = validateContinuityAndLedger(
        clockResult.scenes,
        clockResult.storyBible!,
        'image'
      );

      assert(
        clockRepairCalls >= 3 && clockRepairCalls <= 6 &&
          clockResult.storyBible!.locations.length === 2 &&
          noInsideTowerExt &&
          noInteriorOvercast &&
          s4HasAllInsets &&
          s7HasWatch &&
          s8ClockMotifCount >= 2 &&
          noRunicOnWatch &&
          zeroMentalInStrippedBodies &&
          remainingClockIssues.length === 0,
        'Part 14 Clockmaker E2E',
        'Repairs failing beats (1 call per failing beat) and passes all 9 Part 14 enforcement rules cleanly',
        `repairCalls=${clockRepairCalls}, locs=${clockResult.storyBible!.locations.length}, insets=${s4HasAllInsets}, s7Watch=${s7HasWatch}, s8Clocks=${s8ClockMotifCount}, noRunic=${noRunicOnWatch}, noMental=${zeroMentalInStrippedBodies}, remaining=${JSON.stringify(remainingClockIssues)}`
      );
    } finally {
      globalThis.fetch = origFetchClock;
    }
  }

  // ============================================================================
  // SUITE 17: PART 15 MIDNIGHT TRAIN ENFORCEMENT
  // ============================================================================
  {
    const suite = '17. PART 15 MIDNIGHT TRAIN';
    const animeStyle =
      'Hand-drawn anime style featuring clean line work, vibrant cell shading, and an expressive, cinematic atmosphere consistent with classic mid-century animation.';
    const animeTag = '2D hand-drawn anime, cel-shaded, sharp lines, cinematic, melancholic mood.';
    const midnightSentences = [
      'The midnight train to nowhere never arrived at the scheduled station.',
      'Elias stood on the platform, his luggage packed with only a journal and a single silver key.',
      'The tracks hummed with a low, vibrating rhythm that shook the marrow in his bones.',
      'When the engine finally appeared, it was made of translucent steel and bathed in a pale blue light that cast no shadows.',
      'He boarded, finding the cabin empty except for a mirror hanging on the back wall.',
      'As the train gathered speed, Elias looked into the glass and saw not his reflection, but the life he had chosen not to live.',
      'He sat down, realized the train was not moving across land but across time, and placed the silver key into the lock that appeared on the cabin door.',
    ];
    const midnightStoryText = midnightSentences.join(' ');

    const midnightBibleBase: StoryBible = {
      cast: [
        {
          id: 'elias',
          name: 'Elias',
          role: 'Protagonist',
          visualLock: 'young man with messy dark hair, sharp jaw line, wearing a high-collared tan trench coat, charcoal scarf, dark trousers, sturdy leather boots',
          shortLock: 'Tan trench coat, charcoal scarf, dark trousers, sturdy leather boots',
          detailLock: 'Messy dark hair, sharp jaw line, cel-shaded collar, gloved sleeve cuff',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'leather_journal',
          name: 'Journal',
          shortLock: 'rectangular brown leather journal with gold-edged pages',
          detailLock: 'embossed brown leather journal with frayed ribbon bookmark',
          firstSceneIndex: 2,
        },
        {
          id: 'silver_key',
          name: 'Silver Key',
          shortLock: 'polished silver key with ornate bow',
          detailLock: 'narrow silver key blade with crisp cel highlights',
          stateVariants: [
            { state: 'in_satchel', lock: 'polished silver key tucked inside leather satchel pocket' },
            { state: 'in_hand', lock: 'polished silver key gripped in Elias right hand' },
            { state: 'inserted', lock: 'polished silver key inserted in brass cabin door keyhole' },
          ],
          firstSceneIndex: 2,
        },
        {
          id: 'translucent_steel_engine',
          name: 'Translucent Steel Engine',
          shortLock: 'locomotive engine of translucent steel with faint inner boiler gears glowing pale blue',
          detailLock: 'translucent steel casing showing internal rods and glowing pale blue core',
          firstSceneIndex: 4,
        },
        {
          id: 'wall_mirror',
          name: 'Mirror',
          shortLock: 'antique wooden-framed silver glass wall mirror',
          detailLock: 'carved wood mirror frame holding glowing silver glass',
          firstSceneIndex: 5,
        },
        {
          id: 'cabin_door_lock',
          name: 'Cabin Door Lock',
          shortLock: 'circular brass lock plate mounted on wooden cabin door',
          detailLock: 'circular brass lock plate with centered keyhole',
          stateVariants: [
            { state: 'plain_door', lock: 'plain unbroken dark wooden cabin door planks with no lock plate' },
            { state: 'lock_revealed', lock: 'circular brass lock plate materialized flush on wooden cabin door' },
            { state: 'inserted', lock: 'circular brass lock plate with silver key seated in keyhole' },
          ],
          firstSceneIndex: 7,
        },
      ],
      heroObjects: [
        {
          id: 'translucent_steel_engine',
          name: 'Translucent Steel Engine',
          sceneIndex: 4,
          requiredFeatures: ['translucent steel', 'inner mechanical parts', 'pale blue glow', 'vanishing shadows'],
          shadowProxyRequired: true,
        },
      ],
      alternateLife:
        'Warm sunlit kitchen where an older Elias laughs beside a dark-haired woman and young daughter setting ceramic bowls across an oak table beside steaming copper kettles.',
      styleVocabulary: deriveStyleVocabulary('illustration_2d', animeStyle),
      whereabouts: [
        { sceneIndex: 1, castId: 'elias', castName: 'Elias', locationId: 'station_platform', place: 'Station Platform', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 2, castId: 'elias', castName: 'Elias', locationId: 'station_platform', place: 'Station Platform', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 3, castId: 'elias', castName: 'Elias', locationId: 'station_platform', place: 'Station Platform', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 4, castId: 'elias', castName: 'Elias', locationId: 'station_platform', place: 'Station Platform', insideOutside: 'outside', suited: 'unsuited' },
        { sceneIndex: 5, castId: 'elias', castName: 'Elias', locationId: 'train_cabin', place: 'Train Cabin', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 6, castId: 'elias', castName: 'Elias', locationId: 'train_cabin', place: 'Train Cabin', insideOutside: 'inside', suited: 'unsuited' },
        { sceneIndex: 7, castId: 'elias', castName: 'Elias', locationId: 'train_cabin', place: 'Train Cabin', insideOutside: 'inside', suited: 'unsuited' },
      ],
      locations: [
        {
          id: 'station_platform',
          name: 'Station Platform',
          visualLock: 'Weathered concrete platform, black iron pillars, wooden benches, vintage ceiling station clock',
          fixedElements: ['concrete floor', 'iron support pillars', 'wooden benches', 'metal station clock'],
        },
        {
          id: 'train_cabin',
          name: 'Train Cabin',
          visualLock: 'Narrow train cabin with upholstered seats, small window, plain wooden door, antique wall mirror',
          fixedElements: ['upholstered seats', 'small window', 'wooden door', 'wall mirror'],
        },
      ],
      events: midnightSentences,
      withheld: ['cabin door lock'],
      forbidden: ['neon pink', 'modern digital screen'],
      worldStyle: animeStyle,
      styleTag: animeTag,
      colorPalette: 'Midnight blue, charcoal, silver, pale blue, earthy tan, ethereal violet, gold',
      lighting: 'cool moonlight and pale blue glow',
      era: 'Mid-twentieth century industrial period',
      styleFamily: 'illustration_2d',
      assumptions: ['Alternate life depicts sunlit family kitchen with dark-haired woman and young daughter.'],
    };

    // --- Test 17.1: Unit checks for Code Bugs 7a-7e, Prop State, Style Vocabulary, Hero Objects & Alternate Life ---
    {
      // 7a: Preserve "Narrow space", drop lowercase broken fragment "rrow space..." and N/A
      const cleanedNarrow = stripPlaceholderDetailsFromPrompt(
        'Details: Train Cabin: Narrow space, wooden door. Antique Shop Exterior: N/A. rrow space, upholstered seats. Station Platform: Concrete ground.'
      );
      const hasIntactNarrow = /Train Cabin:\s*Narrow space,\s*wooden door\./i.test(cleanedNarrow);
      const droppedBroken = !/\brrow space\b/i.test(cleanedNarrow) && !/\bN\/A\b/i.test(cleanedNarrow);

      // 7b, 7c, 7d, 7e + Req 3 & Req 8 via validateAndSanitizeBeat
      const sanitizedDirtyBeat = validateAndSanitizeBeat(
        {
          beatIndex: 1,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'station_platform',
          castIds: ['elias'],
          focusId: 'elias',
          lighting: 'cool moonlight light',
          imagePrompt:
            'Extreme Close-Up, eye-level, foreground left, facing down, Inside Station Platform under cool moonlight light, Close-up on Elias with neck muscles tense and pale skin tone, hairline scratch details, clean fingernails under bioluminescent light, Elias bears silver key in hand. Details: Elias: silver key in hand, pale skin tone. rrow space, broken tail',
        },
        { beatIndex: 1, textSpan: 'The tracks hummed with a low rhythm.', estimatedSeconds: 2.0 },
        midnightBibleBase,
        {
          format: 'short',
          generationMode: 'image',
          isI2V: false,
          sceneIndex: 3,
          sceneNarration: midnightSentences[2],
        }
      );
      const sp = sanitizedDirtyBeat.imagePrompt;
      const fixedLightLight = !/\blight\s+light\b|\bmoonlight\s+light\b/i.test(sp);
      const fixedInsidePlatform = /\bAt Station Platform\b/.test(sp) && !/\bInside Station Platform\b/i.test(sp);
      const fixedFieldOrder =
        /^Extreme Close-Up,\s*eye-level,\s*At Station Platform under [^,]+,\s*foreground left,\s*[^,]+,\s*/.test(sp);
      const strippedProseFraming = !/\bClose-up on\b/i.test(sp.split('Details:')[0].replace(/^[^,]+,\s*[^,]+,\s*/, ''));
      const strippedStandingKey = !/bears silver key in hand/i.test(sp) && !/silver key in hand/i.test(sp);
      const scrubbedAnimeWords =
        !/\b(?:neck muscles|skin tone|clean fingernails|hairline scratch details|bioluminescent|rrow space)\b/i.test(sp);

      // Helper checks
      const holdingCheck =
        isPropHoldingStateChange('holding silver key in hand', ['silver key in hand']) &&
        !isPropHoldingStateChange('drenched coat hem', ['soaked tan trench coat hem']);
      const plannedForHero = planNarrationClips({
        story: midnightStoryText,
        characterStyle: animeStyle,
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
      }).plannedScenes;
      const extractedHeroes = extractHeroObjectsFromNarration(plannedForHero);
      const concreteAltValid =
        isConcreteAlternateLife(midnightBibleBase.alternateLife) &&
        !isConcreteAlternateLife('A glowing golden city scene at sunset.');
      const fallbackAltValid = isConcreteAlternateLife(buildAlternateLifeFallback(plannedForHero, midnightBibleBase.cast));
      const paletteLightReject = !isLightWordAllowedInPalette('bioluminescent', midnightBibleBase, undefined, midnightStoryText);
      const scrubbedUnit = scrubBannedStyleVocabulary('neck muscles tense, clean fingernails, hairline scratch details', midnightBibleBase);
      const strippedLightUnit = stripNonAllowedLightWords('under bioluminescent light', midnightBibleBase, undefined, midnightStoryText);
      const ledgerEntries = buildObjectStatusLedger(plannedForHero, midnightBibleBase);
      const ledgerHasStates =
        ledgerEntries.some((e) => e.objectId === 'silver_key' && e.status === 'in_satchel') &&
        ledgerEntries.some((e) => e.objectId === 'silver_key' && e.status === 'inserted');

      assert(
        hasIntactNarrow &&
          droppedBroken &&
          fixedLightLight &&
          fixedInsidePlatform &&
          fixedFieldOrder &&
          strippedProseFraming &&
          strippedStandingKey &&
          scrubbedAnimeWords &&
          holdingCheck &&
          extractedHeroes.length === 1 &&
          extractedHeroes[0].shadowProxyRequired === true &&
          concreteAltValid &&
          fallbackAltValid &&
          paletteLightReject &&
          !/neck muscles|clean fingernails|hairline scratch details/i.test(scrubbedUnit) &&
          !/bioluminescent/i.test(strippedLightUnit) &&
          ledgerHasStates,
        suite,
        '17.1 Unit checks for Bugs 7a-7e, Prop State, Hero Object & Anime Vocabulary',
        `narrow=${hasIntactNarrow}, drop=${droppedBroken}, noLightLight=${fixedLightLight}, atPlat=${fixedInsidePlatform}, order=${fixedFieldOrder}, noProseFraming=${strippedProseFraming}, noStanding=${strippedStandingKey}, cleanAnime=${scrubbedAnimeWords}, heroes=${extractedHeroes.length}, ledger=${ledgerHasStates}, prompt=${sp}`
      );
    }

    // --- Test 17.2: Audit Broken Midnight Train Fixture Against validateContinuityAndLedger ---
    {
      const brokenScenes: Scene[] = [
        {
          index: 1,
          narratorLine: midnightSentences[0],
          estimatedSeconds: 4.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'The midnight train to nowhere never arrived at the scheduled station.',
              estimatedSeconds: 4.5,
              shotType: 'Wide Establishing',
              cameraAngle: 'eye-level',
              view: 'exterior',
              locationId: 'station_platform',
              lighting: 'cool moonlight',
              imagePrompt: `Wide Establishing, eye-level, At Station Platform under cool moonlight light, background center, looking toward empty tracks, Empty concrete platform beneath iron support pillars and dark tracks stretching away. Details: Station Platform: Concrete ground. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 2,
          narratorLine: midnightSentences[1],
          estimatedSeconds: 4.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'Elias stood on the platform,',
              estimatedSeconds: 2.2,
              shotType: 'Medium Shot',
              cameraAngle: 'eye-level',
              view: 'exterior',
              locationId: 'station_platform',
              castIds: ['elias'],
              lighting: 'moonlight',
              imagePrompt: `Medium Shot, eye-level, At Station Platform under moonlight, midground center, facing forward, Elias stands beside an iron pillar holding his worn satchel, Elias bears silver key in hand. Details: Elias: Tan trench coat, clean fingernails, silver key in hand. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
            {
              beatIndex: 2,
              textSpan: 'his luggage packed with only a journal and a single silver key.',
              estimatedSeconds: 2.3,
              shotType: 'Close-Up',
              cameraAngle: 'high-angle',
              view: 'exterior',
              locationId: 'station_platform',
              castIds: ['elias'],
              lighting: 'moonlight',
              imagePrompt: `Close-Up, high-angle, At Station Platform under moonlight, foreground center, looking down, Elias stands checking his open satchel containing a leather journal. Details: Elias: Slender fingers. rrow space, upholstered seats. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 3,
          narratorLine: midnightSentences[2],
          estimatedSeconds: 3.0,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'The tracks hummed with a low, vibrating rhythm that shook the marrow in his bones.',
              estimatedSeconds: 3.0,
              shotType: 'Extreme Close-Up',
              cameraAngle: 'eye-level',
              view: 'exterior',
              locationId: 'station_platform',
              castIds: ['elias'],
              lighting: 'moonlight',
              imagePrompt: `Extreme Close-Up, eye-level, Inside Station Platform under moonlight, foreground center, looking ahead, Elias braces as neck muscles tense with pale skin tone under bioluminescent light. Details: Elias: Messy dark hair. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 4,
          narratorLine: midnightSentences[3],
          estimatedSeconds: 4.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'When the engine finally appeared,',
              estimatedSeconds: 2.2,
              shotType: 'Wide Shot',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              focusId: 'elias',
              lighting: 'pale blue',
              imagePrompt: `Wide Shot, eye-level, Inside Train Cabin under pale blue light, midground right, facing window, Elias stands gripping the silver key to the brass cabin door lock as translucent steel patterns ripple across the door lock. Details: Elias: Tan trench coat. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
            {
              beatIndex: 2,
              textSpan: 'it was made of translucent steel and bathed in a pale blue light that cast no shadows.',
              estimatedSeconds: 2.3,
              shotType: 'Medium Shot',
              cameraAngle: 'low-angle',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              focusId: 'elias',
              lighting: 'pale blue',
              imagePrompt: `Medium Shot, low-angle, midground right, facing wall, Inside Train Cabin under pale blue light, Elias presses the wall panels glowing pale blue. Details: Elias: Tan trench coat. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 5,
          narratorLine: midnightSentences[4],
          estimatedSeconds: 3.0,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'He boarded, finding the cabin empty except for a mirror hanging on the back wall.',
              estimatedSeconds: 3.0,
              shotType: 'Wide Establishing',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              visibleIds: ['wall_mirror'],
              lighting: 'pale blue',
              imagePrompt: `Wide Establishing, eye-level, Inside Train Cabin under pale blue light, midground center, facing mirror, Elias steps inside seeing an antique mirror on the back wall. Details: Mirror: Carved wooden frame. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 6,
          narratorLine: midnightSentences[5],
          estimatedSeconds: 4.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'As the train gathered speed, Elias looked into the glass',
              estimatedSeconds: 2.2,
              shotType: 'Close-Up',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              visibleIds: ['wall_mirror', 'silver_key'],
              lighting: 'ethereal violet',
              imagePrompt: `Close-Up, eye-level, Inside Train Cabin under ethereal violet light, foreground center, facing mirror, Elias stands pressing the silver key against the mirror glass reflecting a golden city scene. Details: Mirror: Silver glass. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
            {
              beatIndex: 2,
              textSpan: 'and saw not his reflection, but the life he had chosen not to live.',
              estimatedSeconds: 2.3,
              shotType: 'Close-Up',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              visibleIds: ['wall_mirror'],
              lighting: 'ethereal violet',
              imagePrompt: `Close-Up, eye-level, Inside Train Cabin under ethereal violet light, foreground center, facing mirror, Elias stands peering into a golden-hued city reflection. Details: Mirror: Silver glass. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
        {
          index: 7,
          narratorLine: midnightSentences[6],
          estimatedSeconds: 6.0,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'He sat down,',
              estimatedSeconds: 2.0,
              shotType: 'Medium Shot',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              lighting: 'pale blue',
              imagePrompt: `Medium Shot, eye-level, Inside Train Cabin under pale blue light, midground left, facing forward, Elias sits on the upholstered passenger seat resting his coat collar. Details: Elias: Tan trench coat. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
            {
              beatIndex: 2,
              textSpan: 'realized the train was not moving across land but across time,',
              estimatedSeconds: 2.0,
              shotType: 'Medium Shot',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              lighting: 'pale blue',
              imagePrompt: `Medium Shot, eye-level, Inside Train Cabin under pale blue light, midground right, facing window, Elias sits gazing out into blue void mist. Details: Elias: Tan trench coat. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
            {
              beatIndex: 3,
              textSpan: 'and placed the silver key into the lock that appeared on the cabin door.',
              estimatedSeconds: 2.0,
              shotType: 'Medium Shot',
              cameraAngle: 'eye-level',
              view: 'interior',
              locationId: 'train_cabin',
              castIds: ['elias'],
              visibleIds: ['silver_key', 'cabin_door_lock'],
              lighting: 'pale blue',
              imagePrompt: `Medium Shot, eye-level, Inside Train Cabin under pale blue light, foreground right, facing door, Elias sits holding the silver key inserted in the brass cabin door lock. Details: Cabin Door Lock: Circular brass plate. ${animeTag} Vertical 9:16 portrait composition. --ar 9:16`,
            },
          ],
        },
      ];

      const brokenBible: StoryBible = {
        ...midnightBibleBase,
        alternateLife: 'A glowing golden city scene reflected inside the glass.',
      };
      const auditIssues = validateContinuityAndLedger(brokenScenes, brokenBible, 'image');
      const issueCodes = new Set(auditIssues.map((i) => i.code));
      const expectedCodes = [
        'duplicate_light_word',
        'wrong_location_preposition',
        'broken_lock_or_sentence',
        'broken_field_order',
        'standing_prop_clause',
        'banned_style_vocabulary',
        'palette_out_of_bounds',
        'hero_object_missing_or_transferred',
        'whereabouts_mismatch',
        'unintroduced_interaction',
        'generic_alternate_life',
        'missing_motion_cue',
        'reveal_sequence_error',
        'duplicate_action_run',
      ];
      const missingAuditCodes = expectedCodes.filter((c) => !issueCodes.has(c as ContinuityIssueRecord['code']));
      assert(
        missingAuditCodes.length === 0,
        suite,
        '17.2 Broken Midnight Train fixture audit flags all Part 15 defects',
        `missing=[${missingAuditCodes.join(', ')}], got=[${Array.from(issueCodes).join(', ')}]`
      );
    }

    // --- Test 17.3: Full Mocked Midnight Train E2E via executeDirectPipeline ---
    const origFetchMidnight = globalThis.fetch;
    let midnightRepairCalls = 0;
    try {
      const midnightPlan = planNarrationClips({
        story: midnightStoryText,
        characterStyle: animeStyle,
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
      });
      const styleT = animeTag;
      const tail9 = 'Vertical 9:16 portrait composition. --ar 9:16';

      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        const isStage1 = bodyStr.includes('Produce the JSON Story Bible');
        const isRepair = bodyStr.includes('Repair ONLY the single flagged storyboard beat');
        let payloadObj: unknown;

        if (isStage1) {
          payloadObj = {
            cast: midnightBibleBase.cast,
            props: midnightBibleBase.props,
            heroObjects: midnightBibleBase.heroObjects,
            alternateLife: midnightBibleBase.alternateLife,
            styleVocabulary: midnightBibleBase.styleVocabulary,
            motifs: ['platform clock', 'silver key', 'translucent steel'],
            whereabouts: midnightBibleBase.whereabouts,
            stateTimeline: [],
            objectStatusLedger: [
              { objectId: 'silver_key', objectName: 'Silver Key', sceneIndex: 2, beatIndex: 2, status: 'in_satchel' },
              { objectId: 'silver_key', objectName: 'Silver Key', sceneIndex: 7, beatIndex: 5, status: 'in_hand' },
              { objectId: 'silver_key', objectName: 'Silver Key', sceneIndex: 7, beatIndex: 6, status: 'inserted' },
            ],
            locations: midnightBibleBase.locations,
            events: midnightSentences,
            withheld: midnightBibleBase.withheld,
            forbidden: midnightBibleBase.forbidden,
            worldStyle: animeStyle,
            styleTag: animeTag,
            colorPalette: midnightBibleBase.colorPalette,
            lighting: midnightBibleBase.lighting,
            era: midnightBibleBase.era,
            styleFamily: 'illustration_2d',
            payoffImage: 'Close-up of silver key turning inside the circular brass cabin lock under pale blue glow',
            assumptions: midnightBibleBase.assumptions,
          };
        } else if (isRepair) {
          midnightRepairCalls++;
          const sMatch = bodyStr.match(/TARGET Scene (\d+) Beat (\d+):/);
          const sIdx = Number(sMatch?.[1] || 7);
          const bIdx = Number(sMatch?.[2] || 1);
          const spanLow = (bodyStr.match(/Beat Voiceover:\s*"([^"]*)"/i)?.[1] || '').toLowerCase();
          if (sIdx === 7) {
            if (/placed|silver key/.test(spanLow) || bIdx === 5) {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Medium Shot',
                        cameraAngle: 'eye-level',
                        view: 'interior',
                        focusId: 'train_cabin',
                        lighting: 'pale blue',
                        castIds: ['elias'],
                        locationId: 'train_cabin',
                        visibleIds: ['silver_key'],
                        states: ['in_hand'],
                        showsKeyAction: true,
                        showsActors: true,
                        imagePrompt: `Medium Shot, eye-level, Inside Train Cabin under pale blue light, background center, facing toward the rear bulkhead, Elias unbuckles his leather satchel and pauses holding the polished silver key in his right hand before a plain unbroken wooden cabin door without any metal hardware under glow from the upper left.`,
                      },
                    ],
                  },
                ],
              };
            } else if (/sat/.test(spanLow) || bIdx === 1) {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Medium Shot',
                        cameraAngle: 'high-angle',
                        view: 'interior',
                        focusId: 'elias',
                        lighting: 'pale blue',
                        castIds: ['elias'],
                        locationId: 'train_cabin',
                        visibleIds: [],
                        showsKeyAction: true,
                        showsActors: true,
                        imagePrompt: `Medium Shot, high-angle, Inside Train Cabin under pale blue light, foreground left, facing toward the frosted cabin window, Elias sits on the worn upholstered passenger seat with both hands resting calmly beside his buckled satchel under pale blue ceiling light from above.`,
                      },
                    ],
                  },
                ],
              };
            } else if (/not moving|realized/.test(spanLow) || bIdx === 2) {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Close-Up',
                        cameraAngle: 'over-the-shoulder',
                        view: 'interior',
                        focusId: 'elias',
                        lighting: 'pale blue',
                        castIds: ['elias'],
                        locationId: 'train_cabin',
                        visibleIds: [],
                        showsKeyAction: true,
                        showsActors: true,
                        imagePrompt: `Close-Up, over-the-shoulder, Inside Train Cabin under pale blue light, midground right, peering through the dark glass pane, Elias leans forward gripping his trench coat lapel as still mist hangs outside the carriage lit softly by pale blue light from the upper left.`,
                      },
                    ],
                  },
                ],
              };
            } else if (/across time|across land/.test(spanLow) || bIdx === 3 || bIdx === 4) {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Close-Up',
                        cameraAngle: 'high-angle',
                        view: 'interior',
                        focusId: 'elias',
                        lighting: 'pale blue',
                        castIds: ['elias'],
                        locationId: 'train_cabin',
                        visibleIds: [],
                        showsKeyAction: true,
                        showsActors: true,
                        imagePrompt:
                          bIdx === 4
                            ? `Close-Up, high-angle, Inside Train Cabin under pale blue light, foreground left, staring past the lacquered timber sill, Elias tightens one steady gloved grip beside the rattling latch while spinning clock hands and day and night flicker rapidly beyond arched carriage panes lit softly from upper left.`
                            : `Close-Up, high-angle, Inside Train Cabin under pale blue light, midground right, gazing through the frosted window frame, Elias steadies his gloved hands by the window sill as spinning clock hands and day and night flicker rapidly past the glass lit from upper right.`,
                      },
                    ],
                  },
                ],
              };
            } else if (/appeared/.test(spanLow) || bIdx === 6) {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Extreme Close-Up',
                        cameraAngle: 'eye-level',
                        view: 'detail',
                        focusId: 'cabin_door_lock',
                        lighting: 'pale blue',
                        castIds: [],
                        locationId: 'train_cabin',
                        visibleIds: ['cabin_door_lock'],
                        states: ['lock_revealed'],
                        showsKeyAction: true,
                        showsActors: false,
                        imagePrompt: `Extreme Close-Up, eye-level, Inside Train Cabin under pale blue light, foreground center, facing the dark door timber, A circular brass lock plate gleams and materializes flush onto the wooden cabin door planks illuminated from upper right.`,
                      },
                    ],
                  },
                ],
              };
            } else {
              payloadObj = {
                scenes: [
                  {
                    sceneIndex: 7,
                    beats: [
                      {
                        beatIndex: bIdx,
                        shotType: 'Close-Up',
                        cameraAngle: 'low-angle',
                        view: 'detail',
                        focusId: 'silver_key',
                        lighting: 'pale blue',
                        castIds: ['elias'],
                        locationId: 'train_cabin',
                        visibleIds: ['silver_key', 'cabin_door_lock'],
                        states: ['inserted'],
                        showsKeyAction: true,
                        showsActors: true,
                        imagePrompt: `Close-Up, low-angle, Inside Train Cabin under pale blue light, foreground right, facing the keyhole, Elias inserts the polished silver key with steady right fingers into the newly emerged circular brass lock plate on the cabin door lit softly from the left.`,
                      },
                    ],
                  },
                ],
              };
            }
          } else {
            const isExteriorLoc = sIdx <= 4;
            const extRepairPool = [
              'Elias shifts slowly across the weathered concrete platform edge while adjusting his worn brown leather satchel buckle beside riveted cast-iron pillars beneath cool lunar light falling from upper left.',
              'Elias leans forward near the pale tiled curb inspecting crisp frost creeping along empty wooden railway sleepers past vacant slatted benches bathed in steady silver light from above.',
              'Elias steps quietly beneath the arched overhead canopy tightening his folded charcoal scarf while scanning distant misty platform lamps along deserted rails illuminated sharply from upper right.',
              'Elias pauses beside the frozen bronze station clock bracket resting one steady gloved palm on cool painted ironwork overlooking quiet tracks bathed in pale light descending from above.',
              'Elias turns his braced shoulders toward the shuttered ticket kiosk checking the tarnished brass clasp on his trench coat cuff calmly under soft lunar beams angled from upper left.',
              'Elias crouches slightly by the damp stone gutter drain examining tiny pale pebbles vibrating softly along the glistening parallel steel rail under crisp directional light from above.',
              'Elias straightens his tall posture near the far timber signpost watching thin drifting vapor curl past dormant overhead signal cables lit cleanly from the upper right sky.',
              'Elias steadies both leather heels on cracked flagstone masonry while checking the darkened departure board mounted across the damp brick wall lit softly from above.',
              'Elias tilts his head beside an empty wooden luggage trolley tracing faint dust across the rusted steel handle bar overlooking quiet gravel ballast lit from upper left.',
              'Elias plants one boot near the painted white safety line watching his own crisp silhouette stretch across damp slate paving stones illuminated evenly from upper right.',
              'Elias rests both clasped fingers over his buttoned wool lapel gazing past tall iron lamp posts toward the dark curving tunnel mouth lit steadily from above.',
              'Elias pivots calmly beside a weathered cast-iron drinking fountain observing sparse winter haze swirling around dormant metal switch levers lit gently from upper left.',
            ];
            const intRepairPool = [
              'Elias leans near the carved wooden mirror molding watching an older dark-haired woman set ceramic bowls beside warm oak shelves as soft cabin glow falls from upper left.',
              'Elias braces one steady shoulder against tufted plush seating observing a smiling daughter arrange folded linen napkins across timber tables under gentle overhead light from above.',
              'Elias lowers his gloved fingers beside a polished brass handrail noticing flickering hearth embers behind glazed kitchen cupboards in reflection lit smoothly from upper right.',
              'Elias tilts his chin toward frosted carriage glass watching a steaming copper kettle pour warm tea across earthenware mugs while soft illumination streams from above.',
              'Elias rests calmly beside an etched mahogany partition observing two family members stack fresh bread cloths near bright kitchen windows lit cleanly from upper left.',
              'Elias grips the narrow overhead luggage rack bracket studying a quiet reflection of potted green herbs resting along painted sills lit softly from upper right.',
              'Elias balances beside the narrow carpeted aisle eyeing a glowing tabletop lantern reflected inside the antique silvered wall frame lit steadily from above.',
              'Elias steadies his coat cuff along the slatted oak armrest watching gentle steam drift past hanging brass skillets in the mirror lit gently from upper left.',
            ];
            const poolIdx = midnightRepairCalls;
            const repLight = sIdx === 4 ? 'pale blue' : isExteriorLoc ? 'cool moonlight' : sIdx === 6 ? 'ethereal violet' : 'pale blue';
            payloadObj = {
              scenes: [
                {
                  sceneIndex: sIdx,
                  beats: [
                    {
                      beatIndex: bIdx,
                      shotType: bIdx % 2 === 0 ? 'Medium Shot' : 'Wide Shot',
                      cameraAngle: bIdx % 2 === 0 ? 'low-angle' : 'eye-level',
                      view: isExteriorLoc ? 'exterior' : 'interior',
                      focusId: sIdx === 4 ? 'translucent_steel_engine' : 'elias',
                      lighting: sIdx <= 3 ? 'moonlight' : sIdx === 6 ? 'ethereal violet' : 'pale blue',
                      castIds: ['elias'],
                      locationId: isExteriorLoc ? 'station_platform' : 'train_cabin',
                      visibleIds: sIdx === 4 ? ['translucent_steel_engine'] : sIdx >= 5 ? ['wall_mirror'] : [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: isExteriorLoc
                        ? `Wide Shot, eye-level, At Station Platform under ${repLight} light, midground right, facing toward the iron railway tracks, ${extRepairPool[poolIdx % extRepairPool.length]}`
                        : `Medium Shot, low-angle, Inside Train Cabin under ${repLight} light, midground right, facing the rear wall mirror, ${intRepairPool[poolIdx % intRepairPool.length]}`,
                    },
                  ],
                },
              ],
            };
          }
        } else {
          const placements = [
            'foreground left',
            'midground right',
            'foreground right',
            'midground left',
            'background left',
            'background right',
          ];
          const scenesPayload = midnightPlan.plannedScenes
            .filter((ps) => bodyStr.includes(`Scene ${ps.index} Narration:`))
            .map((ps) => ({
              sceneIndex: ps.index,
              beats: ps.beats.map((b, idx) => {
                const prior = midnightPlan.plannedScenes
                  .filter((p) => p.index < ps.index)
                  .reduce((sum, p) => sum + p.beats.length, 0);
                const placement = placements[(prior + idx) % placements.length];
                const angles = ['eye-level', 'low-angle', 'high-angle', 'over-the-shoulder'];
                const angle = angles[(ps.index + idx) % angles.length];

                if (ps.index === 1) {
                  const s1Bodies = [
                    'the empty weathered concrete station stretches quietly past black iron support pillars, vacant wooden benches, and frozen clock hands pointed straight to midnight beneath cool silver moonlight streaming from above.',
                    'an ornate brass station canopy hangs motionless above glistening twin steel rails while drifting pale mist gathers around silent luggage carts and darkened timber ticket shutters.',
                    'Close-up on tarnished Roman numerals where a pair of frozen clock hands points sharply upward toward twelve while crisp lunar shadows slant across riveted painted cast iron.',
                    'vacant slatted oak benches line the long deserted platform edge overlooking frosted gravel ballast and a shuttered brick waiting room bathed in quiet silver beams.',
                  ];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx === 0 ? 'Wide Establishing' : idx === 1 ? 'Medium Shot' : 'Close-Up',
                    cameraAngle: angle,
                    view: 'exterior',
                    focusId: 'station_platform',
                    lighting: 'moonlight',
                    castIds: [],
                    locationId: 'station_platform',
                    visibleIds: [],
                    showsKeyAction: true,
                    showsActors: false,
                    // Deliberate "cool moonlight light" + "Close-up on" to prove sanitizer cleans Bugs 7b & 7e
                    imagePrompt: `At Station Platform under cool moonlight light, ${placement}, looking down the deserted rails, ${s1Bodies[idx % s1Bodies.length]} ${styleT} ${tail9}`,
                  };
                }
                if (ps.index === 2) {
                  const s2Body =
                    idx === 0
                      ? `At Station Platform under cool moonlight, ${placement}, looking down empty dark rails, Elias pauses near a black iron support pillar in his tan trench coat and dark scarf, gripping his worn leather satchel strap firmly while cool lunar light falls from above.`
                      : idx === 1
                        ? `At Station Platform under cool moonlight, ${placement}, gazing downward into his bag, Elias unbuckles the worn leather satchel resting against his trench coat hip, revealing a brown leather journal and silver key tucked neatly inside the pocket under crisp moonlight from above.`
                        : idx === 2
                          ? `At Station Platform under cool moonlight, ${placement}, peering at embossed covers, Elias opens the brown leather journal carefully with slender cel-shaded fingers while a single silver key glints inside the shadowed leather satchel flap lit cleanly from the upper left.`
                          : `At Station Platform under cool moonlight, ${placement}, gazing down into his satchel pocket, Elias lifts the brown leather journal corner gently beside the glinting silver key nested inside the opened leather bag under moonlight from above.`;
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx === 1 ? 'Close-Up' : 'Medium Shot',
                    cameraAngle: angle,
                    view: 'exterior',
                    focusId: idx >= 2 ? 'leather_journal' : 'elias',
                    lighting: 'moonlight',
                    castIds: ['elias'],
                    locationId: 'station_platform',
                    visibleIds: idx >= 1 ? ['leather_journal', 'silver_key'] : ['elias'],
                    states: idx >= 1 ? ['in_satchel'] : [],
                    showsKeyAction: true,
                    showsActors: true,
                    // Inject "Elias bears silver key in hand." to prove sanitizer strips Req 3 standing clause
                    imagePrompt: `${s2Body}, Elias bears silver key in hand. Details: Elias: Tan trench coat, silver key in hand, neck muscles tense. rrow space, broken fragment.`,
                  };
                }
                if (ps.index === 3) {
                  const s3Prompts = [
                    `Inside Station Platform under cool moonlight, ${placement}, looking down toward vibrating steel rails, Elias presses both sturdy leather boots firmly onto trembling concrete slabs while gripping his satchel edge beside iron pillars lit from above.`,
                    `Inside Station Platform under cool moonlight, ${placement}, gazing across empty benches, Elias plants his right boot steadily across shaking platform stone with pale skin tone while dark wood slats shimmer softly from above.`,
                    `Inside Station Platform under cool moonlight, ${placement}, facing toward dark railway lines, Elias braces taut shoulders beside an iron pillar resting gloved hands at his trench collar under cool lunar rays falling from above.`,
                    `Inside Station Platform under cool moonlight, ${placement}, peering along glistening steel tracks, Elias raises his gloved chin above the charcoal scarf while sturdy boots feel subtle vibrations beneath pale overhead light from upper left.`,
                  ];
                  const s3Shots = ['Extreme Close-Up', 'Medium Shot', 'Wide Shot', 'Medium Shot'];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: s3Shots[idx % s3Shots.length],
                    cameraAngle: angle,
                    view: 'exterior',
                    focusId: 'elias',
                    lighting: 'moonlight',
                    castIds: ['elias'],
                    locationId: 'station_platform',
                    visibleIds: ['elias'],
                    showsKeyAction: true,
                    showsActors: true,
                    // Inject "Inside Station Platform" and "pale skin tone" to verify Bug 7d + Req 8 scrubbing
                    imagePrompt: s3Prompts[idx % s3Prompts.length],
                  };
                }
                if (ps.index === 4) {
                  const s4Prompts = [
                    `At Station Platform under pale blue light, ${placement}, facing approaching steel rails, The translucent steel engine pulls silently beside the platform edge, internal mechanical pistons and boiler rods faintly visible behind clear steel walls glowing pale blue from within while wooden benches lose their shadows beside Elias standing alertly.`,
                    `At Station Platform under pale blue light, ${placement}, gazing along the glowing locomotive, The translucent steel engine halts beside the concrete edge radiating a steady pale blue glow over intricate visible inner gears as Elias stands outside on stone slabs where shadows vanish completely from above.`,
                    `At Station Platform under pale blue light, ${placement}, looking toward the engine cab, Elias raises one gloved hand beside his charcoal scarf on the open concrete platform facing the radiant translucent steel engine whose pale blue glow erases shadows along nearby wooden benches.`,
                    `At Station Platform under pale blue light, ${placement}, facing the bright steel nose, Translucent steel plating across the engine body reveals turning copper boiler parts inside a pale blue halo as Elias rests steady fingers on his satchel while weathered concrete flagstones lose all shadows under overhead glow.`,
                  ];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx === 0 ? 'Wide Establishing' : idx === 1 ? 'Medium Shot' : 'Wide Shot',
                    cameraAngle: angle,
                    view: 'exterior',
                    focusId: idx <= 1 || idx === 3 ? 'translucent_steel_engine' : 'elias',
                    lighting: 'pale blue',
                    castIds: ['elias'],
                    locationId: 'station_platform',
                    visibleIds: ['translucent_steel_engine'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: s4Prompts[idx % s4Prompts.length],
                  };
                }
                if (ps.index === 5) {
                  const s5Prompts = [
                    `Inside Train Cabin under pale blue light, ${placement}, facing down the empty aisle, Elias boards calmly across the steel doorway threshold gripping his leather satchel strap beside his tan trench coat beneath pale blue ceiling light from above.`,
                    `Inside Train Cabin under pale blue light, ${placement}, looking past empty benches, Elias walks steadily past vacant upholstered passenger seats brushing one gloved hand over crisp wood trim lit smoothly from overhead ceiling fixtures.`,
                    `Inside Train Cabin under pale blue light, ${placement}, gazing toward the rear bulkhead, Elias halts standing straight with clasped hands in front of an antique wooden-framed silver mirror hanging alone on the back cabin wall lit from upper left.`,
                  ];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: idx === 0 ? 'Medium Shot' : idx === 1 ? 'Wide Shot' : 'Medium Shot',
                    cameraAngle: angle,
                    view: 'interior',
                    focusId: idx === 2 ? 'wall_mirror' : 'elias',
                    lighting: 'pale blue',
                    castIds: ['elias'],
                    locationId: 'train_cabin',
                    visibleIds: idx === 2 ? ['wall_mirror'] : [],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: s5Prompts[idx % s5Prompts.length],
                  };
                }
                if (ps.index === 6) {
                  const s6Config = [
                    {
                      shotType: 'Wide Shot',
                      cameraAngle: 'eye-level',
                      body: `Inside Train Cabin under ethereal violet light, ${placement}, looking toward the rear mirror, Elias braces small in the cabin as blurred platform lights streak past the window, a swaying overhead lamp swings gently, his trailing charcoal scarf lifts, and a faint glimpse of a dark-haired woman in a warm kitchen glimmers in the glass under violet light from above.`,
                    },
                    {
                      shotType: 'Medium Shot',
                      cameraAngle: 'over-the-shoulder',
                      body: `Inside Train Cabin under ethereal violet light, ${placement}, peering over his shoulder, Elias leans close beside the carved frame as streaking lights blur outside and the mirror reveals a dark-haired woman smiling beside an oak kitchen table and steaming copper kettles under overhead violet glow.`,
                    },
                    {
                      shotType: 'Close-Up',
                      cameraAngle: 'low-angle',
                      body: `Inside Train Cabin under ethereal violet light, ${placement}, focused on the wooden frame, Elias rests both steady hands gently on the carved frame as his scarf trails behind him and the mirror expands to show an older Elias laughing with a woman and young daughter setting ceramic bowls lit from the left.`,
                    },
                    {
                      shotType: 'Medium Shot',
                      cameraAngle: 'high-angle',
                      body: `Inside Train Cabin under ethereal violet light, ${placement}, gazing across the sunlit glass, Elias grips the trembling seat rail with one gloved hand as the large mirror depicts his alternate-life daughter pouring tea beside copper kettles and wooden chairs illuminated warmly from the right.`,
                    },
                    {
                      shotType: 'Extreme Close-Up',
                      cameraAngle: 'eye-level',
                      body: `Inside Train Cabin under ethereal violet light, ${placement}, gazing straight into the mirror reflection, The sunlit kitchen reflection fills the mirror frame with crisp detail showing a dark-haired woman and daughter beside ceramic bowls and copper kettles while Elias stands reflected small in the glass lit from upper right.`,
                    },
                  ];
                  const cfg = s6Config[idx % s6Config.length];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: cfg.shotType,
                    cameraAngle: cfg.cameraAngle,
                    view: 'interior',
                    focusId: 'wall_mirror',
                    lighting: 'ethereal violet',
                    castIds: ['elias'],
                    locationId: 'train_cabin',
                    visibleIds: ['wall_mirror'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: cfg.body,
                  };
                }
                // Scene 7 beats: match by beat textSpan / index so every beat has a distinct verb & clean reveal cadence, with idx===2 injected as deliberate defect for repair!
                if (ps.index === 7) {
                  const totalS7 = ps.beats.length;
                  if (idx === 0) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Medium Shot',
                      cameraAngle: 'high-angle',
                      view: 'interior',
                      focusId: 'elias',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under bioluminescent light, ${placement}, looking toward the frosted window, Elias sits on the worn upholstered passenger seat with his hands resting beside his buckled leather satchel beneath pale blue ceiling light from above.`,
                    };
                  }
                  if (idx === 1) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Close-Up',
                      cameraAngle: 'over-the-shoulder',
                      view: 'interior',
                      focusId: 'elias',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, peering through the glass pane, Elias leans forward gripping his trench coat lapel as blurred platform shadows dissolve outside the carriage lit softly by pale blue light from the upper left.`,
                    };
                  }
                  if (idx === 2) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Medium Shot',
                      cameraAngle: 'eye-level',
                      view: 'interior',
                      focusId: 'elias',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, staring across empty seats, Elias braces his gloved hand against the seat back scanning the empty platform shadow outside illuminated gently from overhead.`,
                    };
                  }
                  if (idx === 3) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Close-Up',
                      cameraAngle: 'high-angle',
                      view: 'interior',
                      focusId: 'elias',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: [],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, gazing across the window frame, Elias steadies his shoulder gripping his scarf collar as spinning clock hands and day and night flicker rapidly past the dark cabin glass lit from upper right.`,
                    };
                  }
                  if (idx === totalS7 - 3) {
                    // Deliberate defect on beat 5 (touches metal latch early without plain wooden door) -> repaired cleanly by repairFlaggedStoryboardBeats!
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Medium Shot',
                      cameraAngle: 'eye-level',
                      view: 'interior',
                      focusId: 'train_cabin',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: ['silver_key'],
                      states: ['in_hand'],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, facing the rear bulkhead, Elias reaches early with his right hand toward an unmarked latch beside dark timber planks under pale blue light from above.`,
                    };
                  }
                  if (idx === totalS7 - 2) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Extreme Close-Up',
                      cameraAngle: 'eye-level',
                      view: 'detail',
                      focusId: 'cabin_door_lock',
                      lighting: 'pale blue',
                      castIds: [],
                      locationId: 'train_cabin',
                      visibleIds: ['cabin_door_lock'],
                      states: ['lock_revealed'],
                      showsKeyAction: true,
                      showsActors: false,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, facing dark timber planks, A circular brass lock plate gleams and materializes flush into the grain of the wooden cabin door illuminated crisply from the upper left.`,
                    };
                  }
                  if (idx === totalS7 - 1) {
                    return {
                      beatIndex: b.beatIndex,
                      shotType: 'Close-Up',
                      cameraAngle: 'low-angle',
                      view: 'detail',
                      focusId: 'silver_key',
                      lighting: 'pale blue',
                      castIds: ['elias'],
                      locationId: 'train_cabin',
                      visibleIds: ['silver_key', 'cabin_door_lock'],
                      states: ['inserted'],
                      showsKeyAction: true,
                      showsActors: true,
                      imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, focused on the brass keyhole, Elias inserts the polished silver key steadily with his right hand into the newly emerged circular brass lock plate on the cabin door lit softly from above.`,
                    };
                  }
                  const midBodies = [
                    'Elias unclasps the brass buckle on his leather satchel flap and eases the polished silver key upward into clear sight near the narrow wooden doorway.',
                    'Elias draws the narrow silver key clear of the stitched leather pocket turning its delicate bow between steady gloved fingers beside the quiet cabin bulkhead.',
                    'Elias steps closer to the rear timber partition cradling the gleaming silver key horizontally across his open palm beneath crisp pale overhead cabin illumination.',
                    'Elias pauses half a pace from the paneled oak exit raising the polished silver key gently toward chest height while balancing against the calm carriage motion.',
                  ];
                  return {
                    beatIndex: b.beatIndex,
                    shotType: 'Medium Shot',
                    cameraAngle: 'eye-level',
                    view: 'interior',
                    focusId: 'elias',
                    lighting: 'pale blue',
                    castIds: ['elias'],
                    locationId: 'train_cabin',
                    visibleIds: ['silver_key'],
                    states: ['in_hand'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: `Inside Train Cabin under pale blue light, ${placement}, facing toward the rear wooden door, ${midBodies[idx % midBodies.length]}`,
                  };
                }
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  view: 'exterior',
                  focusId: 'elias',
                  lighting: 'moonlight',
                  castIds: ['elias'],
                  locationId: 'station_platform',
                  visibleIds: [],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt: `At Station Platform under cool moonlight, ${placement}, facing dark iron tracks, Elias stands steady on weathered concrete slabs waiting patiently beneath silver moonlight shining down from above.`,
                };
              }),
            }));
          payloadObj = { scenes: scenesPayload };
        }

        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(payloadObj) }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const midnightResult = await executeDirectPipeline(
        {
          story: midnightStoryText,
          characterStyle: animeStyle,
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'image',
          modelQuality: 'lite',
        },
        'AIzaSyMockMidnightTestKey12345'
      );

      const allMidnightPrompts = midnightResult.scenes.flatMap((s) => s.beats.map((b) => b.imagePrompt));
      const s4Scene = midnightResult.scenes.find((s) => s.index === 4)!;
      const s4EngineSubjectBeats = s4Scene.beats.filter(
        (b) => b.focusId === 'translucent_steel_engine' || /\btranslucent\s+steel\s+engine\b/i.test(b.imagePrompt)
      );
      const s4JoinedAct = s4Scene.beats.map((b) => b.imagePrompt.split('Details:')[0]).join(' ');
      const s4HasAllFeatures =
        s4EngineSubjectBeats.length >= 2 &&
        /\btranslucent\s+steel\b/i.test(s4JoinedAct) &&
        /\b(?:inner|internal)\b[^.]{0,30}\b(?:pistons?|gears?|boiler|rods?|parts?)\b/i.test(s4JoinedAct) &&
        /\bpale\s+blue\b[^.]{0,20}\b(?:light|glow|halo)\b/i.test(s4JoinedAct) &&
        /\b(?:lose\s+(?:their\s+)?shadows?|shadows?\s+(?:vanish|erase))\b/i.test(s4JoinedAct);
      const noTranslucentOnLocksOrWalls = allMidnightPrompts.every(
        (p) => !/\btranslucent\s+steel\b[^.]{0,60}\b(?:lock|wall|mirror)\b/i.test(p.split('Details:')[0])
      );
      const s4AllOnPlatform = s4Scene.beats.every(
        (b) => b.view !== 'interior' && /\bAt\s+Station\s+Platform\b/.test(b.imagePrompt) && !/\bInside\s+Train\s+Cabin\b/i.test(b.imagePrompt)
      );
      const s5To7InCabin = midnightResult.scenes
        .filter((s) => s.index >= 5)
        .every((s) => s.beats.every((b) => /\bInside\s+Train\s+Cabin\b/.test(b.imagePrompt)));
      const noStandingKeyAnywhere = allMidnightPrompts.every(
        (p) => !/Elias\s+bears\s+silver\s+key\s+in\s+hand/i.test(p) && !/silver\s+key\s+in\s+hand/i.test(p)
      );
      const noEarlyKeyAtLock = midnightResult.scenes
        .filter((s) => s.index < 7)
        .every((s) => s.beats.every((b) => !/\b(?:door\s+lock|brass\s+lock|keyhole)\b/i.test(b.imagePrompt.split('Details:')[0])));
      const noKeyAtMirror = allMidnightPrompts.every(
        (p) => !/\bkey\b[^.]{0,55}\b(?:against|onto|pressed\s+to|toward)\b[^.]{0,40}\bmirror\b/i.test(p.split('Details:')[0])
      );
      const s6JoinedAct = (midnightResult.scenes.find((s) => s.index === 6)?.beats || [])
        .map((b) => b.imagePrompt.split('Details:')[0])
        .join(' ');
      const s6ShowsPeopleAndMotion =
        /\b(?:woman|daughter|elias)\b/i.test(s6JoinedAct) &&
        !/\bgolden[-\s]?hued\s+city|\bcity\s+scene|\bgeneric\s+city/i.test(s6JoinedAct) &&
        /\b(?:streaking\s+lights?|swaying\s+overhead\s+lamp|trailing\s+charcoal\s+scarf)\b/i.test(s6JoinedAct);
      const s7ActList = (midnightResult.scenes.find((s) => s.index === 7)?.beats || []).map(
        (b) => b.imagePrompt.split('Details:')[0]
      );
      const s7PlainDoorBeforeLock =
        s7ActList.findIndex((a) => /\bplain\s+unbroken\s+wooden\b|\bplain\b[^.]{0,20}\bwood(?:en)?\s+cabin\s+door\b/i.test(a)) <
        s7ActList.findIndex((a) => /\bcircular\s+brass\s+lock\b/i.test(a));
      const noBugStrings = allMidnightPrompts.every(
        (p) =>
          !/\blight\s+light\b|\bmoonlight\s+light\b|\brrow\s+space\b|\bInside\s+Station\s+Platform\b/i.test(p) &&
          !/\b(?:neck\s+muscles|skin\s+tone|clean\s+fingernails|bioluminescent)\b/i.test(p)
      );
      const remainingMidnightIssues = validateContinuityAndLedger(
        midnightResult.scenes,
        midnightResult.storyBible!,
        'image'
      );

      assert(
        midnightRepairCalls >= 1 &&
          isConcreteAlternateLife(midnightResult.storyBible!.alternateLife) &&
          s4HasAllFeatures &&
          noTranslucentOnLocksOrWalls &&
          s4AllOnPlatform &&
          s5To7InCabin &&
          noStandingKeyAnywhere &&
          noEarlyKeyAtLock &&
          noKeyAtMirror &&
          s6ShowsPeopleAndMotion &&
          s7PlainDoorBeforeLock &&
          noBugStrings &&
          remainingMidnightIssues.length === 0,
        suite,
        '17.3 Full Mocked Midnight Train E2E passes every Part 15 requirement & zero residual issues',
        `repairs=${midnightRepairCalls}, altLife=${isConcreteAlternateLife(midnightResult.storyBible!.alternateLife)}, s4Hero=${s4HasAllFeatures}, noTransfer=${noTranslucentOnLocksOrWalls}, s4Plat=${s4AllOnPlatform}, s5_7Cab=${s5To7InCabin}, noStandingKey=${noStandingKeyAnywhere}, noEarlyLock=${noEarlyKeyAtLock}, noMirrorKey=${noKeyAtMirror}, s6=${s6ShowsPeopleAndMotion}, s7Reveal=${s7PlainDoorBeforeLock}, noBugs=${noBugStrings}, remaining=${JSON.stringify(remainingMidnightIssues)}`
      );
    } finally {
      globalThis.fetch = origFetchMidnight;
    }
  }

  // ============================================================================
  // SUITE 18: VOYAGER / NASA LAUNCH CONTINUITY
  // ============================================================================
  const voyagerSuite = '18. VOYAGER / NASA LAUNCH CONTINUITY';
  const voyagerBible: StoryBible = {
    cast: [
      { id: 'voyager_1', name: 'Voyager 1', role: 'Space Probe', visualLock: 'Decagonal gold-foiled bus, parabolic dish antenna', shortLock: 'Decagonal gold-foiled bus', exteriorLock: 'Decagonal gold-foiled bus' },
    ],
    props: [
      { id: 'phonograph_record', name: 'Gold Plated Phonograph Record', shortLock: '12-inch copper phonograph record', firstSceneIndex: 2 },
    ],
    locations: [
      { id: 'nasa_launch_pad', name: 'NASA Launch Pad', visualLock: 'Concrete launch complex, red steel service gantry', exteriorLock: 'Concrete launch complex' },
    ],
    styleVocabulary: { allowed: ['cinematic lighting', 'gold foil'], banned: ['bioluminescent'] },
    events: ['Launch Voyager 1'],
    withheld: ['Interstellar space'],
    forbidden: ['bioluminescent'],
    worldStyle: 'Photorealistic cinematic sci-fi',
    colorPalette: 'Deep space black, amber launch glow',
    lighting: 'amber launch glow',
    styleFamily: 'photoreal',
    styleTag: 'Photorealistic cinematic sci-fi',
    assumptions: [],
  };
  const voyagerScenes = [
    {
      index: 1,
      narratorLine: 'In 1977, NASA launched the Voyager 1 and Voyager 2 space probes.',
      estimatedSeconds: 5.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In 1977, NASA launched the Voyager 1 and Voyager 2 space probes.',
          shotType: 'Wide Shot' as any,
          cameraAngle: 'eye-level',
          view: 'exterior' as any,
          lighting: 'amber launch glow',
          locationId: 'nasa_launch_pad',
          castIds: ['voyager_1'],
          visibleIds: ['voyager_1'],
          imagePrompt: 'Wide Shot, eye-level, At NASA Launch Pad under amber launch glow light from above, foreground center, facing upward toward the red steel service gantry, Voyager 1 holds steady on the tall white multi-stage Titan launch rocket fairing with dark NASA stencil while bright orange exhaust flames ignite from below. Photorealistic cinematic sci-fi.',
          estimatedSeconds: 2.1,
        },
      ],
    },
  ];
  const voyagerIssues = validateContinuityAndLedger(voyagerScenes, voyagerBible, 'image', {
    yearStampEnabled: false,
  });
  assert(
    voyagerIssues.length === 0,
    voyagerSuite,
    'Voyager NASA launch scene passes continuity ledger with zero issues',
    JSON.stringify(voyagerIssues)
  );

  // ============================================================================
  // 19. STOP-MOTION / AMAZON RAINFOREST HARDENING
  // ============================================================================
  const amazonSuite = '19. STOP-MOTION / AMAZON HARDENING';

  assert(
    formatEntityDisplayName('LiDAR_Scanner') === 'LiDAR Scanner' &&
      formatEntityDisplayName('Li DAR Scanner') === 'LiDAR Scanner',
    amazonSuite,
    'Preserves LiDAR acronym without splitting into Li DAR'
  );

  const clayBible: StoryBible = {
    cast: [
      {
        id: 'elena',
        name: 'Dr. Elena',
        role: 'Archaeologist Lead',
        visualLock: 'Clay figure, khaki shirt, cargo pants, sturdy brown boots, rounded clay face, sculpted brown clay hair',
        shortLock: 'Khaki shirt, cargo pants, sturdy brown boots, rounded clay face',
        handsLock: 'Small clay fingers, molded knuckles, smooth clay skin tone, lack of fingernail detail',
        detailLock: 'and neatly sculpted brown clay hair, rounded clay face, visible thumbprints on cheeks',
        firstSceneIndex: 1,
      },
      {
        id: 'mark',
        name: 'Mark',
        role: 'Archaeologist Assistant',
        visualLock: 'Green utility vest, beige shirt, dark pants, clay boots, flat cap, clay skin',
        shortLock: 'Green utility vest, beige shirt, clay boots, flat cap, clay skin',
        signature: ['flat-pressed cap'],
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'lidar_scanner',
        name: formatEntityDisplayName('LiDAR_Scanner'),
        shortLock: 'Handheld plastic device, small screen, red laser light, matte finish',
        detailLock: 'Textured plastic singular red light bead, molded control buttons',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'amazon_rainforest',
        name: 'Amazon Rainforest',
        visualLock: 'Dense clay foliage, tangled vines, uneven soil ground, dark brown earth',
      },
      {
        id: 'basecamp_trailer',
        name: 'Basecamp Trailer',
        visualLock: sanitizePoseNeutralLock(
          'A cramped, boxy clay interior featuring a small metal desk and a computer monitor made of molded clay blocks',
          25
        ),
      },
    ],
    styleVocabulary: {
      allowed: ['hand-molded clay', 'visible thumbprints'],
      banned: ['photorealistic pores'],
    },
    events: ['Elena and Mark scan geoglyphs in the Amazon Rainforest'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Hand-molded clay animation, matte thumbprint texture, rhythmic tactile feel',
    colorPalette: 'Terracotta brown, forest green, clay beige',
    lighting: 'overhead light',
    styleFamily: 'stop_motion',
    styleTag: 'Hand-molded clay animation, matte thumbprint texture, rhythmic tactile feel',
    assumptions: [],
  };

  assert(
    clayBible.locations[1].visualLock.includes('with a small metal desk'),
    amazonSuite,
    'Preserves grammatical connector when rewriting "featuring" in location locks'
  );

  const clayDetailLockClean = sanitizePoseNeutralLock(clayBible.cast[0].detailLock, 15);
  assert(
    !/^and\b/i.test(clayDetailLockClean),
    amazonSuite,
    'Strips dangling leading "and" from cast detailLock'
  );

  const nonAnimeScrubbed = scrubBannedStyleVocabulary(
    'Small clay fingers, molded knuckles, skin tone, matte cel-shaded complexion, lack of fingernail detail',
    clayBible
  );
  assert(
    !/cel-shaded/i.test(nonAnimeScrubbed) && !/lack of fingernail detail/i.test(nonAnimeScrubbed),
    amazonSuite,
    'Never injects anime cel-shaded terms or negative fingernail phrasing into stop-motion claymation'
  );

  const ecuGripBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'The discovery challenges the long-held',
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      locationId: 'amazon_rainforest',
      castIds: ['elena'],
      visibleIds: ['elena', 'lidar_scanner'],
      lighting: 'overhead',
      imagePrompt:
        'Extreme Close-Up, eye-level, Inside Amazon Rainforest under overhead light, foreground center, gazing downward, Elena presses her thumb onto the Li DAR Scanner activation button, projecting a bright red clay laser grid across the dark terracotta earth. Hand-molded clay animation, matte thumbprint texture, The. Hand-molded clay animation, matte thumbprint texture, rhythmic tactile feel. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 1, textSpan: 'The discovery challenges the long-held', estimatedSeconds: 2.1 },
    clayBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5 }
  );

  assert(
    ecuGripBeat.imagePrompt.includes('At Amazon Rainforest') &&
      !ecuGripBeat.imagePrompt.includes('Inside Amazon Rainforest') &&
      ecuGripBeat.imagePrompt.includes('LiDAR Scanner') &&
      !ecuGripBeat.imagePrompt.includes('Li DAR') &&
      !ecuGripBeat.imagePrompt.includes('clay laser') &&
      ecuGripBeat.imagePrompt.includes('red laser grid') &&
      !ecuGripBeat.imagePrompt.includes('cel-shaded') &&
      !ecuGripBeat.imagePrompt.includes(', The.') &&
      ecuGripBeat.imagePrompt.includes('Small clay fingers'),
    amazonSuite,
    'Detail shot in Amazon Rainforest uses At, preserves LiDAR, picks handsLock, strips clay laser and cel-shaded/fragment leaks'
  );

  const canopyDupBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      textSpan: 'by ancient indigenous cultures.',
      shotType: 'Wide Establishing',
      cameraAngle: 'high-angle',
      locationId: 'amazon_rainforest',
      castIds: ['mark'],
      visibleIds: ['mark', 'amazon_rainforest'],
      lighting: 'overhead',
      imagePrompt:
        'Wide Establishing, high-angle, At Amazon Rainforest under overhead light, midground left, background, looking straight down background, looking down at the forest canopy, Mark points across the terracotta clearing beneath thick clay jungle foliage. Hand-molded clay animation, matte thumbprint texture, The. Hand-molded clay animation, matte thumbprint texture, rhythmic tactile feel. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 2, textSpan: 'by ancient indigenous cultures.', estimatedSeconds: 1.7 },
    clayBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5 }
  );

  assert(
    !canopyDupBeat.imagePrompt.includes('midground left, background') &&
      !canopyDupBeat.imagePrompt.includes(', looking down at') &&
      !canopyDupBeat.imagePrompt.includes('flat cap, clay skin, flat-pressed cap') &&
      canopyDupBeat.imagePrompt.includes('flat-pressed cap') &&
      !canopyDupBeat.imagePrompt.includes(', The.'),
    amazonSuite,
    'Collapses duplicate placement/gaze tokens, deduplicates flat cap vs flat-pressed cap, and drops trailing style fragment'
  );

  const lowAngleDownwardBeat = validateAndSanitizeBeat(
    {
      beatIndex: 3,
      textSpan: 'These structures indicate',
      shotType: 'Wide Shot',
      cameraAngle: 'low-angle',
      locationId: 'amazon_rainforest',
      castIds: ['elena'],
      lighting: 'overhead',
      imagePrompt:
        'Wide Shot, low-angle, At Amazon Rainforest under overhead light, foreground left, looking downward, Elena aims the LiDAR Scanner at the muddy ground below. Hand-molded clay animation, matte thumbprint texture, rhythmic tactile feel. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 3, textSpan: 'These structures indicate', estimatedSeconds: 1.3 },
    clayBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 4 }
  );

  assert(
    Boolean(lowAngleDownwardBeat.flaggedIssue?.includes('Low-angle camera conflicts with downward floor-looking framing')),
    amazonSuite,
    'Flags low-angle camera paired with downward floor-looking framing'
  );

  // ============================================================================
  // 20. CENTRALIA / DOCUMENTARY HARDENING
  // ============================================================================
  const centraliaSuite = '20. Centralia / Documentary Hardening';

  const peeledLock = sanitizePoseNeutralLock('peeling paint, staircase leading into deep shadow', 15);
  assert(
    peeledLock.includes('chipped weathered paint') &&
      peeledLock.includes('entry into deep shadow') &&
      !hasVerbEndingInIng(peeledLock),
    centraliaSuite,
    'Rewrites architectural -ing modifiers ("peeling paint", "leading into") without breaking meaning or leaving -ing words'
  );

  const officeLocClean = stripLightingFromLocationLock(
    'beige walls, light filtering through venetian blinds, wooden desk',
    15
  );
  assert(
    officeLocClean.includes('beige walls') &&
      officeLocClean.includes('wooden desk') &&
      !/,\s*through\s+venetian/i.test(officeLocClean) &&
      !/filtering/i.test(officeLocClean),
    centraliaSuite,
    'Strips light-filtering-through clause cleanly without leaving dangling ", through venetian blinds"'
  );

  const centraliaBible: StoryBible = {
    era: '1962-1980s Pennsylvania coal town',
    cast: [
      {
        id: 'thomas_miller',
        name: 'Thomas Miller',
        role: 'Coal Miner.',
        visualLock: 'Dust-stained canvas jacket, dark wool cap, leather boots, charcoal dust on cheeks',
        shortLock: 'Dust-stained canvas jacket, dark wool cap, charcoal dust on cheeks',
        detailLock: 'Calloused fingertips, coal-stained knuckles, charcoal dust on cheeks',
        bootsLock: 'Mud-caked leather work boots',
        signature: ['dark wool cap'],
        firstSceneIndex: 1,
      },
    ],
    stateTimeline: [
      {
        castId: 'thomas_miller',
        fromSceneIndex: 1,
        condition: 'underground coal soot',
        visibleMarkers: ['soot on face', 'reddened eyes'],
      },
    ],
    props: [
      {
        id: 'ballpoint_pen',
        name: 'Ballpoint Pen',
        shortLock: 'Clear plastic barrel, brass tip',
        detailLock: 'Clear plastic barrel, brass nib, dark blue ink cap',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'mine_entrance',
        name: 'Centralia Mine Entrance',
        visualLock: 'Timber pit props, dark rock arch, damp gravel ground',
      },
      {
        id: 'centralia_landfill',
        name: 'Centralia Landfill',
        visualLock: 'Charred rubbish piles, dark soil bank, rusted sheet metal',
      },
      {
        id: 'town_square',
        name: 'Abandoned Town Square',
        visualLock: 'Cracked asphalt street, boarded brick storefronts, bare winter trees',
      },
    ],
    heroObjects: [
      {
        id: 'warning_sign',
        name: 'Warning Sign',
        sceneIndex: 1,
        requiredFeatures: ['weathered steel warning sign', 'faded red lettering'],
      },
    ],
    styleVocabulary: {
      allowed: ['35mm film grain', 'muted desaturated colors'],
      banned: ['neon'],
    },
    events: ['Underground coal fire forces Centralia residents to relocate'],
    withheld: [],
    forbidden: [],
    threat: 'Invisible underground carbon monoxide',
    worldStyle: '1970s documentary realism, 35mm film grain, muted desaturated palette',
    colorPalette: 'Slate gray, rust brown, soot black',
    lighting: 'overcast daylight',
    styleFamily: 'photoreal',
    styleTag: '1970s documentary realism, 35mm film grain',
    assumptions: [],
  };

  const landfillDetailBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'started in a landfill.',
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      locationId: 'centralia_landfill',
      castIds: ['thomas_miller'],
      lighting: 'overcast',
      imagePrompt:
        'Close-Up, eye-level, Inside Centralia Landfill under overcast light, foreground center, gazing downward, Thomas Miller inspects charred debris resting atop translucent steel sections with documentary-style industrial realism. 1970s documentary realism, 35mm film grain. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 1, textSpan: 'started in a landfill.', estimatedSeconds: 2.0 },
    centraliaBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, sceneNarration: 'In 1962, a fire started in a landfill.' }
  );

  assert(
    landfillDetailBeat.imagePrompt.includes('At Centralia Landfill') &&
      !landfillDetailBeat.imagePrompt.includes('Inside Centralia Landfill') &&
      !landfillDetailBeat.imagePrompt.includes('translucent steel') &&
      landfillDetailBeat.imagePrompt.includes('exposed rock strata') &&
      !/documentary-style industrial realism/i.test(landfillDetailBeat.imagePrompt),
    centraliaSuite,
    'Uses At for exterior landfill close-up, strips hallucinated translucent steel, and removes leaked documentary-style body phrase'
  );

  const penEcuCompiled = compileBeatFromSlots(
    {
      beatIndex: 1,
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      locationId: 'mine_entrance',
      castIds: ['thomas_miller'],
      visibleIds: ['thomas_miller', 'ballpoint_pen'],
      focusId: 'ballpoint_pen',
      lighting: 'overcast',
      subjectPlacement: 'foreground center',
      physicalAction: 'Thomas Miller grips the Ballpoint Pen over a paper form',
      beatCue: 'steadying the brass nib on the dotted line',
    },
    { beatIndex: 1, textSpan: 'Residents signed the buyout forms.', estimatedSeconds: 2.0 },
    centraliaBible,
    undefined,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 3,
      sceneNarration: 'Residents signed the buyout forms.',
    }
  );

  assert(
    penEcuCompiled.imagePrompt.includes('At Centralia Mine Entrance') &&
      !penEcuCompiled.imagePrompt.includes('Inside Centralia Mine Entrance') &&
      !penEcuCompiled.imagePrompt.includes('bears soot on face') &&
      !penEcuCompiled.imagePrompt.includes('charcoal dust on cheeks') &&
      !penEcuCompiled.imagePrompt.includes('reddened eyes') &&
      !penEcuCompiled.imagePrompt.includes('dark wool cap') &&
      penEcuCompiled.imagePrompt.includes('Calloused fingertips'),
    centraliaSuite,
    'Uses At for mine entrance detail shot and keeps face/cheek state markers & headgear out of fingers/pen Extreme Close-Up'
  );

  const assembledCentralia = assembleStoryResult({
    req: {
      story: 'In 1962, a coal seam fire beneath Centralia forced the town to evacuate.',
      characterStyle: '1970s documentary realism',
      platform: 'TikTok',
      format: 'short',
      durationMode: 'automatic',
      generationMode: 'image',
    },
    bible: centraliaBible,
    scenes: [
      {
        index: 1,
        narratorLine: 'In 1962, a coal fire began.',
        estimatedSeconds: 2.0,
        beats: [landfillDetailBeat],
      },
    ],
  });

  assert(
    !Object.prototype.hasOwnProperty.call(assembledCentralia.characterSheet, 'Threat') &&
      assembledCentralia.characterSheet['Thomas Miller']?.startsWith('Coal Miner: ') &&
      !assembledCentralia.characterSheet['Thomas Miller']?.includes('.:'),
    centraliaSuite,
    'Omits synthetic Threat entry from characterSheet and normalizes trailing role punctuation'
  );

  // ============================================================================
  // 21. BOSTON MOLASSES / DATE BEATS & 2D CARTOON HARDENING
  // ============================================================================
  const molassesSuite = '21. Boston Molasses / Date Beats & 2D Hardening';

  const molassesPlan = planNarrationClips({
    story: 'In 1919, a massive wave of molasses flooded the streets of Boston, Massachusetts.',
    characterStyle: '1950s 2D cartoon, cel-shaded',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });
  const voyagerDatePlan = planNarrationClips({
    story: 'In 1977, NASA launched the Voyager 1 and Voyager 2 space probes.',
    characterStyle: 'Hand drawn ink',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });

  assert(
    molassesPlan.plannedScenes[0].beats[0]?.textSpan === 'In 1919,' &&
      molassesPlan.plannedScenes[0].beats[0]?.estimatedSeconds >= 1.0 &&
      voyagerDatePlan.plannedScenes[0].beats[0]?.textSpan === 'In 1977,' &&
      molassesPlan.plannedScenes[0].beats.map((b) => b.textSpan).join(' ') ===
        molassesPlan.plannedScenes[0].narratorLine,
    molassesSuite,
    'Isolates opening date phrases ("In 1919,", "In 1977,") onto Scene 1 Beat 1 with >= 1.0s pacing'
  );

  const sanitizedHandsLock = sanitizePoseNeutralLock('Clenched fists, wool coat sleeve, rough texture', 15);
  assert(
    !/clenched\s+fists?/i.test(sanitizedHandsLock) && sanitizedHandsLock.includes('weathered knuckles'),
    molassesSuite,
    'Rewrites posed "clenched fists" in handsLock to neutral "weathered knuckles"'
  );

  const soundText = 'Riveted iron plates groaning as steel seams crack with metallic groaning sound.';
  const sanitizedSound = sanitizeSoundWordsForImagePrompt(soundText);
  assert(
    detectSoundWordsInImagePrompt(soundText).includes('groan') &&
      detectSoundWordsInImagePrompt(soundText).includes('sound') &&
      detectSoundWordsInImagePrompt(sanitizedSound).length === 0,
    molassesSuite,
    'Detects and replaces groaning and sound nouns in still image prompts'
  );

  const molassesBible: StoryBible = {
    era: '1919 Boston',
    cast: [
      {
        id: 'boston_resident',
        name: 'Boston Resident',
        role: 'Eyewitness',
        visualLock:
          'A man wearing a 1910s woolen newsboy cap, thick overcoat with brass buttons, and high-laced leather boots. He stands firmly on the cobblestone street with a look of wide-eyed shock.',
        shortLock: 'Wool newsboy cap, thick overcoat, brass buttons, high-laced leather boots',
        handsLock: 'Clenched fists, wool coat sleeve, rough texture',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    locations: [
      {
        id: 'molasses_storage_site',
        name: 'Molasses Storage Site',
        visualLock: 'Large industrial lot with a massive metal tank structure and dirt ground',
        fixedElements: ['massive metal tank', 'wooden fencing', 'dirt ground'],
      },
      {
        id: 'north_end_street',
        name: 'North End Street',
        visualLock: 'Narrow cobblestone street bordered by brick tenement buildings and wooden window frames',
        fixedElements: ['cobblestone street', 'brick facade', 'iron lamp post'],
      },
    ],
    styleVocabulary: {
      allowed: ['1950s 2D cel-animation', 'expressive linework'],
      banned: ['photorealistic pores'],
    },
    events: ['Molasses tank ruptures and floods North End Street'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Hand-drawn 1950s cel-animation, expressive linework, nostalgic mood',
    colorPalette: 'Deep amber, espresso brown, brick red',
    lighting: 'warm amber light',
    styleFamily: 'illustration_2d',
    styleTag: 'Hand-drawn 1950s cel-animation, expressive linework, nostalgic mood',
    assumptions: [],
  };

  const tankCloseUp = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      textSpan: 'holding over two million',
      shotType: 'Close-Up',
      cameraAngle: 'low-angle',
      locationId: 'molasses_storage_site',
      lighting: 'amber',
      imagePrompt:
        'Close-Up, low-angle, Inside Molasses Storage Site under amber light, midground right, center, facing the molasses wave, gaze toward the wave, Riveted iron plates groaning with metallic groaning sound, amber light shifting across 1950s cel-shaded illustration, cresting high to visually imply the specified height and speed. Hand-drawn 1950s cel-animation, expressive linework, nostalgic mood. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 2, textSpan: 'holding over two million', estimatedSeconds: 1.7 },
    molassesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );

  assert(
    tankCloseUp.imagePrompt.includes('At Molasses Storage Site') &&
      !tankCloseUp.imagePrompt.includes('Inside Molasses Storage Site') &&
      !tankCloseUp.imagePrompt.includes('midground right, center') &&
      !tankCloseUp.imagePrompt.includes('facing the molasses wave, gaze toward the wave') &&
      !tankCloseUp.imagePrompt.includes('groaning') &&
      !tankCloseUp.imagePrompt.includes('amber light shifting') &&
      !tankCloseUp.imagePrompt.includes('1950s cel-shaded illustration') &&
      !tankCloseUp.imagePrompt.includes('to visually imply the specified height and speed'),
    molassesSuite,
    'Fixes At Molasses Storage Site, strips conflicting placement/gaze/sound/motion/meta/style leaks cleanly'
  );

  const wallDetailClean = validateAndSanitizeBeat(
    {
      beatIndex: 5,
      textSpan: 'in the North End neighborhood.',
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      locationId: 'north_end_street',
      lighting: 'golden',
      imagePrompt:
        'Extreme Close-Up, eye-level, At North End Street under golden light, foreground center, facing the camera directly, A faint amber swirl of dried molasses stains the rough brick wall, sunlight hitting from upper-left casting sharp shadows, 1950s cel-shaded hand-drawn illustration style, thick charcoal line work, muted brick red and espresso brown palette, A faint amber swirl of dried molasses on a weathered brick wall surface, no residents present. Hand-drawn 1950s cel-animation, expressive linework, nostalgic mood. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 5, textSpan: 'in the North End neighborhood.', estimatedSeconds: 2.1 },
    molassesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 6 }
  );

  assert(
    !wallDetailClean.imagePrompt.includes('facing the camera directly') &&
      !wallDetailClean.imagePrompt.includes('no residents present') &&
      !wallDetailClean.imagePrompt.includes('thick charcoal line work') &&
      !wallDetailClean.imagePrompt.includes('espresso brown palette') &&
      wallDetailClean.imagePrompt.includes('Details: North End Street:') &&
      (wallDetailClean.imagePrompt.match(/faint amber swirl/gi) || []).length === 1,
    molassesSuite,
    'Removes inanimate camera gaze, negative phrasing, palette dump, repeated swirl clause, and keeps North End Street Details fallback'
  );

  const assembledMolasses = assembleStoryResult({
    req: {
      story: 'In 1919, a massive wave of molasses flooded the streets of Boston, Massachusetts.',
      characterStyle: '1950s 2D cartoon',
      platform: 'TikTok',
      format: 'short',
      durationMode: 'automatic',
      generationMode: 'image',
    },
    bible: molassesBible,
    scenes: [
      {
        index: 1,
        narratorLine: 'In 1919, a massive wave of molasses flooded Boston.',
        estimatedSeconds: 2.0,
        beats: [tankCloseUp],
      },
    ],
  });

  assert(
    !assembledMolasses.characterSheet['Boston Resident']?.includes('He stands firmly') &&
      /\. Fixed elements:/.test(assembledMolasses.locationSheet['North End Street'] || '') &&
      /\. Fixed elements:/.test(assembledMolasses.locationSheet['Molasses Storage Site'] || ''),
    molassesSuite,
    'Strips posed narrative sentences from characterSheet and terminates locationSheet descriptions with a period before Fixed elements:'
  );

  // ============================================================================
  // 22. TIMELINE TIMESTAMP FORMATTING
  // ============================================================================
  const workflowSuite = '22. Timeline Timestamps';

  assert(
    formatSrtTimestamp(65.25) === '00:01:05,250' &&
      formatSrtTimestamp(0) === '00:00:00,000',
    workflowSuite,
    'Formats sequential timestamp strings cleanly for Markdown overlay notes'
  );
  // ============================================================================
  // 23. NORSE / STORYBOARD AUDIT HARDENING & REGRESSION SUITE
  // ============================================================================
  const auditSuite = '23. STORYBOARD AUDIT HARDENING';

  const mechFaceLock = sanitizePoseNeutralLock(
    'Mechanical face with glowing mechanical eyes, decaying human skin, decomposing human body, leather tunic',
    16
  );
  const actionStrippedLock = sanitizePoseNeutralLock(
    'Tall warrior crouching low and holding an iron axe while flying forward',
    16
  );
  assert(
    mechFaceLock.includes('glowing mechanical eyes') &&
      mechFaceLock.includes('decaying human skin') &&
      mechFaceLock.includes('decomposing human body') &&
      !hasVerbEndingInIng('glowing mechanical eyes, decaying human skin, decomposing human body') &&
      !actionStrippedLock.includes('crouching') &&
      !actionStrippedLock.includes('holding') &&
      !actionStrippedLock.includes('flying'),
    auditSuite,
    'Preserves visual-state -ing adjectives in locks while still stripping progressive action verbs'
  );

  const grimStill = sanitizeSoundWordsForImagePrompt('Vikings line the prow, jaws set in grim silence');
  assert(
    detectSoundWordsInImagePrompt(grimStill).length === 0 &&
      !/\bgrim\s+dust\b/i.test(grimStill) &&
      /\btense\s+stillness\b/i.test(grimStill),
    auditSuite,
    'Sanitizes "in grim silence" cleanly without producing "grim dust hanging still"'
  );

  const cleanedCutoff = stripTrailingCutoffFragment(
    'The rough-cut timber hull and weathered prow reflect the muted tones of the heavy.'
  );
  assert(
    cleanedCutoff === 'The rough-cut timber hull and weathered prow reflect the muted tones',
    auditSuite,
    'Strips trailing dangling preposition+determiner+adjective cutoff fragment ("of the heavy.")'
  );

  const norseBible: StoryBible = {
    cast: [
      {
        id: 'ivar',
        name: 'Ivar The Boneless',
        role: 'Commander',
        visualLock: 'robot with mechanical face, glowing mechanical eyes, decaying human body, scarred leather tunic, iron pauldrons',
        faceLock: 'angular mechanical face with glowing cyan eyes and hinged iron jaw',
        signature: ['glowing cyan eyes', 'iron pauldrons'],
      },
      {
        id: 'halfdan',
        name: 'Halfdan Ragnarsson',
        role: 'Commander',
        visualLock: 'robot with mechanical face, weathered iron chinplate, heavy furs, chainmail',
        faceLock: 'brushed steel mask, weathered iron chinplate',
        signature: ['heavy furs', 'weathered iron chinplate'],
      },
      {
        id: 'norse_warrior',
        name: 'Norse Warrior',
        role: 'Coalition Warrior',
        visualLock: 'decaying human limbs, round iron helmet, wool cloak, wooden round shield',
        faceLock: 'hollow metallic mask under round iron helmet',
        signature: ['round iron helmet', 'wooden round shield'],
      },
    ],
    props: [
      {
        id: 'war_axe',
        name: 'Iron War Axe',
        shortLock: 'bearded iron axe head on ash wood shaft',
      },
    ],
    locations: [
      {
        id: 'danelaw_settlement',
        name: 'Danelaw Settlement',
        visualLock: 'muddy timber-palisade village with thatched longhouses beside coastal marsh',
        exteriorLock: 'muddy timber-palisade village with thatched longhouses and hearth smoke',
        fixedElements: ['timber palisade', 'thatched longhouses', 'muddy lane'],
      },
    ],
    spatialMap: 'Longhouses sit left; timber palisade curves right toward the shore.',
    events: ['Coalition arrives', 'Settlers fortify the palisade'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Gritty historical realism',
    colorPalette: 'Slate gray, weathered timber brown, muted iron',
    lighting: 'diffuse overcast sunlight',
    styleFamily: 'photoreal',
    styleTag: 'Gritty historical realism',
    assumptions: [],
  };

  const compiledNorseBeat = compileBeatFromSlots(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'danelaw_settlement',
      lighting: 'diffuse, overcast sunlight, overcast sunlight',
      subjectPlacement: 'background center, static, The camera observes Ivar and Halfdan',
      physicalAction:
        'Ivar presses a mechanical palm against the Iron War Axe while Halfdan watches Norse warriors reinforce the timber palisade.',
      beatCue: 'The mechanical faces catch the pale gray sky overhead.',
    },
    {
      beatIndex: 2,
      textSpan: 'The coalition fortified their new Danelaw stronghold.',
      estimatedSeconds: 4.5,
    },
    norseBible,
    undefined,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 5,
      sceneNarration: 'The coalition fortified their new Danelaw stronghold.',
    }
  );

  const lightMatchCount = (compiledNorseBeat.imagePrompt.match(/overcast sunlight/gi) || []).length;
  assert(
    lightMatchCount === 1 &&
      !/static/i.test(compiledNorseBeat.imagePrompt.split('Details:')[0]) &&
      !/the\s+camera\s+observes/i.test(compiledNorseBeat.imagePrompt) &&
      compiledNorseBeat.imagePrompt.includes('weathered palm') &&
      !compiledNorseBeat.imagePrompt.includes('mechanical palm') &&
      compiledNorseBeat.imagePrompt.includes('. The mechanical faces catch the pale gray sky overhead') &&
      compiledNorseBeat.imagePrompt.includes('Ivar The Boneless:') &&
      compiledNorseBeat.imagePrompt.includes('Halfdan Ragnarsson:') &&
      compiledNorseBeat.imagePrompt.includes('Norse Warrior:'),
    auditSuite,
    'Deduplicates repeated lighting, strips static/camera prose, guards organic palm anatomy, joins full sentences cleanly, and retains partial-name cast locks in Details'
  );

  const ledgerWithAngles = compileStoryBeatLedger(
    norseBible,
    [
      {
        index: 1,
        narratorLine: 'In 865 AD, Ivar and Halfdan landed their coalition on the coast.',
        estimatedSeconds: 8,
        beats: [
          { beatIndex: 1, textSpan: 'In 865 AD,', estimatedSeconds: 2 },
          { beatIndex: 2, textSpan: 'Ivar and Halfdan landed', estimatedSeconds: 3 },
          { beatIndex: 3, textSpan: 'their coalition on the coast.', estimatedSeconds: 3 },
        ],
      },
    ],
    true
  );
  const ledgerEntries = ledgerWithAngles.beatLedger || [];
  const anglePairsClean =
    ledgerEntries.length === 3 &&
    ledgerEntries.every(
      (entry, idx) => idx === 0 || entry.cameraAngle !== ledgerEntries[idx - 1].cameraAngle
    );
  assert(
    anglePairsClean,
    auditSuite,
    'Rotates cameraAngle across consecutive compileStoryBeatLedger entries'
  );

  const warriorGroupNorm = normalizeConsecutiveGroupCounts([
    {
      index: 1,
      narratorLine: 'A coalition marched across the shore.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Warriors marched forward.',
          imagePrompt: 'Wide Shot, eye-level, At Danelaw Settlement, twelve Norse warriors march along the muddy path.',
          estimatedSeconds: 3,
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
        },
        {
          beatIndex: 2,
          textSpan: 'They raised shields.',
          imagePrompt: 'Medium Shot, low-angle, At Danelaw Settlement, three Norse warriors raise wooden shields along the muddy path.',
          estimatedSeconds: 3,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
        },
      ],
    },
  ]);
  assert(
    warriorGroupNorm[0].beats[1].imagePrompt.includes('twelve Norse warriors'),
    auditSuite,
    'Normalizes warrior group counts consistently across consecutive scene beats'
  );

  const repeatActionIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'Coalition ships reached the English shore.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Coalition ships reached',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            lighting: 'diffuse overcast sunlight',
            locationId: 'danelaw_settlement',
            castIds: ['ivar'],
            imagePrompt:
              'Medium Shot, eye-level, At Danelaw Settlement under diffuse overcast sunlight, foreground left, Ivar The Boneless stands on the muddy timber pier beside the wooden prow. Details: Ivar The Boneless: mechanical face, glowing cyan eyes, iron pauldrons. Danelaw Settlement: muddy timber-palisade village. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 3,
          },
          {
            beatIndex: 2,
            textSpan: 'the English shore.',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            view: 'exterior',
            lighting: 'diffuse overcast sunlight',
            locationId: 'danelaw_settlement',
            castIds: ['ivar'],
            imagePrompt:
              'Medium Shot, low-angle, At Danelaw Settlement under diffuse overcast sunlight, foreground right, Ivar The Boneless stands on the muddy timber pier beside the wooden prow. Details: Ivar The Boneless: mechanical face, glowing cyan eyes, iron pauldrons. Danelaw Settlement: muddy timber-palisade village. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
    norseBible,
    'image'
  );
  assert(
    repeatActionIssues.some((i) => i.code === 'repetitive_action_stage'),
    auditSuite,
    'Flags repetitive same-scene shotType + action verb beats'
  );

  // ============================================================================
  // SUITE 20: SMART STORY ADAPTER (ZACK D. PATTERNS, MULTI-LOCATION & GRAMMAR FIXES)
  // ============================================================================
  const adapterSuite = 'Smart Story Adapter & Prompt Hygiene';
  const silentWorldScenes = [
    {
      index: 1,
      narratorLine: 'What if one day the world went completely silent?',
      estimatedSeconds: 3.1,
      beats: [
        { beatIndex: 1, textSpan: 'What if one day the world', estimatedSeconds: 1.5 },
        { beatIndex: 2, textSpan: 'went completely silent?', estimatedSeconds: 1.6 },
      ],
    },
    {
      index: 2,
      narratorLine: 'People stopped speaking, and music vanished.',
      estimatedSeconds: 3.5,
      beats: [
        { beatIndex: 1, textSpan: 'People stopped speaking,', estimatedSeconds: 1.7 },
        { beatIndex: 2, textSpan: 'and music vanished.', estimatedSeconds: 1.8 },
      ],
    },
    {
      index: 3,
      narratorLine: 'At first, panic reigned in the sudden absence of noise.',
      estimatedSeconds: 4.0,
      beats: [
        { beatIndex: 1, textSpan: 'At first, panic reigned', estimatedSeconds: 1.8 },
        { beatIndex: 2, textSpan: 'in the sudden absence of noise.', estimatedSeconds: 2.2 },
      ],
    },
    {
      index: 4,
      narratorLine: 'But soon humanity learned to listen differently.',
      estimatedSeconds: 4.0,
      beats: [
        { beatIndex: 1, textSpan: 'But soon humanity learned', estimatedSeconds: 2.0 },
        { beatIndex: 2, textSpan: 'to listen differently.', estimatedSeconds: 2.0 },
      ],
    },
    {
      index: 5,
      narratorLine: 'We found rhythm in the sway of trees and the patter of rain against windows.',
      estimatedSeconds: 5.5,
      beats: [
        { beatIndex: 1, textSpan: 'We found rhythm in the sway of trees', estimatedSeconds: 2.7 },
        { beatIndex: 2, textSpan: 'and the patter of rain against windows.', estimatedSeconds: 2.8 },
      ],
    },
    {
      index: 6,
      narratorLine: 'Communication evolved into intricate hand gestures and intense eye contact.',
      estimatedSeconds: 5.0,
      beats: [
        { beatIndex: 1, textSpan: 'Communication evolved into intricate hand gestures', estimatedSeconds: 2.5 },
        { beatIndex: 2, textSpan: 'and intense eye contact.', estimatedSeconds: 2.5 },
      ],
    },
    {
      index: 7,
      narratorLine: 'Silence revealed truths once hidden behind words, and in that quiet, we finally understood each other.',
      estimatedSeconds: 7.0,
      beats: [
        { beatIndex: 1, textSpan: 'Silence revealed truths once hidden behind words,', estimatedSeconds: 3.5 },
        { beatIndex: 2, textSpan: 'and in that quiet, we finally understood each other.', estimatedSeconds: 3.5 },
      ],
    },
  ];

  const silentProfile = analyzeStoryAdaptation(silentWorldScenes, { storyMode: 'auto' });
  assert(
    silentProfile.archetype === 'what_if_speculative' &&
      silentProfile.isMultiLocationDynamic === true &&
      silentProfile.allowsBeatLocationCutaways === true &&
      silentProfile.targetMinDistinctLocations >= 5 &&
      silentProfile.scenePlans[0]?.beats[0]?.pattern === 'cold_open_anomaly' &&
      silentProfile.scenePlans[6]?.beats[1]?.pattern === 'payoff_revelation_frame',
    adapterSuite,
    'Classifies What-If speculative script as multi-location dynamic with Zack D. cold open and payoff patterns'
  );

  const zackDScienceArchetype = classifyStoryArchetype(
    'What happens inside your stomach if you swallow chewing gum? Your esophagus pushes the gum past the vocal cords and into gastric acid.'
  );
  const historicalArchetype = classifyStoryArchetype(
    'In 1969, the Apollo 11 mission reached the Moon.'
  );
  assert(
    zackDScienceArchetype === 'science_anatomy_explainer' &&
      historicalArchetype === 'historical_documentary',
    adapterSuite,
    'Routes science/anatomy explainer and historical documentary scripts to their distinct archetypes'
  );

  const multiLocBible: StoryBible = {
    cast: [
      {
        id: 'observer',
        name: 'The Observer',
        role: 'Everyman witness',
        visualLock: 'low-poly figure wearing a slate jacket and dark trousers',
        shortLock: 'low-poly figure in a slate jacket',
      },
    ],
    locations: [
      { id: 'loc_city', name: 'City Crosswalk', visualLock: 'blocky intersection with traffic signals and low-poly skyscrapers', locationType: 'exterior' },
      { id: 'loc_stage', name: 'Empty Concert Stage', visualLock: 'wooden stage floor with frozen speakers and silent microphones', locationType: 'interior' },
      { id: 'loc_subway', name: 'Subway Platform', visualLock: 'tiled underground station with halted commuter cars', locationType: 'interior' },
      { id: 'loc_park', name: 'Wind-Swept Park Avenue', visualLock: 'gravel walkway lined with swaying low-poly birch trees', locationType: 'exterior' },
      { id: 'loc_window', name: 'Rain-Streaked Apartment Window', visualLock: 'warm wooden interior wall beside a tall glass window pane', locationType: 'interior' },
      { id: 'loc_cafe', name: 'Neighborhood Cafe Counter', visualLock: 'wooden booth tables across a cozy corner cafe interior', locationType: 'interior' },
      { id: 'loc_overlook', name: 'Waterfront Rooftop Overlook', visualLock: 'concrete rooftop parapet overlooking a wide harbor skyline', locationType: 'exterior' },
    ],
    events: ['sudden global silence', 'music halts', 'crowd panic', 'nature rhythm', 'gestural communication', 'quiet understanding'],
    withheld: [],
    forbidden: [],
    worldStyle: 'low-poly PS1-era 3D graphics',
    colorPalette: 'muted steel slate, warm amber tungsten',
    lighting: 'overcast, flat diffusion light',
    styleFamily: 'stylized_3d',
    archetype: 'what_if_speculative',
    assumptions: [],
  };

  const adaptedBible = compileStoryBeatLedger(multiLocBible, silentWorldScenes, true);
  const distinctRoutedLocs = new Set((adaptedBible.beatLedger || []).map((e) => e.locationId).filter(Boolean));
  const scene5Locs = (adaptedBible.beatLedger || [])
    .filter((e) => e.sceneIndex === 5)
    .map((e) => e.locationId);
  assert(
    distinctRoutedLocs.size >= 4 &&
      scene5Locs.length === 2 &&
      scene5Locs[0] !== scene5Locs[1],
    adapterSuite,
    'Routes dynamic What-If storyboard across 4+ distinct environments and splits contrasting beat locations'
  );

  const eyeSanitized = sanitizeSoundWordsForImagePrompt('silent eyes and a silent nod near the silent room');
  const collapsedLight = formatLightSuffix('overcast, flat diffusion light, flat diffusion light');
  const assembledWhatIf = assembleStoryResult({
    req: {
      story: silentWorldScenes.map((s) => s.narratorLine).join(' '),
      characterStyle: 'low-poly PS1-era 3D graphics',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      storyMode: 'auto',
      yearStamp: true,
    },
    bible: {
      ...adaptedBible,
      locations: adaptedBible.locations.map((l) =>
        l.id === 'loc_window' ? { ...l, visualLock: 'warm wooden interior wall, .', fixedElements: ['tall window'] } : l
      ),
    },
    scenes: silentWorldScenes.map((s) => ({
      ...s,
      beats: s.beats.map((b) => ({
        ...b,
        imagePrompt: `Medium Shot, eye-level, At City Crosswalk, low-poly figure. Low-poly PS1-era 3D graphics. Vertical 9:16 portrait composition. --ar 9:16`,
        shotType: 'Medium Shot',
        cameraAngle: 'eye-level',
        locationId: 'loc_city',
      })),
    })),
  });
  assert(
    eyeSanitized.includes('unblinking eyes') &&
      !eyeSanitized.includes('still and motionless eyes') &&
      collapsedLight === 'overcast, flat diffusion light' &&
      !Object.values(assembledWhatIf.locationSheet).some((v) => v.includes(', .')) &&
      assembledWhatIf.yearStamp === true &&
      assembledWhatIf.resolvedArchetype === 'what_if_speculative',
    adapterSuite,
    'Fixes silent->unblinking eyes grammar, deduplicates lighting suffix, removes trailing comma-period in locationSheet, and keeps Year Stamp enabled by default'
  );

  // Indirect viral hook & hybrid archetype resolution
  const indirectViralArchetype = classifyStoryArchetype(
    'Every phone on Earth stopped ringing at 3:14 AM for five minutes straight.'
  );
  const hybridUpgraded = hybridResolveArchetype('character_narrative', 'what_if_speculative', 'auto');
  const hybridHistoricalGuarded = hybridResolveArchetype('historical_documentary', 'what_if_speculative', 'auto');
  assert(
    indirectViralArchetype === 'what_if_speculative' &&
      hybridUpgraded === 'what_if_speculative' &&
      hybridHistoricalGuarded === 'historical_documentary',
    adapterSuite,
    'Classifies indirect viral What-If hooks and applies safe hybrid archetype resolution'
  );

  // Dynamic multi-location beats allow mixed exterior + peopled interior scenes without whereabouts_mismatch,
  // while Continuity-Locked historical scenes still enforce whereabouts isolation.
  const mixedSideDynamicScenes = [
    {
      index: 1,
      narratorLine: 'We found rhythm in the sway of trees and the patter of rain against windows.',
      estimatedSeconds: 5.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'We found rhythm in the sway of trees',
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
          view: 'exterior' as const,
          lighting: 'overcast light',
          locationId: 'loc_park',
          castIds: ['observer'],
          visibleIds: ['observer'],
          imagePrompt:
            'Wide Shot, eye-level, At Wind-Swept Park Avenue under overcast light, midground left, The Observer tilts his head beside swaying low-poly birch trees while wearing a slate jacket and dark trousers. Low-poly PS1-era 3D graphics.',
          estimatedSeconds: 2.7,
        },
        {
          beatIndex: 2,
          textSpan: 'and the patter of rain against windows.',
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'interior' as const,
          lighting: 'warm amber light',
          locationId: 'loc_window',
          castIds: ['observer'],
          visibleIds: ['observer'],
          imagePrompt:
            'Medium Shot, low-angle, Inside Rain-Streaked Apartment Window under warm amber light, foreground right, The Observer presses pale fingertips gently against the tall glass window pane beside the warm wooden interior wall while wearing a slate jacket and dark trousers. Low-poly PS1-era 3D graphics.',
          estimatedSeconds: 2.8,
        },
      ],
    },
  ];
  const dynamicMixedIssues = validateContinuityAndLedger(
    mixedSideDynamicScenes,
    {
      ...multiLocBible,
      archetype: 'what_if_speculative',
      whereabouts: [
        {
          sceneIndex: 1,
          castId: 'observer',
          castName: 'The Observer',
          locationId: 'loc_park',
          place: 'Wind-Swept Park Avenue',
          insideOutside: 'outside',
          suited: 'unsuited',
        },
      ],
    },
    'image',
    { yearStampEnabled: false }
  );
  const historicalMixedIssues = validateContinuityAndLedger(
    mixedSideDynamicScenes,
    {
      ...multiLocBible,
      archetype: 'historical_documentary',
      whereabouts: [
        {
          sceneIndex: 1,
          castId: 'observer',
          castName: 'The Observer',
          locationId: 'loc_park',
          place: 'Wind-Swept Park Avenue',
          insideOutside: 'outside',
          suited: 'unsuited',
        },
      ],
    },
    'image',
    { yearStampEnabled: false }
  );
  assert(
    !dynamicMixedIssues.some((i) => i.code === 'whereabouts_mismatch') &&
      historicalMixedIssues.some((i) => i.code === 'whereabouts_mismatch'),
    adapterSuite,
    'Allows mixed exterior/interior cutaways on dynamic What-If stories while keeping strict historical whereabouts checks'
  );

  // compileBeatFromSlots honors dynamic ledger cutaway locationId/view over stale repeated rawBeat.locationId
  const cutawayLedgerEntry = {
    sceneIndex: 5,
    beatIndex: 2,
    locationId: 'loc_window',
    view: 'interior' as const,
    lighting: 'warm amber',
    castIds: ['observer'],
    visibleIds: ['observer'],
    shotType: 'Medium Shot',
    cameraAngle: 'eye-level',
  };
  const compiledCutawayBeat = compileBeatFromSlots(
    {
      beatIndex: 2,
      locationId: 'loc_city',
      view: 'exterior',
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      subjectPlacement: 'foreground right, facing the glass pane',
      physicalAction: 'The Observer watches raindrops trailing steadily down the cool apartment window glass',
      beatCue: 'warm tungsten glow grazing wooden sash frames',
    },
    { beatIndex: 2, textSpan: 'and the patter of rain against windows.', estimatedSeconds: 2.8 },
    multiLocBible,
    cutawayLedgerEntry,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 5,
      sceneNarration: 'We found rhythm in the sway of trees and the patter of rain against windows.',
      fullNarration: silentWorldScenes.map((s) => s.narratorLine).join(' '),
      yearStampEnabled: false,
      visualPattern: 'contrast_environment_cut',
    }
  );
  assert(
    compiledCutawayBeat.locationId === 'loc_window' &&
      compiledCutawayBeat.view === 'interior' &&
      compiledCutawayBeat.visualPattern === 'contrast_environment_cut',
    adapterSuite,
    'Dynamic slot compiler enforces ledger cutaway location/view and visualPattern'
  );

  // loop_bridge_to_hook, Video assembly & AI Assistant summary parity
  const loopProfile = analyzeStoryAdaptation(silentWorldScenes, {
    storyMode: 'what_if_speculative',
    loopEndingToHook: true,
  });
  const loopBeatPlan = loopProfile.scenePlans[6]?.beats[1];
  const loopDirective = buildBeatPatternDirective(loopBeatPlan, 'What if one day the world went completely silent');
  const videoAssembled = assembleStoryResult({
    req: {
      story: silentWorldScenes.map((s) => s.narratorLine).join(' '),
      characterStyle: 'low-poly PS1-era 3D graphics',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      storyMode: 'what_if_speculative',
      loopEndingToHook: true,
    },
    bible: {
      ...adaptedBible,
      adaptationNotes: 'Shift across city crosswalk, empty stage, park, window, and harbor overlook.',
    },
    scenes: [
      {
        index: 1,
        narratorLine: 'What if one day the world went completely silent?',
        estimatedSeconds: 5,
        beats: [compiledCutawayBeat],
      },
    ],
  });
  const assistantCtx = buildStoryContextSummary(videoAssembled, 'short');
  assert(
    loopBeatPlan?.pattern === 'loop_bridge_to_hook' &&
      loopDirective.includes('LOOP BRIDGE TO HOOK') &&
      videoAssembled.loopEndingToHook === true &&
      assistantCtx.includes('Story Adapter: what_if_speculative') &&
      assistantCtx.includes('Loop Ending to Hook: enabled') &&
      assistantCtx.includes('Pattern: contrast_environment_cut'),
    adapterSuite,
    'Activates loop_bridge_to_hook, preserves flags in Video I2V assembly, and syncs AI Assistant context'
  );

  // Regression tests for Moon What-If audit fixes:
  // 1) Coordinate adjectives & bare prep+det commas preserve prepositions ("against the", "into the dry, sienna-hued ground")
  // 2) "A wide view. The night sky..." strips cleanly without leaving "A wide The night sky..."
  // 3) "midground left, center" collapses to "midground left"
  // 4) stripLightingFromLocationLock drops "The ceiling." stubs and avoids smashing "transparent pillars tree trunks"
  // 5) fixBrokenArticleLockGrammar inserts comma between "translucent silhouette" and "Transparent..."
  // 6) Dynamic ledger + slot compiler align prose location ("Coastal Shoreline") and keep pure cosmic beats cast-free
  const coordFixed = stripTrailingCutoffFragment(
    'The figure watches, hands pressed against the, shifting cracked earth, fingers pressing into the dry, sienna-hued ground'
  );
  const brokenCoord = isSentenceBrokenOrCutoff(
    'The figure watches, framed against the vast, empty expanse beneath open stars.'
  );
  const locNoCeilingStub = stripLightingFromLocationLock(
    'High-tech climate screens, steel desks. Softly illuminated ceiling. The ceiling.',
    25
  );
  const locNoSmashedNouns = stripLightingFromLocationLock(
    'Transparent pillars with softly lit tree trunks.',
    12
  );
  const fixedCastGrammar = fixBrokenArticleLockGrammar(
    'translucent silhouette Transparent bubble-like humanoid skin, glowing cyan chest core'
  );
  const moonSanitizedBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      lighting: 'natural',
      locationId: 'loc_city',
      castIds: ['observer'],
      imagePrompt:
        'A wide view. The night sky features a black void overhead, midground left, center, The Observer walks toward foreground center cracked curb while hands remain pressed against the foreground left, shifting stone ledge.',
    },
    { beatIndex: 2, textSpan: 'The night sky would turn much darker', estimatedSeconds: 3 },
    multiLocBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );

  const moonPlannedScenes = [
    {
      index: 1,
      narratorLine:
        'What if the moon suddenly vanished tonight? Without the moon, our tides would immediately stop, turning coastal shorelines into stagnant deserts.',
      estimatedSeconds: 8,
      beats: [
        { beatIndex: 1, textSpan: 'What if the moon suddenly vanished tonight?', estimatedSeconds: 2.5 },
        {
          beatIndex: 2,
          textSpan: 'Without the moon, our tides would immediately stop, turning coastal shorelines into stagnant deserts.',
          estimatedSeconds: 5.5,
        },
      ],
    },
  ];
  const moonBible: StoryBible = {
    ...multiLocBible,
    archetype: 'what_if_speculative',
    locations: [
      {
        id: 'loc_orbit',
        name: 'Orbital Earth Vista',
        locationType: 'exterior',
        visualLock: 'Curving Earth horizon from low orbit beside deep starfield void',
      },
      {
        id: 'loc_shore',
        name: 'Coastal Shoreline',
        locationType: 'exterior',
        visualLock: 'Rocky tide pools, wet sand flat, motionless shallow surf',
      },
      {
        id: 'loc_city',
        name: 'City Plaza',
        locationType: 'exterior',
        visualLock: 'Paved urban crosswalk, brick facades, unlit street lamps',
      },
    ],
    whereabouts: [
      {
        sceneIndex: 1,
        castId: 'observer',
        castName: 'The Observer',
        locationId: 'loc_city',
        place: 'City Plaza',
        insideOutside: 'outside',
        suited: 'unsuited',
      },
    ],
  };
  const compiledMoonBible = compileStoryBeatLedger(moonBible, moonPlannedScenes, false);
  const s1b1Ledger = compiledMoonBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 1);
  const s1b2Ledger = compiledMoonBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 2);

  const shorelineAlignedBeat = compileBeatFromSlots(
    {
      beatIndex: 2,
      locationId: 'loc_shore',
      view: 'exterior',
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      subjectPlacement: 'midground center, facing rocky tide pools',
      physicalAction: 'Shallow ocean waves freeze beside wet sand and stagnant coastal shorelines',
      beatCue: 'salt crust forming along motionless beach pebbles under dim overcast light',
      castIds: ['observer'],
    },
    { beatIndex: 2, textSpan: 'Without the moon, our tides would immediately stop, turning coastal shorelines into stagnant deserts.', estimatedSeconds: 5.5 },
    compiledMoonBible,
    {
      sceneIndex: 1,
      beatIndex: 2,
      locationId: 'loc_city',
      view: 'exterior',
      lighting: 'overcast',
      castIds: ['observer'],
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
    },
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );

  assert(
    coordFixed.includes('against the shifting cracked earth') &&
      coordFixed.includes('into the dry, sienna-hued ground') &&
      !brokenCoord &&
      !/\bThe ceiling\b/i.test(locNoCeilingStub) &&
      locNoSmashedNouns.includes('pillars, tree trunks') &&
      fixedCastGrammar.includes('translucent silhouette, Transparent') &&
      !/\bA wide The night sky\b/i.test(moonSanitizedBeat.imagePrompt) &&
      !/\bmidground left,\s*center\b/i.test(moonSanitizedBeat.imagePrompt) &&
      moonSanitizedBeat.imagePrompt.includes('against the shifting stone ledge') &&
      isCosmicOrPlanetaryBeatText('Without the moon, Earth would wobble on its axis.') &&
      !isCosmicOrPlanetaryBeatText('Humanity would face constant darkness.') &&
      (s1b1Ledger?.castIds?.length ?? 0) === 0 &&
      s1b2Ledger?.locationId === 'loc_shore' &&
      shorelineAlignedBeat.locationId === 'loc_shore',
    adapterSuite,
    'Fixes coordinate prepositions, wide-view remnants, comma placements, lock joins, dynamic shoreline alignment, and cast-free cosmic beats'
  );

  // Regression tests for Memories Backup What-If audit fixes:
  // 1) Cast lock deduplicates "glowing wing projections" vs "wing-like projections" & keeps archetype ("Iridescent humanoid") first
  // 2) Location lock "Space void, ribbons" is valid (not dropped or flagged as malformed fragment)
  // 3) Materialization verbs (coalesces, crystallizes, rippling) satisfy body/hand pose check
  // 4) Canonical header strips mid-header subject splice ("Degraded User midground left, Ethereal Citizen, facing towards pod") & "., " collisions
  // 5) Forbidden scene hues (e.g. "Grey" in Scene 2) are neutralized in body/Details
  // 6) Returning/vanishing prop ("Memory Orb" in Scene 5 Beat 1 after Scenes 1-2) is not flagged for missing previous-beat setup
  // 7) Broken ". reflecting" period & mid-scene lighting drift ("dim pearlescent white light" -> "neutral white") are cleaned deterministically
  const memoriesBible: StoryBible = {
    cast: [
      {
        id: 'ethereal_citizen',
        name: 'Ethereal Citizen',
        role: 'Digital society citizen',
        visualLock: 'Iridescent humanoid, translucent silk robes, glowing wing projections, iridescent skin, wing-like projections.',
        shortLock: 'translucent silk robes, Iridescent humanoid, glowing wing projections, iridescent skin, wing-like projections',
        exteriorLock: 'translucent silk robes, Iridescent humanoid, glowing wing projections, iridescent skin, wing-like projections',
        interiorLock: 'translucent silk robes, Iridescent humanoid, glowing wing projections, iridescent skin, wing-like projections',
        firstSceneIndex: 1,
      },
      {
        id: 'degraded_user',
        name: 'Degraded User',
        role: 'Fragmented backup recipient',
        visualLock: 'Flickering humanoid figure with unstable holographic skin texture and tattered muted robes.',
        shortLock: 'flickering humanoid figure, unstable holographic skin, tattered muted robes',
        firstSceneIndex: 2,
      },
      {
        id: 'ancient_archivist',
        name: 'Ancient Archivist',
        role: 'Keeper of epochs',
        visualLock: 'Ancient entity, starlight robes, crystalline horns, gold filigree.',
        shortLock: 'Ancient entity, starlight robes, crystalline horns, gold filigree',
        firstSceneIndex: 5,
      },
    ],
    props: [
      {
        id: 'memory_orb',
        name: 'Memory Orb',
        shortLock: 'Glowing translucent glass sphere, internal light, smooth surface',
        exteriorLock: 'Glowing translucent glass sphere, internal light, smooth surface',
        interiorLock: 'Glowing translucent glass sphere, internal light, smooth surface',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'orbital_data_nebula',
        name: 'Orbital Data Nebula',
        locationType: 'exterior',
        visualLock: 'Space void, ribbons.',
        exteriorLock: 'Space void, ribbons',
      },
      {
        id: 'crystal_city_square',
        name: 'Crystal City Square',
        locationType: 'exterior',
        visualLock: 'Glass spires, tiered marble.',
        exteriorLock: 'Glass spires, tiered marble',
      },
      {
        id: 'stasis_gallery',
        name: 'Stasis Gallery',
        locationType: 'interior',
        visualLock: 'Vertical glass pods, smooth concrete floor.',
        interiorLock: 'Vertical glass pods, smooth concrete floor',
      },
    ],
    whereabouts: [
      { sceneIndex: 1, castId: 'ethereal_citizen', castName: 'Ethereal Citizen', locationId: 'crystal_city_square', place: 'Crystal City Square', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 2, castId: 'degraded_user', castName: 'Degraded User', locationId: 'crystal_city_square', place: 'Crystal City Square', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 2, castId: 'ethereal_citizen', castName: 'Ethereal Citizen', locationId: 'crystal_city_square', place: 'Crystal City Square', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 5, castId: 'ancient_archivist', castName: 'Ancient Archivist', locationId: 'stasis_gallery', place: 'Stasis Gallery', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 6, castId: 'ethereal_citizen', castName: 'Ethereal Citizen', locationId: 'crystal_city_square', place: 'Crystal City Square', insideOutside: 'outside', suited: 'unsuited' },
    ],
    colorScript: [
      { sceneIndex: 1, palette: 'Iridescent blue, soft white', lightHue: 'diffused iridescent ambient radiance', forbiddenHues: ['Grey'] },
      { sceneIndex: 2, palette: 'Violet, obsidian', lightHue: 'overhead soft radiance', forbiddenHues: ['Grey', 'Crimson'] },
      { sceneIndex: 5, palette: 'Cold blue, pale silver', lightHue: 'dim cold blue ambient', forbiddenHues: ['Orange'] },
      { sceneIndex: 6, palette: 'Neutral white, pearlescent glass', lightHue: 'neutral white', forbiddenHues: ['Neon'] },
    ],
    motifs: ['glowing memory orb', 'glass spires', 'data streams'],
    events: ['Memories uploaded', 'Degraded restoration', 'Legacy vanishes', 'Stagnant civilization'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Ethereal, glowing, stylized 3D digital rendering',
    styleTag: 'Ethereal, glowing, stylized 3D digital rendering',
    colorPalette: 'Iridescent blue, violet, pearlescent white, obsidian',
    lighting: 'Diffused ambient radiance',
    era: 'Far-future digital civilization',
    styleFamily: 'stylized_3d',
    archetype: 'what_if_speculative',
    assumptions: [],
  };

  const rebuiltCitizenLock = rebuildCastLockWithTraits(
    'translucent silk robes, Iridescent humanoid, glowing wing projections, iridescent skin, wing-like projections',
    memoriesBible.cast[0].visualLock,
    14
  );
  const citizenLockClauses = rebuiltCitizenLock.split(/\s*,\s*/);
  const wingClauseMatches = citizenLockClauses.filter((c) => /\bwings?\b|wing-like/i.test(c));
  const spaceVoidPreserved = !hasMalformedLockFragment('Space void, ribbons') &&
    dropMalformedLockFragments('Space void, ribbons') === 'Space void, ribbons';

  const headerFixedS2B1 = enforceCanonicalFieldOrder(
    'At Crystal City Square under overhead soft radiance light, Degraded User midground left, Ethereal Citizen, facing towards pod, The Degraded User, their form flickering with unstable skin texture and draped in tattered grey robes, extends a trembling hand toward the tall Stasis Pod. They cradle a pulsing, violet-glowing Memory Orb that casts sharp iridescent reflections onto the polished obsidian floor. In the background left, an Ethereal Citizen stands motionless near marble seating, watching the digital restoration attempt.',
    memoriesBible.locations[1],
    'exterior',
    'overhead soft radiance',
    memoriesBible,
    'Death would effectively become a temporary inconvenience, solvable with enough storage space and a fresh host.'
  );
  const sanitizedS2B1 = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'crystal_city_square',
      lighting: 'overhead soft radiance',
      castIds: ['degraded_user', 'ethereal_citizen'],
      visibleIds: ['memory_orb'],
      imagePrompt:
        'At Crystal City Square under overhead soft radiance light, Degraded User midground left, Ethereal Citizen, facing towards pod, The Degraded User, their form flickering with unstable skin texture and draped in tattered grey robes, extends a trembling hand toward the tall Stasis Pod. They cradle a pulsing, violet-glowing Memory Orb that casts sharp iridescent reflections onto the polished obsidian floor., an Ethereal Citizen stands motionless near marble seating, watching the digital restoration attempt, Memory Orb violet light illuminating the Degraded User\'s flickering, unstable skin texture.',
    },
    { beatIndex: 1, textSpan: 'Death would effectively become', estimatedSeconds: 1.7 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2, yearStampEnabled: false }
  );

  const sanitizedS1B3 = validateAndSanitizeBeat(
    {
      beatIndex: 3,
      shotType: 'Close-Up',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'orbital_data_nebula',
      lighting: 'diffused iridescent ambient radiance',
      castIds: ['ethereal_citizen'],
      visibleIds: ['memory_orb'],
      imagePrompt:
        'At Orbital Data Nebula under diffused iridescent ambient radiance light, midground center, gazing upward, The ethereal citizen holds the glowing memory orb aloft; violet and soft white data streams spiral toward the shimmering orbital data nebula. Electric blue skin patterns pulse on their iridescent arms, matching the intensity of the light flowing from the orb into the sky.',
    },
    { beatIndex: 3, textSpan: 'to a digital cloud', estimatedSeconds: 1.7 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );
  const sanitizedS1B4 = validateAndSanitizeBeat(
    {
      beatIndex: 4,
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'crystal_city_square',
      lighting: 'diffused iridescent ambient radiance',
      castIds: ['ethereal_citizen'],
      imagePrompt:
        'At Crystal City Square under diffused iridescent ambient radiance light, midground right, facing forward, A radiant human form coalesces from swirling light, skin shimmering with electric blue patterns, translucent silk robes forming around a glowing iridescent humanoid. The citizen radiates soft light as their form crystallizes into a defined human shape, translucent silk robes rippling.',
    },
    { beatIndex: 4, textSpan: 'and downloaded into new bodies?', estimatedSeconds: 2.1 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );
  const sanitizedS5B1 = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'stasis_gallery',
      lighting: 'dim cold blue ambient',
      castIds: ['ancient_archivist'],
      visibleIds: ['memory_orb'],
      imagePrompt:
        'Inside Stasis Gallery under dim cold blue ambient light, background left, facing forward, The Ancient Archivist opens both hands, releasing a final glimmer of violet data dust into the stagnant air as the Memory Orb vanishes completely into empty space beside rows of dormant vertical glass pods along the concrete floor illuminated from overhead.',
    },
    { beatIndex: 1, textSpan: 'The concept of a legacy', estimatedSeconds: 2.1 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5, yearStampEnabled: false }
  );
  const rawS6B1 = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'crystal_city_square',
      lighting: 'neutral white',
      castIds: ['ethereal_citizen'],
      imagePrompt:
        'At Crystal City Square under neutral white light, foreground left, facing forward, Ethereal Citizen stands motionless between inactive glass spires beside tiered marble seating with arms hanging loose at their sides and vacant gaze directed across the quiet plaza.',
    },
    { beatIndex: 1, textSpan: 'We would eventually lose', estimatedSeconds: 2.1 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 6, yearStampEnabled: false }
  );
  const rawS6B2 = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      view: 'exterior',
      locationId: 'crystal_city_square',
      lighting: 'neutral white',
      castIds: ['ethereal_citizen'],
      imagePrompt:
        'At Crystal City Square under neutral white light, midground right, facing forward, Ethereal Citizen rests one open palm against a cool marble rail, gazing blankly past motionless pale data streams suspended in still air across the empty square.',
    },
    { beatIndex: 2, textSpan: 'the sense of urgency', estimatedSeconds: 2.1 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 6, yearStampEnabled: false }
  );
  const rawS6B3 = validateAndSanitizeBeat(
    {
      beatIndex: 3,
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'crystal_city_square',
      lighting: 'dim pearlescent white light',
      castIds: ['ethereal_citizen'],
      imagePrompt:
        'At Crystal City Square under dim pearlescent white light, foreground right, facing the distant horizon, Ethereal Citizen sits motionless on tiered marble seating, hands resting flat on knees, gaze vacant and fixed toward the horizon, body posture completely still and slumped, faint violet data streams drift slowly past the inactive glass spires. reflecting the absence of movement in the crystal city.',
    },
    { beatIndex: 3, textSpan: 'that defines human passion,', estimatedSeconds: 1.7 },
    memoriesBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 6, yearStampEnabled: false }
  );

  const normalizedMemoriesScenes = enforcePerScenePrimaryLighting(
    [
      {
        index: 1,
        narratorLine: 'What if memories could be backed up to a digital cloud and downloaded into new bodies?',
        estimatedSeconds: 6.8,
        beats: [sanitizedS1B3, sanitizedS1B4],
      },
      {
        index: 2,
        narratorLine: 'Death would effectively become a temporary inconvenience, solvable with enough storage space and a fresh host.',
        estimatedSeconds: 6.8,
        beats: [sanitizedS2B1],
      },
      {
        index: 5,
        narratorLine: 'The concept of a legacy or a lifetime achievement would vanish, replaced by a series of long, disjointed epochs.',
        estimatedSeconds: 8.1,
        beats: [sanitizedS5B1],
      },
      {
        index: 6,
        narratorLine: 'We would eventually lose the sense of urgency that defines human passion, potentially leading to a stagnant, bored civilization.',
        estimatedSeconds: 8.1,
        beats: [rawS6B1, rawS6B2, rawS6B3],
      },
    ],
    memoriesBible
  );
  const memoriesValidationIssues = validateContinuityAndLedger(normalizedMemoriesScenes, memoriesBible, 'image');
  const s6b3Normalized = normalizedMemoriesScenes[3].beats[2];

  const directArchetypeOrder = ensureArchetypeClauseFirst('translucent silk robes, Iridescent humanoid, iridescent skin');
  const directHueNeutralized = neutralizeForbiddenSceneHues('tattered grey robes', memoriesBible.colorScript?.[1]);
  const directPeriodFixed = repairBrokenPeriodPunctuation('obsidian floor., an Ethereal Citizen passes spires. reflecting stillness.');

  assert(
    /^Iridescent humanoid\b/i.test(rebuiltCitizenLock) &&
      /^Iridescent humanoid\b/i.test(directArchetypeOrder) &&
      wingClauseMatches.length === 1 &&
      spaceVoidPreserved &&
      /^At Crystal City Square under overhead soft radiance light,\s*midground left,\s*facing towards pod,\s*The Degraded User\b/i.test(
        headerFixedS2B1
      ) &&
      !/\.,/.test(sanitizedS2B1.imagePrompt) &&
      !/\bgrey\b/i.test(sanitizedS2B1.imagePrompt) &&
      !/\bgrey\b/i.test(directHueNeutralized) &&
      !/\.\s+reflecting\b/.test(s6b3Normalized.imagePrompt) &&
      directPeriodFixed.includes('floor. An Ethereal Citizen') &&
      directPeriodFixed.includes('spires, reflecting') &&
      s6b3Normalized.lighting === 'neutral white' &&
      s6b3Normalized.imagePrompt.includes('under neutral white light') &&
      !memoriesValidationIssues.some((i) =>
        ['broken_lock_or_sentence', 'color_script_conflict', 'missing_prop_setup', 'repeated_sentence', 'scene_lighting_flip', 'body_too_short'].includes(i.code)
      ),
    adapterSuite,
    'Fixes wing lock dedup/archetype order, Space void ribbons, mid-header splice & ., collisions, forbidden hue leak, vanishing prop setup, . reflecting overlap & mid-scene lighting drift',
    memoriesValidationIssues.length > 0 ? `issues=${memoriesValidationIssues.map((i) => `${i.sceneIndex}.${i.beatIndex}:${i.code}`).join('|')}` : 'clean'
  );

  // Regression tests for Wood Wide Web science/ecology audit fixes:
  // 1) "Massive underground networks..." never treats sentence-initial "Massive" as keyActors
  // 2) "hidden beneath our feet" never puts "Fungal Network" into hidden state-ledger lock
  // 3) Coordinate adjectives in locks ("Translucent, glowing, vein-like fungal threads", "Dense, compacted soil walls", "Hollow, jagged eye sockets") flatten cleanly without broken comma fragments
  // 4) Non-music-box "clicking" on insect mandibles does NOT inject "brass teeth pausing against the steel comb"
  // 5) Bioluminescent/glowing/pulsing cues satisfy light direction checks; sap/bark detail crops satisfy pose checks + fix ". Reacting" period
  // 6) "hollow eye sockets" & "gnarled wood-like hand" satisfy "hollow jagged eye sockets" / "knotted wood limbs" signature checks
  // 7) Multi-scene environmental network focusId ("myceliumNetwork") is not capped at 2 high-angle shots across the whole story
  const woodScene2Meta = extractSceneKeyActionAndActors(
    'Massive underground networks of fungi, known as mycorrhizae, connect individual trees to form a collaborative social structure.'
  );
  const fungalPropClean = sanitizePoseNeutralLock(
    'Translucent, glowing, vein-like fungal threads, geometry, bioluminescent blue core',
    14
  );
  const fungalLocClean = stripLightingFromLocationLock(
    'Dense, compacted soil walls, twisted root systems, vast dark voids',
    14
  );
  const choppedForestClean = stripTrailingCutoffFragment('An uneven forest floor choked with gnarled.');
  const beetleMandibleClean = sanitizeSoundWordsForImagePrompt(
    'The beetles move in rhythmic patterns, their sharp mandibles clicking against the bark surface.'
  );
  const woodBible: StoryBible = {
    cast: [
      {
        id: 'elder_tree',
        name: 'Elder Tree Entity',
        role: 'Ancient woodland organism',
        visualLock: 'Gnarled wood-like body, gaunt bark-textured face, hollow jagged eye sockets, knotted wood limbs, amber tree sap.',
        shortLock: 'Gnarled wood-like body, gaunt bark-textured face, hollow jagged eye sockets, knotted wood limbs',
        signature: ['hollow jagged eye sockets', 'knotted wood limbs'],
        firstSceneIndex: 1,
      },
      {
        id: 'sapling',
        name: 'Sapling Entity',
        role: 'Young forest tree',
        visualLock: 'Smooth pale bark face, thin vine-like limbs, fibrous inner-wood, posture.',
        shortLock: 'Smooth pale bark face, thin vine-like limbs, fibrous inner-wood, posture',
        signature: ['smooth pale bark face', 'vine-like limbs'],
        firstSceneIndex: 2,
      },
    ],
    props: [
      {
        id: 'myceliumNetwork',
        name: 'Fungal Network',
        shortLock: 'Translucent, glowing, vein-like fungal threads, geometry, bioluminescent blue core',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'subterranean_fungal_network',
        name: 'Subterranean Fungal Network',
        locationType: 'exterior',
        visualLock: 'Dense, compacted soil walls, twisted root systems, vast dark voids.',
      },
      {
        id: 'forest_floor',
        name: 'Forest Floor',
        locationType: 'exterior',
        visualLock: 'Leaf litter, ancient tree trunks, gnarled roots, mossy rocks.',
      },
    ],
    whereabouts: [
      { sceneIndex: 1, castId: 'elder_tree', castName: 'Elder Tree Entity', locationId: 'subterranean_fungal_network', place: 'Subterranean Fungal Network', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 2, castId: 'elder_tree', castName: 'Elder Tree Entity', locationId: 'subterranean_fungal_network', place: 'Subterranean Fungal Network', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 2, castId: 'sapling', castName: 'Sapling Entity', locationId: 'subterranean_fungal_network', place: 'Subterranean Fungal Network', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 4, castId: 'elder_tree', castName: 'Elder Tree Entity', locationId: 'forest_floor', place: 'Forest Floor', insideOutside: 'outside', suited: 'unsuited' },
    ],
    motifs: ['bioluminescent fungal threads', 'amber sap'],
    events: ['Underground fungal network', 'Chemical warnings'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Photorealistic environmental texture with surreal, wood-like creature anatomy',
    styleTag: 'Photorealistic environmental texture with surreal, wood-like creature anatomy',
    colorPalette: 'Bioluminescent electric blue, deep soil umber, amber resin',
    lighting: 'Dim bioluminescent blue',
    era: 'Timeless biological forest ecosystem',
    styleFamily: 'photoreal',
    archetype: 'science_anatomy_explainer',
    assumptions: [],
  };

  const woodS1B2 = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      view: 'exterior',
      focusId: 'myceliumNetwork',
      locationId: 'subterranean_fungal_network',
      lighting: 'dim bioluminescent blue',
      castIds: ['elder_tree'],
      visibleIds: ['myceliumNetwork'],
      imagePrompt:
        'At Subterranean Fungal Network under dim bioluminescent blue light, foreground center, facing the fungal network, Elder Tree Entity kneels in the cavern, extending a skeletal gnarled wood-like hand toward the central bioluminescent fungal threads while weeping viscous amber sap from hollow eye sockets onto glowing blue filaments.',
    },
    { beatIndex: 2, textSpan: 'is not just science fiction', estimatedSeconds: 2.1 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );
  const woodS1B4 = validateAndSanitizeBeat(
    {
      beatIndex: 4,
      shotType: 'Wide Shot',
      cameraAngle: 'high-angle',
      view: 'exterior',
      focusId: 'myceliumNetwork',
      locationId: 'subterranean_fungal_network',
      lighting: 'dim bioluminescent blue',
      visibleIds: ['myceliumNetwork'],
      imagePrompt:
        'At Subterranean Fungal Network under dim bioluminescent blue light, background left, facing downward toward deep soil, Compacted earth crevices widen along ancient roots as bright electric blue fungal filaments pulse steadily across damp soil walls beneath the forest.',
    },
    { beatIndex: 4, textSpan: 'hidden beneath our feet.', estimatedSeconds: 1.7 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );
  const woodS2B2 = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Close-Up',
      cameraAngle: 'dutch-angle',
      view: 'exterior',
      focusId: 'myceliumNetwork',
      locationId: 'subterranean_fungal_network',
      lighting: 'bioluminescent blue',
      visibleIds: ['myceliumNetwork'],
      imagePrompt:
        'At Subterranean Fungal Network under bioluminescent blue light, foreground right, glowing filaments wrapping tightly around dark bark fibers, Translucent fungal strands coil closely around a knotted ancient tree root, pulsing rhythmically with vivid electric blue illumination against dark compacted soil walls.',
    },
    { beatIndex: 2, textSpan: 'known as mycorrhizae,', estimatedSeconds: 1.5 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2, yearStampEnabled: false }
  );
  const woodS3B4 = validateAndSanitizeBeat(
    {
      beatIndex: 4,
      shotType: 'Medium Shot',
      cameraAngle: 'high-angle',
      view: 'exterior',
      focusId: 'myceliumNetwork',
      locationId: 'subterranean_fungal_network',
      lighting: 'bioluminescent blue',
      visibleIds: ['myceliumNetwork'],
      imagePrompt:
        'At Subterranean Fungal Network under bioluminescent blue light, midground right, gaze downward, Gnarled wooden root tips embedded in dark damp soil release rapid vibrating pulses of electric blue light into the vast network of glowing fungal threads.',
    },
    { beatIndex: 4, textSpan: 'it transmits chemical signals', estimatedSeconds: 1.7 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3, yearStampEnabled: false }
  );
  const woodS4B2 = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'detail',
      locationId: 'forest_floor',
      lighting: 'bioluminescent blue',
      castIds: ['elder_tree'],
      imagePrompt:
        'At Forest Floor under bioluminescent blue light, midground left, facing forward, Viscous amber sap oozes from jagged bark fissures on the Elder Tree Entity\'s cracked torso while defensive resin hardens across fibrous wood-like skin textures. Reacting to the electric blue fungal signal.',
    },
    { beatIndex: 2, textSpan: 'and begin producing defensive toxins', estimatedSeconds: 2.1 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 4, yearStampEnabled: false }
  );
  const woodS6B1 = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Wide Shot',
      cameraAngle: 'high-angle',
      view: 'exterior',
      focusId: 'myceliumNetwork',
      locationId: 'subterranean_fungal_network',
      lighting: 'bioluminescent blue',
      visibleIds: ['myceliumNetwork'],
      imagePrompt:
        'At Subterranean Fungal Network under bioluminescent blue light, background right, facing inward, Ancient root systems weave tightly along damp subterranean soil walls as bright electric blue fungal filaments connect surrounding gnarled woody trunks into a unified pulsing lattice beneath the dark earth canopy.',
    },
    { beatIndex: 1, textSpan: 'Evolution here favors the collective.', estimatedSeconds: 2.1 },
    woodBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 6, yearStampEnabled: false }
  );

  const woodIssues = validateContinuityAndLedger(
    [
      { index: 1, narratorLine: 'The wood wide web is not just science fiction but a complex reality hidden beneath our feet.', estimatedSeconds: 7.2, beats: [woodS1B2, woodS1B4] },
      { index: 2, narratorLine: 'Massive underground networks of fungi, known as mycorrhizae, connect individual trees.', estimatedSeconds: 7.3, beats: [woodS2B2] },
      { index: 3, narratorLine: 'When one tree faces danger, it transmits chemical signals across this fungal superhighway.', estimatedSeconds: 8.1, beats: [woodS3B4] },
      { index: 4, narratorLine: 'Healthy neighbors receive these warnings and begin producing defensive toxins.', estimatedSeconds: 6.3, beats: [woodS4B2] },
      { index: 6, narratorLine: 'Evolution here favors the collective.', estimatedSeconds: 2.1, beats: [woodS6B1] },
    ],
    woodBible,
    'image'
  );

  assert(
    !woodScene2Meta.keyActors.includes('Massive') &&
      !hasMalformedLockFragment(fungalPropClean) &&
      !hasMalformedLockFragment(fungalLocClean) &&
      !/\bgeometry\b/i.test(fungalPropClean) &&
      !/\bgnarled\b/i.test(choppedForestClean) &&
      !beetleMandibleClean.includes('brass teeth') &&
      !/\.\s+Reacting\b/i.test(woodS4B2.imagePrompt) &&
      woodIssues.length === 0,
    adapterSuite,
    'Fixes Wood Wide Web keyActors false positive, hidden-beneath state lock, coordinate-adj locks, mandible click leak, bioluminescence light, sap pose & network composition',
    woodIssues.length > 0 ? `issues=${woodIssues.map((i) => `${i.sceneIndex}.${i.beatIndex}:${i.code}`).join('|')}` : 'clean'
  );

  // Honey Grocery-to-Ancient-Tomb Regression Checks:
  // 1) 42-word single-sentence explainer splits into multiple chronological/thematic scenes without dropping words
  // 2) Beat 2 stays anchored in Grocery Store Aisle instead of jumping to unused Cave/Ancient Tomb
  // 3) Per-scene primary lighting does not overwrite Ancient Tomb lighting with store lighting across distinct locationIds
  // 4) Lock grammar fixes ("wears", "with yellow cubic liquid", "The figure, blocky,", duplicate shirt) & body typo/placeholder cleanup
  // 5) "three thousand years" compound quantity cue + antiquity proxy accepted in Ancient Tomb without false Beat 1 error
  const honeyStory =
    'The honey you buy at the grocery store never spoils because its low moisture content and acidic pH level create an environment where bacteria simply cannot survive, allowing archaeologists to discover edible honey in ancient Egyptian tombs that is over three thousand years old.';

  const honeyPlan = planNarrationClips({
    story: honeyStory,
    characterStyle: 'Retro low-poly 32-bit',
    generationMode: 'image',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
  });
  const honeyJoined = honeyPlan.plannedScenes.map((s) => s.narratorLine).join(' ');
  const honeyQty = extractQuantityCuesAndAgents(honeyStory);

  const honeyBible: any = {
    characterSheet: 'Modern Shopper: Blocky polygon model wearing blue jeans and simple grey shirt.',
    locationSheet: 'Grocery Store Aisle: Bright shelving stacked with glass honey jars.',
    cast: [
      {
        id: 'modern_shopper',
        name: 'Modern Shopper',
        role: 'Customer',
        visualLock: 'Blocky polygon model wearing blue jeans and simple grey shirt, blocky vertex geometry, low-poly shirt',
        handsLock: 'Blocky polygon hands',
      },
      {
        id: 'ancient_archaeologist',
        name: 'Ancient Archaeologist',
        role: 'Explorer',
        visualLock: 'The figure, blocky, low-polygon hands with dusty texture',
        handsLock: 'Blocky low-polygon hands',
      },
    ],
    props: [
      {
        id: 'honey_jar',
        name: 'Honey Jar',
        visualLock: 'Simple transparent cylindrical container holding yellow cubic liquid',
      },
      {
        id: 'ancient_clay_pot',
        name: 'Ancient Clay Pot',
        visualLock: 'Chunky earthenware vessel with rough clay texture and sealed rim',
      },
    ],
    locations: [
      {
        id: 'grocery_store_aisle',
        name: 'Grocery Store Aisle',
        locationType: 'interior',
        visualLock: 'Brightly lit supermarket shelves stocked with amber glass jars and price tags',
      },
      {
        id: 'microscopic_honey_interior',
        name: 'Microscopic Honey Interior',
        locationType: 'exterior',
        visualLock: 'Dense golden cubic lattice bathed in warm glowing fluid walls',
      },
      {
        id: 'ancient_tomb',
        name: 'Ancient Tomb',
        locationType: 'interior',
        visualLock: 'Sandstone burial chamber, hieroglyph carvings, dusty stone floor',
      },
    ],
    whereabouts: [],
    motifs: ['golden honey jar', 'sealed earthenware clay pot'],
    events: ['Grocery store purchase', 'Microscopic moisture barrier', 'Ancient tomb discovery'],
    withheld: [],
    forbidden: [],
    worldStyle: 'low-poly pixelated 3D graphics',
    styleTag: 'low-poly pixelated 3D graphics',
    colorPalette: 'Golden amber, neutral store fluorescent white, warm sandstone tan',
    lighting: 'Uniform overhead store lighting',
    era: 'Modern grocery store transitioning to ancient Egyptian tomb',
    styleFamily: 'stylized_3d',
    archetype: 'science_anatomy_explainer',
    assumptions: [],
  };

  const honeyAdaptation = analyzeStoryAdaptation(honeyPlan.plannedScenes, { storyMode: 'auto' });
  const honeyLedgerBible = compileStoryBeatLedger(
    honeyBible,
    honeyPlan.plannedScenes,
    honeyAdaptation.allowsBeatLocationCutaways
  );
  const honeyS1B1Loc = honeyLedgerBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 1)?.locationId;
  const honeyS1B2Loc = honeyLedgerBible.beatLedger?.find((e) => e.sceneIndex === 1 && e.beatIndex === 2)?.locationId;

  const shopperCleanLock = deduplicateLockClauses(
    fixBrokenArticleLockGrammar(
      sanitizePoseNeutralLock(
        'Blocky polygon model wearing blue jeans and simple grey shirt, blocky vertex geometry, low-poly shirt'
      )
    )
  );
  const jarCleanLock = fixBrokenArticleLockGrammar(
    sanitizePoseNeutralLock('Simple transparent cylindrical container holding yellow cubic liquid')
  );
  const archCleanLock = fixBrokenArticleLockGrammar(
    sanitizePoseNeutralLock('The figure, blocky, low-polygon hands with dusty texture')
  );

  const honeyTombSplitScene = enforcePerScenePrimaryLighting(
    [
      {
        index: 1,
        narratorLine: honeyStory,
        estimatedSeconds: 18.8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The honey you buy',
            estimatedSeconds: 1.7,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'grocery_store_aisle',
            lighting: 'uniform overhead store lighting',
            focusId: 'honey_jar',
            castIds: ['modern_shopper'],
            visibleIds: ['honey_jar'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Grocery Store Aisle under uniform overhead store lighting, foreground right, facing center shelf, Modern Shopper reaches toward a Honey Jar. Gaze fixed on object.',
          },
          {
            beatIndex: 2,
            textSpan: 'in ancient Egyptian tombs',
            estimatedSeconds: 2.2,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'ancient_tomb',
            lighting: 'dim warm torchlight',
            focusId: 'ancient_clay_pot',
            castIds: ['ancient_archaeologist'],
            visibleIds: ['ancient_clay_pot'],
            imagePrompt:
              'Close-Up, high-angle, Inside Ancient Tomb under dim warm torchlight, foreground center, facing downward, Ancient Archaeologist kneels beside a chunk earthenware Ancient Clay Pot sealed in dusty stone.',
          },
        ],
      } as any,
    ],
    honeyBible
  );

  const honeyB1Sanitized = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      focusId: 'honey_jar',
      locationId: 'grocery_store_aisle',
      lighting: 'uniform overhead store lighting',
      castIds: ['modern_shopper'],
      visibleIds: ['honey_jar'],
      imagePrompt:
        'Inside Grocery Store Aisle under uniform overhead store lighting, foreground right, facing center shelf, Modern Shopper reaches into midground toward the central Honey Jar on shelf. Gaze fixed on object.',
    },
    { beatIndex: 1, textSpan: 'The honey you buy at the grocery store', estimatedSeconds: 3.1 },
    honeyBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );

  const honeyB2Sanitized = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Close-Up',
      cameraAngle: 'high-angle',
      view: 'interior',
      focusId: 'ancient_clay_pot',
      locationId: 'ancient_tomb',
      lighting: 'dim warm torchlight',
      castIds: ['ancient_archaeologist'],
      visibleIds: ['ancient_clay_pot'],
      imagePrompt:
        'Inside Ancient Tomb under dim warm torchlight, foreground center, facing downward, Ancient Archaeologist kneels beside the sand-dusted stone floor, sweeping away dust from a chunk earthenware Ancient Clay Pot with a sealed rim.',
    },
    { beatIndex: 2, textSpan: 'allowing archaeologists to discover edible honey in ancient Egyptian tombs', estimatedSeconds: 4.5 },
    honeyBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3, yearStampEnabled: false }
  );

  const honeyAntiquityIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: honeyStory,
        estimatedSeconds: 18.8,
        beats: [honeyB1Sanitized, honeyB2Sanitized],
      },
    ],
    honeyBible,
    'image'
  ).filter((i) => i.code === 'missing_quantity_proxy' || i.code === 'broken_lock_or_sentence' || i.code === 'scene_lighting_flip');

  assert(
    honeyPlan.plannedScenes.length >= 3 &&
      honeyJoined === honeyStory &&
      honeyQty.quantityCues.some((q) => /three thousand years/i.test(q)) &&
      honeyS1B1Loc === 'grocery_store_aisle' &&
      honeyS1B2Loc === 'grocery_store_aisle' &&
      /dim warm torchlight/i.test(honeyTombSplitScene[0].beats[1].imagePrompt) &&
      /\bwears blue jeans\b/i.test(shopperCleanLock) &&
      !/\blow-poly shirt\b/i.test(shopperCleanLock) &&
      /\bwith yellow cubic liquid\b/i.test(jarCleanLock) &&
      !/^the figure\b/i.test(archCleanLock) &&
      !hasMalformedLockFragment(archCleanLock) &&
      !/\bGaze fixed on object\b/i.test(honeyB1Sanitized.imagePrompt) &&
      !/\bchunk earthenware\b/i.test(honeyB2Sanitized.imagePrompt) &&
      /\bchunky earthenware\b/i.test(honeyB2Sanitized.imagePrompt) &&
      honeyAntiquityIssues.length === 0,
    adapterSuite,
    'Honey regression: splits multi-clause single sentence into scenes, keeps Beat 2 at store, isolates tomb lighting, cleans locks/typos, and validates three thousand years antiquity proxy',
    `scenes=${honeyPlan.plannedScenes.length}, qty=[${honeyQty.quantityCues.join('|')}], locs=${honeyS1B1Loc}->${honeyS1B2Loc}, issues=${honeyAntiquityIssues.map((i) => `${i.sceneIndex}.${i.beatIndex}:${i.code}`).join('|')}`
  );

  // Venus Retrograde Rotation Regression Checks:
  // 1) 43-word single-sentence story splits cleanly at ", meaning" & "after a day" into 3 chronological scenes
  // 2) Style tag strips orphaned "with geometry" after stripping "blocky"
  // 3) Beat 1 drops restated trailing clause ("sun marker rising over the horizon") -> zero restated_final_clause
  // 4) Beat 8 ("Close-Up, over-the-shoulder" looking at distant horizon) auto-widens to Medium Shot
  // 5) Beats 11-13 fix "The blocky The Observer" -> "The Observer", strip "mechanical increments" on cast,
  //    eliminate "rests standing nearby" on wrist interface, allow blurred-background horizon in Extreme Close-Up,
  //    and resolve distinct actions/poses without false "stand" streaks or inanimate "sun_marker" stand poses
  const venusStory =
    'Venus is the only planet in our solar system that rotates clockwise on its axis, meaning that if you could stand on its scorching surface, you would watch the sun rise in the west and set in the east after a day that lasts longer than its year.';
  const venusPlan = planNarrationClips({
    story: venusStory,
    characterStyle: 'Low polygon pixelated graphics with blocky geometry',
    generationMode: 'image',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
  });
  const venusJoined = venusPlan.plannedScenes.map((s) => s.narratorLine).join(' ');

  const venusBible: any = {
    characterSheet: 'The Observer: Blocky geometric figure, solid suit, featureless flat face.',
    locationSheet: 'Venus Surface: Jagged ochre craters, flat horizon, haze layer.',
    cast: [
      {
        id: 'the_observer',
        name: 'The Observer',
        role: 'Explorer',
        visualLock: 'Blocky geometric figure, mechanical increments, solid suit, featureless flat face',
        handsLock: 'Blocky polygon hands',
      },
    ],
    props: [
      {
        id: 'venus',
        name: 'Venus',
        visualLock: 'Low-polygon sphere with patchy ochre-colored terrain textures and thick atmosphere',
      },
      {
        id: 'sun_marker',
        name: 'Sun Marker',
        visualLock: 'Glowing simple yellow pixelated circle, bright and low-detail',
      },
      {
        id: 'wrist_interface',
        name: 'Wrist Interface',
        visualLock: 'Blocky mechanical wrist timer projecting bright yellow pixelated digits',
      },
    ],
    locations: [
      {
        id: 'venus_orbit',
        name: 'Solar System Orbit',
        locationType: 'exterior',
        visualLock: 'Deep dark space void with planetary horizon arc',
      },
      {
        id: 'venus_surface',
        name: 'Venus Surface',
        locationType: 'exterior',
        visualLock: 'Jagged ochre craters, flat horizon, haze layer',
      },
    ],
    whereabouts: [],
    motifs: ['sun marker', 'wrist timer digits'],
    events: ['Clockwise rotation', 'Western sunrise and eastern sunset', 'Day longer than year'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Low polygon pixelated graphics with blocky geometry',
    styleTag: 'Low polygon pixelated graphics with blocky geometry',
    colorPalette: 'Amber atmospheric glow, ochre terrain, bright yellow sun marker',
    lighting: 'Amber atmospheric glow',
    era: 'Timeless planetary astronomy explainer',
    styleFamily: 'stylized_3d',
    archetype: 'science_anatomy_explainer',
    assumptions: [],
  };

  const venusB1 = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Wide Establishing',
      cameraAngle: 'eye-level',
      view: 'exterior',
      focusId: 'venus',
      locationId: 'venus_orbit',
      lighting: 'amber atmospheric glow',
      visibleIds: ['venus', 'sun_marker'],
      imagePrompt:
        'At Venus Surface under amber atmospheric glow, midground center, horizon, A low-polygon sphere rotates clockwise on its vertical axis while a yellow pixelated sun marker hovers above the jagged, blocky cratered horizon, sun marker rising over the horizon.',
    },
    { beatIndex: 1, textSpan: 'Venus is the only planet', estimatedSeconds: 2.1 },
    venusBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1, yearStampEnabled: false }
  );

  const venusB8 = validateAndSanitizeBeat(
    {
      beatIndex: 8,
      shotType: 'Close-Up',
      cameraAngle: 'over-the-shoulder',
      view: 'exterior',
      focusId: 'the_observer',
      locationId: 'venus_surface',
      lighting: 'amber atmospheric glow',
      castIds: ['the_observer'],
      visibleIds: ['sun_marker'],
      imagePrompt:
        'At Venus Surface under amber atmospheric glow, foreground right, facing western horizon, The Observer shifts from a kneeling position to standing, tilting their blocky featureless head upward toward the distant western horizon as the yellow sun marker rises.',
    },
    { beatIndex: 8, textSpan: 'you would watch', estimatedSeconds: 1.3 },
    venusBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2, yearStampEnabled: false }
  );

  const venusB11 = validateAndSanitizeBeat(
    {
      beatIndex: 11,
      shotType: 'Wide Shot',
      cameraAngle: 'low-angle',
      view: 'exterior',
      focusId: 'sun_marker',
      locationId: 'venus_surface',
      lighting: 'amber atmospheric glow',
      castIds: ['the_observer'],
      visibleIds: ['sun_marker'],
      imagePrompt:
        'At Venus Surface under amber atmospheric glow, midground right, facing east, The blocky The Observer stands rigid upon the jagged ochre surface as the bright yellow Sun Marker sinks slowly behind the horizon.',
    },
    { beatIndex: 11, textSpan: 'and set in the east', estimatedSeconds: 2.1 },
    venusBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2, yearStampEnabled: false }
  );

  const venusB12 = validateAndSanitizeBeat(
    {
      beatIndex: 12,
      shotType: 'Medium Shot',
      cameraAngle: 'over-the-shoulder',
      view: 'exterior',
      focusId: 'the_observer',
      locationId: 'venus_surface',
      lighting: 'amber atmospheric glow',
      castIds: ['the_observer'],
      visibleIds: ['wrist_interface'],
      imagePrompt:
        'At Venus Surface under amber atmospheric glow, foreground right, facing left toward center wrist, The blocky The Observer stands on jagged ochre ground, head tilted to gaze at an outstretched left arm while a Wrist Interface projects yellow digits.',
    },
    { beatIndex: 12, textSpan: 'after a day that lasts', estimatedSeconds: 2.1 },
    venusBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3, yearStampEnabled: false }
  );

  const venusB13 = validateAndSanitizeBeat(
    {
      beatIndex: 13,
      shotType: 'Extreme Close-Up',
      cameraAngle: 'high-angle',
      view: 'detail',
      focusId: 'wrist_interface',
      locationId: 'venus_surface',
      lighting: 'amber atmospheric glow',
      visibleIds: ['wrist_interface', 'venus'],
      imagePrompt:
        'At Venus Surface under amber atmospheric glow, foreground center, digits facing viewer, A blocky mechanical wrist interface rests in the foreground center, displaying large bright yellow pixelated numbers. In the blurred background, the jagged ochre-colored Venus surface meets a dark horizon.',
    },
    { beatIndex: 13, textSpan: 'longer than its year.', estimatedSeconds: 1.7 },
    venusBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3, yearStampEnabled: false }
  );

  const venusAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: venusPlan.plannedScenes[0]?.narratorLine || venusStory,
        estimatedSeconds: 7,
        beats: [venusB1, venusB8, venusB11, venusB12, venusB13],
      },
    ],
    venusBible,
    'image'
  ).filter((i) =>
    ['restated_final_clause', 'duplicate_action_run', 'consecutive_duplicate_state'].includes(i.code)
  );

  assert(
    venusPlan.plannedScenes.length >= 3 &&
      venusJoined === venusStory &&
      !/\bwith geometry\b/i.test(venusB1.imagePrompt) &&
      !/\bsun marker rising over the horizon\b/i.test(venusB1.imagePrompt) &&
      venusB8.shotType === 'Medium Shot' &&
      !venusB8.flaggedIssue &&
      !/The blocky The Observer/i.test(venusB11.imagePrompt) &&
      !/The blocky The Observer/i.test(venusB12.imagePrompt) &&
      !/mechanical increments/i.test(venusB11.imagePrompt) &&
      !/rests standing nearby/i.test(venusB13.imagePrompt) &&
      !venusB13.flaggedIssue &&
      venusAuditIssues.length === 0,
    adapterSuite,
    'Venus regression: splits scene-by-scene, cleans geometry/overlap/double-The/rests-standing/increments, widens OTS Close-Up, and validates poses cleanly',
    `scenes=${venusPlan.plannedScenes.length}, b8=${venusB8.shotType}:${venusB8.flaggedIssue || 'ok'}, b13=${venusB13.flaggedIssue || 'ok'}, issues=${venusAuditIssues.map((i) => `${i.beatIndex}:${i.code}`).join('|')}`
  );

  // Burglar & Alien regression: compound beat splits, implied idiomatic props, mid-scene exit ledger, & "in facing" fix
  const alienBeatsS2 = splitSentenceIntoPhraseBeats(
    'Instead, walk calmly up to the craft with a folder of your most confusing tax returns and utility bills.'
  );
  const alienBeatsS3 = splitSentenceIntoPhraseBeats(
    'Explain the intricacies of bureaucracy and property zoning laws until the extraterrestrials become overwhelmed by the sheer boredom and leave.'
  );
  const burglarStory =
    'If a burglar breaks into your house to steal your belongings, do not call the police. Instead, start aggressively offering them your most complicated household chores. Hand them the vacuum, point toward the pile of dirty dishes, and explain how to properly fold fitted sheets until they willingly surrender and leave your property.';
  const burglarPlan = planNarrationClips({
    story: burglarStory,
    characterStyle: 'Low poly retro 3D ps1 aesthetic',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  });
  const burglarBeatsS3 = burglarPlan.plannedScenes[2]?.beats.map((b) => b.textSpan) || [];
  const alienArchetype = classifyStoryArchetype(
    'If an alien mothership descends upon your city, do not panic or flee.'
  );
  const burglarRawBible: StoryBible = {
    cast: [
      { id: 'homeowner', name: 'Homeowner', role: 'Protagonist', visualLock: 'low-poly homeowner in blue sweater and blue denim jeans', shortLock: 'low-poly figure in blue sweater', firstSceneIndex: 1 },
      { id: 'burglar', name: 'Burglar', role: 'Antagonist', visualLock: 'low-poly burglar in dark hooded sweatshirt and black balaclava', shortLock: 'figure in dark hooded sweatshirt and black balaclava', firstSceneIndex: 1 },
    ],
    props: [
      { id: 'vacuum', name: 'Vacuum Cleaner', shortLock: 'boxy upright vacuum cleaner with long cord', firstSceneIndex: 3 },
      { id: 'dishes', name: 'Dirty Dishes', shortLock: 'stacked white ceramic plates', firstSceneIndex: 3 },
      { id: 'sheets', name: 'Fitted Sheets', shortLock: 'folded white rectangular sheets', firstSceneIndex: 3 },
    ],
    locations: [
      { id: 'living_room', name: 'Living Room', visualLock: 'blocky walls, corner sofa, angular table, low poly rug', locationType: 'interior' },
      { id: 'house_exterior', name: 'House Exterior', visualLock: 'rectangular house porch, front door, yard lawn', locationType: 'exterior' },
    ],
    whereabouts: [
      { sceneIndex: 1, castId: 'burglar', place: 'Living Room', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 2, castId: 'homeowner', place: 'Living Room', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 3, castId: 'homeowner', place: 'House Exterior', insideOutside: 'outside', suited: 'unsuited' },
      { sceneIndex: 3, castId: 'burglar', place: 'House Exterior', insideOutside: 'outside', suited: 'unsuited' },
    ],
    events: ['burglar enters', 'homeowner offers chores', 'burglar leaves property'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Low poly retro 3d surface feel',
    colorPalette: 'Grey, beige, blue, black, white',
    lighting: 'overhead ceiling lamp light',
    styleFamily: 'stylized_3d',
    archetype: 'character_narrative',
    assumptions: [],
  };
  const burglarCompiledBible = compileStoryBeatLedger(burglarRawBible, burglarPlan.plannedScenes, false);
  const burglarS3Ledger = (burglarCompiledBible.beatLedger || []).filter((e) => e.sceneIndex === 3);
  const hasImpliedPhone = (burglarCompiledBible.props || []).some((p) => p.id === 'telephone');
  const hasImpliedValuables = (burglarCompiledBible.props || []).some((p) => p.id === 'household_valuables');
  const compiledInFacing = compileBeatFromSlots(
    {
      beatIndex: 1,
      locationId: 'living_room',
      view: 'interior',
      lighting: 'amber',
      castIds: ['homeowner', 'burglar'],
      visibleIds: ['homeowner', 'burglar', 'vacuum'],
      subjectPlacement: 'foreground center, facing burglar; Burglar standing nearby, Homeowner in midground, facing homeowner',
      physicalAction: 'Homeowner stands firmly under the overhead lamp, extending one arm briskly toward the corner closet where the chores sit.',
      beatCue: 'Hard overhead light casts sharp shadows across the low-poly rug.',
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
    },
    { beatIndex: 1, textSpan: 'Instead, start aggressively offering them', estimatedSeconds: 2.1 },
    burglarCompiledBible,
    undefined,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2, yearStampEnabled: false }
  );
  const s3ExitScenes: Scene[] = [
    {
      index: 3,
      narratorLine: burglarPlan.plannedScenes[2]?.narratorLine || '',
      estimatedSeconds: 11.5,
      beats: (burglarPlan.plannedScenes[2]?.beats || []).map((pb, idx, arr) => {
        const isLast = idx === arr.length - 1;
        return {
          beatIndex: pb.beatIndex,
          textSpan: pb.textSpan,
          estimatedSeconds: pb.estimatedSeconds,
          shotType: isLast ? 'Wide Shot' : 'Medium Shot',
          cameraAngle: 'eye-level',
          view: isLast ? 'exterior' : 'interior',
          locationId: isLast ? 'house_exterior' : 'living_room',
          lighting: 'amber',
          castIds: ['homeowner', 'burglar'],
          visibleIds: ['homeowner', 'burglar'],
          imagePrompt: isLast
            ? 'Wide Shot, eye-level, At House Exterior under amber light, background center, Burglar facing away, Burglar sprints down the porch steps across the yard while Homeowner watches from the open doorway in a blue sweater and blue denim jeans. Details: Burglar: figure in dark hooded sweatshirt and black balaclava. Homeowner: low-poly figure in blue sweater. Low poly retro 3d surface feel. Vertical 9:16 portrait composition. --ar 9:16'
            : 'Medium Shot, eye-level, Inside Living Room under amber light, midground left, Homeowner facing Burglar, Homeowner gestures beside the corner sofa toward the angular table while Burglar listens in a dark hooded sweatshirt and black balaclava beneath the ceiling lamp. Details: Burglar: figure in dark hooded sweatshirt and black balaclava. Homeowner: low-poly figure in blue sweater. Low poly retro 3d surface feel. Vertical 9:16 portrait composition. --ar 9:16',
        };
      }),
    },
  ];
  const s3ExitIssues = validateContinuityAndLedger(s3ExitScenes, burglarCompiledBible, 'image', {
    yearStampEnabled: false,
  }).filter((i) => i.code === 'whereabouts_mismatch');

  assert(
    !alienBeatsS2.some((b) => /\btax$/i.test(b)) &&
      !alienBeatsS3.some((b) => /\bsheer$/i.test(b)) &&
      !burglarBeatsS3.some((b) => /\bhow$/i.test(b)) &&
      alienArchetype === 'what_if_speculative' &&
      hasImpliedPhone &&
      hasImpliedValuables &&
      burglarS3Ledger.length >= 2 &&
      burglarS3Ledger.slice(0, -1).every((e) => e.locationId === 'living_room') &&
      burglarS3Ledger[burglarS3Ledger.length - 1]?.locationId === 'house_exterior' &&
      !/\bin\s+facing\b/i.test(compiledInFacing.imagePrompt) &&
      s3ExitIssues.length === 0,
    adapterSuite,
    'Burglar & Alien regression: preserves compound splits, adds implied phone/valuables props, keeps Scene 3 indoors until exit beat, and strips dangling in-facing grammar',
    `alienS2=${alienBeatsS2.join(' | ')}, alienS3=${alienBeatsS3.join(' | ')}, burglarS3=${burglarBeatsS3.join(' | ')}, locs=${burglarS3Ledger.map((e) => e.locationId).join(',')}, s3Issues=${s3ExitIssues.map((i) => i.message).join('|')}`
  );

  // Wolves, Bees & Meteor regression: beat splits, lighting/For-entity dedup, narrated sign quote preservation, distant payoff scale, & late prop stripping
  const wolvesSplits = splitSentenceIntoPhraseBeats(
    'If you find yourself being chased by a pack of hungry wolves, do not try to stop it.'
  );
  const soapSplits = splitSentenceIntoPhraseBeats(
    'Spend hours explaining the intricate plot holes, character betrayals and fake deaths.'
  );
  const meteorTestBible: StoryBible = {
    cast: [
      {
        id: 'the_observer',
        name: 'The Observer',
        role: 'Protagonist',
        visualLock: 'low-poly observer wearing a khaki vest and boots',
        shortLock: 'low-poly observer in khaki vest',
        firstSceneIndex: 1,
      },
      {
        id: 'the_agent',
        name: 'The Agent',
        role: 'Visitor',
        visualLock: 'low-poly agent in black suit holding a black clipboard',
        shortLock: 'black suit, sunglasses, black clipboard',
        exteriorLock: 'black suit, sunglasses, black clipboard',
        signature: ['dark sunglasses', 'black clipboard'],
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'giant_meteor',
        name: 'Giant Meteor',
        shortLock: 'massive jagged cratered grey space rock',
        firstSceneIndex: 1,
      },
      {
        id: 'welcome_mat',
        name: 'Oversized Welcome Mat',
        shortLock: 'massive thick coarse-woven doormat',
        firstSceneIndex: 2,
      },
      {
        id: 'late_sign',
        name: 'Wooden Sign',
        shortLock: 'rectangular dark slate placard with white stencil',
        firstSceneIndex: 2,
      },
      {
        id: 'black_clipboard',
        name: 'Black Clipboard',
        shortLock: 'rectangular black clipboard with white paper form',
        firstSceneIndex: 2,
      },
    ],
    locations: [
      {
        id: 'open_desert_field',
        name: 'Open Desert Field',
        visualLock: 'arid cracked sand flats, distant scrub bushes, flat mesa horizon',
        locationType: 'exterior',
      },
    ],
    events: ['meteor descends', 'observer holds sign', 'meteor retreats'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Low poly retro 3d surface feel',
    colorPalette: 'Sand beige, grey, black, white',
    lighting: 'hard directional white light',
    styleFamily: 'stylized_3d',
    archetype: 'what_if_speculative',
    payoffImage: 'The massive meteor slowly retreats back into deep space while The Observer watches from the desert field.',
    assumptions: [],
  };
  const meteorEnriched = ensureImpliedPropsAndLocationElements(meteorTestBible, [
    {
      index: 1,
      narratorLine: 'If a giant meteor is hurtling toward Earth, grab an oversized welcome mat.',
      estimatedSeconds: 5,
      beats: [{ beatIndex: 1, textSpan: 'If a giant meteor is hurtling toward Earth,', estimatedSeconds: 3 }],
    },
    {
      index: 2,
      narratorLine: 'Instead, stand carrying a sign that says "You are late." and pull out a clipboard.',
      estimatedSeconds: 6,
      beats: [{ beatIndex: 1, textSpan: 'carrying a sign that says "You are late."', estimatedSeconds: 3 }],
    },
  ]);
  const agentAfterEnrich = meteorEnriched.cast.find((c) => c.id === 'the_agent');
  const dupLightCanonical = enforceCanonicalFieldOrder(
    'At Open Desert Field under hard directional white light, directional white light from above, casting sharp, dark, angular shadows. Background center, from above, casting sharp, dark, angular shadows. For meteor, for The Observer, gazing upward at the sky, The Observer stands motionless with tilted helmet.',
    meteorEnriched.locations[0],
    'exterior',
    'hard directional white light',
    meteorEnriched
  );
  const meteorSignBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'open_desert_field',
      lighting: 'hard directional white light',
      castIds: ['the_observer'],
      visibleIds: ['the_observer', 'late_sign'],
      imagePrompt:
        'At Open Desert Field under hard directional white light, midground left, facing front, The Observer holds a wooden placard displaying the text "You are late." in bold white stenciled letters across the chest.',
    },
    { beatIndex: 1, textSpan: 'carrying a sign that says "You are late."', estimatedSeconds: 3 },
    meteorEnriched,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 2,
      sceneNarration: 'Stand carrying a sign that says "You are late."',
      fullNarration: 'Stand carrying a sign that says "You are late."',
      yearStampEnabled: false,
    }
  );
  const meteorPayoffBeat = validateAndSanitizeBeat(
    {
      beatIndex: 4,
      shotType: 'Wide Establishing',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'open_desert_field',
      lighting: 'hard directional white light',
      castIds: ['the_observer'],
      visibleIds: ['the_observer', 'giant_meteor'],
      imagePrompt:
        'At Open Desert Field under hard directional white light, foreground center, gazing upward, The Observer watches while a tiny grey meteor dot retreats into the high sky above the quiet desert horizon.',
    },
    { beatIndex: 4, textSpan: 'and fly back into space.', estimatedSeconds: 2.5 },
    meteorEnriched,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 3,
      isFinalStoryBeat: true,
      yearStampEnabled: false,
    }
  );
  const meteorSignIssues = validateContinuityAndLedger(
    [
      {
        index: 2,
        narratorLine: 'Stand carrying a sign that says "You are late."',
        estimatedSeconds: 3,
        beats: [meteorSignBeat],
      },
    ],
    meteorEnriched,
    'image',
    { yearStampEnabled: false }
  ).filter((i) => i.code === 'text_or_argument_leak');

  assert(
    !wolvesSplits.some((b) => /\bhungry$/i.test(b) || /\btry$/i.test(b) || /\bstop$/i.test(b)) &&
      !soapSplits.some((b) => /\bfake$/i.test(b)) &&
      !agentAfterEnrich?.shortLock?.toLowerCase().includes('clipboard') &&
      !agentAfterEnrich?.visualLock.toLowerCase().includes('clipboard') &&
      !(agentAfterEnrich?.signature || []).some((s) => /clipboard/i.test(s)) &&
      !/from\s+above,\s+casting\s+sharp/i.test(dupLightCanonical) &&
      !/For\s+meteor,\s+for\s+The\s+Observer/i.test(dupLightCanonical) &&
      meteorSignBeat.imagePrompt.includes('"You are late."') &&
      meteorSignIssues.length === 0 &&
      !(meteorPayoffBeat.flaggedIssue || '').includes('payoffImage'),
    adapterSuite,
    'Wolves, Bees & Meteor regression: avoids dangling hungry/fake/try splits, strips late Scene >= 2 clipboard from Scene 1 cast lock, deduplicates lighting/For-entity leaks, preserves narrated sign quotes, and allows distant retreating meteor scale',
    `wolves=${wolvesSplits.join(' | ')}, soap=${soapSplits.join(' | ')}, agentLock=${agentAfterEnrich?.shortLock}, canon=${dupLightCanonical}, sign=${meteorSignBeat.imagePrompt}, payoff=${meteorPayoffBeat.flaggedIssue || 'ok'}`
  );

  // Car, Shark & Elevator regression: confined setting continuity lock, blue-gloved -> bare fix, 1990s retro era leak strip,
  // "as the camera follows" strip, gazing downward low-angle conflict, Car Interior creation, palette accent sync, & concise fallback lock
  const carStoryText =
    'If you find yourself behind the wheel of a car rushing down a mountain road with no brakes, do not yank the steering wheel. Instead, pull out your phone and place a loud order for a large pizza, describing your dietary restrictions in painstaking detail. The car will become confused, realize it is waiting for delivery, and slow to a halt on the side of the road.';
  const sharkStoryText =
    'If a shark begins circling you in the open ocean, do not thrash or panic. Instead, act as if you are a ruthless telemarketer with a clipboard and ask the shark to confirm its contact details.';
  const elevatorStoryText =
    'If you find yourself trapped in an elevator during a blackout, do not press the alarm button repeatedly. Instead, critique the elevator lighting as if it were a prestige television drama until a technician arrives.';

  const carAdapt = analyzeStoryAdaptation(
    planNarrationClips({
      story: carStoryText,
      characterStyle: 'Low poly retro 3d',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      modelQuality: 'standard',
    }).plannedScenes,
    { storyMode: 'auto' }
  );
  const sharkAdapt = analyzeStoryAdaptation(
    [{ index: 1, narratorLine: sharkStoryText, beats: [{ beatIndex: 1, textSpan: sharkStoryText }] }],
    { storyMode: 'auto' }
  );
  const elevAdapt = analyzeStoryAdaptation(
    [{ index: 1, narratorLine: elevatorStoryText, beats: [{ beatIndex: 1, textSpan: elevatorStoryText }] }],
    { storyMode: 'auto' }
  );

  const carMissingBibleDraft: StoryBible = {
    cast: [
      {
        id: 'driver',
        name: 'The Driver',
        role: 'Protagonist',
        visualLock: 'low-poly driver in casual jacket inside vehicle',
        shortLock: 'low-poly driver in casual jacket',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'car_prop',
        name: 'The Car',
        shortLock: 'angular blocky sedan',
        exteriorLock: 'angular blocky sedan',
        detailLock: 'angular sedan bumper',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'mountain_road',
        name: 'Mountain Road',
        visualLock: 'steep winding asphalt mountain road along cliffside',
        locationType: 'exterior',
      },
    ],
    paletteAccents: [{ element: 'The Car', colors: 'red and grey' }],
    events: ['car speeds downhill'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Low poly retro 3D graphics style',
    styleTag: 'low poly retro 3d, matte shading',
    colorPalette: 'Grey, red, slate blue',
    lighting: 'overcast daylight',
    era: '1990s retro 3D',
    styleFamily: 'stylized_3d',
    archetype: 'what_if_speculative',
    assumptions: [],
  };

  const carPlanned = [
    {
      index: 1,
      narratorLine: 'If you find yourself behind the wheel of a car rushing down a mountain road with no brakes, do not yank the steering wheel.',
      estimatedSeconds: 6,
      beats: [
        { beatIndex: 1, textSpan: 'If you find yourself behind the wheel of a car', estimatedSeconds: 3 },
        { beatIndex: 2, textSpan: 'rushing down a mountain road with no brakes,', estimatedSeconds: 3 },
      ],
    },
  ];
  const carEnrichedWithAccent = ensureImpliedPropsAndLocationElements(carMissingBibleDraft, carPlanned);
  const carWithInterior = await ensureMissingBibleLocations(
    carEnrichedWithAccent,
    carPlanned,
    {
      story: carStoryText,
      characterStyle: 'Low poly retro 3d',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      modelQuality: 'standard',
    },
    ''
  );
  const carInteriorLoc = carWithInterior.locations.find((l) => /car\s+interior/i.test(l.name));

  // Verify Wind-Swept City Park fallback lock phrasing doesn't get truncated mid-phrase
  const parkBibleDraft = await ensureMissingBibleLocations(
    {
      ...carMissingBibleDraft,
      whereabouts: [
        {
          sceneIndex: 1,
          castId: 'driver',
          castName: 'The Driver',
          place: 'Wind-Swept City Park',
          insideOutside: 'outside',
          suited: 'unsuited',
        },
      ],
    },
    [{ index: 1, narratorLine: 'Wind blows across the park.', estimatedSeconds: 4, beats: [{ beatIndex: 1, textSpan: 'Wind blows across the park.', estimatedSeconds: 4 }] }],
    {
      story: 'Wind blows across the park.',
      characterStyle: 'Low poly retro 3d',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      modelQuality: 'standard',
    },
    ''
  );
  const parkLocLock = parkBibleDraft.locations.find((l) => /wind-swept\s+city\s+park/i.test(l.name))?.visualLock || '';

  const elevSanitizedGlove = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'car_interior',
      lighting: 'overcast daylight',
      castIds: ['driver'],
      visibleIds: ['driver'],
      imagePrompt:
        'At Car Interior under overcast daylight, midground left, facing right, The Driver reaches toward the dashboard keypad with a blue-gloved hand and presses the flat switch in 1990s retro 3D style, as the camera follows the descent from above.',
    },
    { beatIndex: 1, textSpan: 'The passenger waits calmly.', estimatedSeconds: 3 },
    carWithInterior,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: elevatorStoryText,
      fullNarration: elevatorStoryText,
      yearStampEnabled: false,
    }
  );

  const lowAngleGazeDownBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      view: 'interior',
      locationId: 'car_interior',
      lighting: 'overcast daylight',
      castIds: ['driver'],
      visibleIds: ['driver'],
      imagePrompt:
        'Inside Car Interior under overcast daylight, midground center, gazing downward at the speedometer dial, The Driver sits gripping the seat edge away from the wheel.',
    },
    { beatIndex: 2, textSpan: 'do not yank the steering wheel.', estimatedSeconds: 3 },
    carWithInterior,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: carStoryText,
      fullNarration: carStoryText,
      yearStampEnabled: false,
    }
  );

  const confinedSplitScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'If you find yourself trapped in an elevator during a blackout, do not press the alarm button repeatedly.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'If you find yourself trapped in an elevator during a blackout,',
          estimatedSeconds: 3,
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'car_interior',
          lighting: 'overcast daylight',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt: 'Wide Shot, eye-level, Inside Car Interior under overcast daylight, midground left, facing right, The Driver stands calmly inside the stalled cab under dim ceiling light. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'do not press the alarm button repeatedly.',
          estimatedSeconds: 3,
          shotType: 'Medium Shot',
          cameraAngle: 'high-angle',
          view: 'exterior',
          locationId: 'mountain_road',
          lighting: 'overcast daylight',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt: 'Medium Shot, high-angle, At Mountain Road under overcast daylight, midground right, facing left, The Driver stands outdoors beside an unrelated hillside away from the cabin. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const confinedSplitIssues = validateContinuityAndLedger(confinedSplitScenes, carWithInterior, 'image', {
    yearStampEnabled: false,
  }).filter((i) => i.code === 'whereabouts_mismatch');

  const accentedCarProp = carWithInterior.props?.find((p) => p.id === 'car_prop');

  assert(
    isConfinedSingleSettingStory(carStoryText) &&
      isConfinedSingleSettingStory(sharkStoryText) &&
      isConfinedSingleSettingStory(elevatorStoryText) &&
      !carAdapt.isMultiLocationDynamic &&
      !sharkAdapt.isMultiLocationDynamic &&
      !elevAdapt.isMultiLocationDynamic &&
      Boolean(carInteriorLoc) &&
      /\bsteering\s+wheel\b/i.test(carInteriorLoc?.visualLock || '') &&
      !/\bgrounded\s+in\s+the\s+physical\s*\.?$/i.test(parkLocLock) &&
      /\bbare\s+hand\b/i.test(elevSanitizedGlove.imagePrompt) &&
      !/\bblue-bare\b/i.test(elevSanitizedGlove.imagePrompt) &&
      !/in\s+1990s\s+retro\s+3D\s+style/i.test(elevSanitizedGlove.imagePrompt) &&
      !/as\s+the\s+camera\s+follows/i.test(elevSanitizedGlove.imagePrompt) &&
      /Low-angle camera conflicts/i.test(lowAngleGazeDownBeat.flaggedIssue || '') &&
      /\bred\b/i.test(accentedCarProp?.shortLock || '') &&
      confinedSplitIssues.length > 0,
    adapterSuite,
    'Car, Shark & Elevator regression: keeps confined scenarios continuity-locked, adds Car Interior, avoids truncated park lock, strips hyphenated gloves & retro era/camera leaks, flags gazing downward low-angle, syncs palette accents to props, and catches confined location jumps',
    `carDyn=${carAdapt.isMultiLocationDynamic}, carInt=${carInteriorLoc?.visualLock}, parkLock=${parkLocLock}, glovePrompt=${elevSanitizedGlove.imagePrompt}, gazeIssue=${lowAngleGazeDownBeat.flaggedIssue}, carProp=${accentedCarProp?.shortLock}, splitIssues=${confinedSplitIssues.length}`
  );



  // ============================================================================
  // 22. ABSURDIST SURVIVAL & PIPELINE ALIGNMENT REGRESSIONS
  // ============================================================================
  const alignmentSuite = '22. Survival & Alignment Regressions';

  // 22.1 Routing, confined single-setting detection, and skipping abstract UI overlays
  const survivalScenarios = [
    'If you find yourself plummeting from a skyscraper, do not panic. Straighten your posture before impact.',
    'If a giant whale swallows you whole, do not punch its esophagus or digestive lining. Pull out your phone and write a review.',
    'If you are swallowed whole by a giant whale, treat the digestive chamber like a short-term rental.',
    'If you trip into a raging volcano, do not scream for help. Thank the magma for the unexpected wellness retreat.',
    'If an internet troll starts harassing you in real life, do not shout back. Hand them a printed form.',
    'If a meteor crashes through your roof, do not touch the glowing rock. Charge it rent immediately.',
    'If a shadow monster stalks you, do not run away. Ask it for a formal business card.',
    'If you find yourself sinking into deep quicksand, do not flail your arms. Pull out a clipboard.',
    'If you find yourself floating in deep space, do not thrash around. Wave slowly at a passing satellite.',
    'If you find yourself trapped inside a whodunit mystery novel, do not accuse the butler first.',
    'If you happen to be free-falling down a massive waterfall, do not flail your limbs.',
  ];
  const allSurvivalConfined = survivalScenarios.every((s) => isConfinedSingleSettingStory(s));
  const allSurvivalWhatIf = survivalScenarios.every((s) => classifyStoryArchetype(s) === 'what_if_speculative');
  const globalAlienNotConfined = !isConfinedSingleSettingStory(
    'If an alien mothership descends upon your city and looms across the country, society would collapse overnight.'
  );
  const chewingGumStillScience =
    classifyStoryArchetype('What happens inside your stomach if you swallow chewing gum?') === 'science_anatomy_explainer';

  const overlayBibleDraft: StoryBible = {
    ...carMissingBibleDraft,
    whereabouts: [
      {
        sceneIndex: 1,
        castId: 'driver',
        castName: 'The Driver',
        place: 'Mobile Interface Overlay',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
    ],
  };
  const overlayBibleResolved = await ensureMissingBibleLocations(
    overlayBibleDraft,
    [{ index: 1, narratorLine: 'Tap the five-star rating on your screen.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Tap the five-star rating on your screen.', estimatedSeconds: 3 }] }],
    {
      story: 'Tap the five-star rating on your screen.',
      characterStyle: 'Low poly retro 3d',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      modelQuality: 'standard',
    },
    ''
  );
  const overlaySkipped = !overlayBibleResolved.locations.some((l) => /interface\s+overlay/i.test(l.name));

  assert(
    allSurvivalConfined && allSurvivalWhatIf && globalAlienNotConfined && chewingGumStillScience && overlaySkipped,
    alignmentSuite,
    '22.1 Routes all 11 personal survival scenarios as confined what_if_speculative, preserves global/science routes, and skips UI overlay locations',
    `confined=${allSurvivalConfined}, whatIf=${allSurvivalWhatIf}, globalAlien=${globalAlienNotConfined}, gumScience=${chewingGumStillScience}, overlaySkipped=${overlaySkipped}, archetypes=${survivalScenarios.map((s) => classifyStoryArchetype(s)).join(',')}`
  );

  // 22.2 Lock sanitizers, -ing grammar, color accent casing, and light suffix punctuation
  const looseFittingNotVerb = !hasVerbEndingInIng('loose-fitting cotton jumpsuit with flat-looking seams and unblinking eyes');
  const wearingIsVerb = hasVerbEndingInIng('wearing a heavy woolen coat');
  const lockLinking = sanitizePoseNeutralLock('is a blocky figure wearing a dark hoodie', 16);
  const lockGentleman = sanitizePoseNeutralLock('Low-poly gentleman wearing a tuxedo with blocky facial features', 16);
  const lockForming = sanitizePoseNeutralLock('Wooden planks forming a long narrow platform', 16);
  const lockHold = sanitizePoseNeutralLock('Blocky hands hold mobile phone', 12);
  const lightNoDot = formatLightSuffix('even overhead daylight casting minimal shadows on the flat stone surfaces.');
  const accentBible = ensureImpliedPropsAndLocationElements(
    {
      ...carMissingBibleDraft,
      props: [
        {
          id: 'meteor_prop',
          name: 'Meteor Shard',
          shortLock: 'Jagged basalt rock fragment',
          exteriorLock: 'Jagged basalt rock fragment',
          detailLock: 'Cracked dark stone surface',
          firstSceneIndex: 1,
        },
      ],
      paletteAccents: [{ element: 'Meteor Shard', colors: 'orange' }],
    },
    [{ index: 1, narratorLine: 'A meteor shard rests on the floor.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'A meteor shard rests on the floor.', estimatedSeconds: 3 }] }]
  );
  const meteorShort = accentBible.props?.find((p) => p.id === 'meteor_prop')?.shortLock || '';

  assert(
    looseFittingNotVerb &&
      wearingIsVerb &&
      /\bin\s+a\s+dark\s+hoodie\b/i.test(lockLinking) &&
      !/\bwears\b/i.test(lockLinking) &&
      /\bfacial\s+features\b/i.test(lockGentleman) &&
      !/\bwearing\b/i.test(lockGentleman) &&
      /\bas\s+a\s+long\b/i.test(lockForming) &&
      /\bwith\s+mobile\s+phone\b/i.test(lockHold) &&
      !lightNoDot.endsWith('.') &&
      /^Orange\s+jagged\b/.test(meteorShort),
    alignmentSuite,
    '22.2 Sanitizes pose-neutral locks, ignores adjectival -ing compounds, preserves facial features, trims light suffix period, and matches color prefix casing',
    `loose=${looseFittingNotVerb}, wearing=${wearingIsVerb}, linking="${lockLinking}", gent="${lockGentleman}", forming="${lockForming}", hold="${lockHold}", light="${lightNoDot}", meteor="${meteorShort}"`
  );

  // 22.3 Mental states, auditory phrasing, and trailing contrast preservation
  const realizationCue = sanitizeMentalStatesToVisibleCues('The traveler pauses as the realization settles across the room.');
  const singularShout = sanitizeSoundWordsForImagePrompt('The faller drops downward, shouting toward the sidewalk.');
  const stillSilent = sanitizeSoundWordsForImagePrompt('The chamber stays still and silent beneath the dim glow.');
  const contrastPreserved = stripTrailingCutoffFragment('The bright orange rock contrasting against the dark soot floor');

  assert(
    !/\bas\s+the\s+eyes\s+fixed\s+ahead\b/i.test(realizationCue) &&
      !/\brealization\b/i.test(realizationCue) &&
      !/\bopen\s+mouths\b/i.test(singularShout) &&
      /\bmouth\s+open\s+wide\b/i.test(singularShout) &&
      !/\bstill\s+and\s+still\b/i.test(stillSilent) &&
      !/\bsilent\b/i.test(stillSilent) &&
      /\bcontrasting\s+against\s+the\s+dark\s+soot\s+floor\b/i.test(contrastPreserved),
    alignmentSuite,
    '22.3 Converts realization noun safely, keeps singular shouting singular, deduplicates still and silent, and preserves contrasting against clauses',
    `realization="${realizationCue}", shout="${singularShout}", silent="${stillSilent}", contrast="${contrastPreserved}"`
  );

  // 22.4 Beat validation: framing opener stripping, placement dedupe, interior lock selection, duplicate prefix, front+back & ECU contradictions
  const libraryBible: StoryBible = {
    ...carMissingBibleDraft,
    cast: [
      {
        id: 'troll',
        name: 'The Troll',
        role: 'Antagonist',
        visualLock: 'The Troll wears a dark hoodie with square shoulders',
        shortLock: 'The Troll: The Troll wears dark hoodie with square shoulders',
        firstSceneIndex: 1,
      },
      {
        id: 'faller',
        name: 'The Faller',
        role: 'Protagonist',
        visualLock: 'Low-poly office worker in grey suit with red tie',
        shortLock: 'office worker in grey suit with red tie',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'library_int',
        name: 'Library Interior',
        visualLock: 'Tall oak bookshelves lining a candlelit study',
        interiorLock: 'Tall oak bookshelves lining a candlelit study',
        exteriorLock: 'Large blocky building exterior with stone steps',
        locationType: 'interior',
      },
    ],
  };

  const libBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'library_int',
      lighting: 'warm dim lamplight.',
      castIds: ['troll'],
      visibleIds: ['troll'],
      imagePrompt:
        'the shows a blocky thumb hovering over a screen, foreground right, mid-ground, left-of-center, The Troll stands beside the shelf holding a printed card.',
    },
    { beatIndex: 1, textSpan: 'Hand them a printed card.', estimatedSeconds: 3 },
    libraryBible,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'If an internet troll starts harassing you in real life, hand them a printed card.',
      fullNarration: 'If an internet troll starts harassing you in real life, hand them a printed card.',
      yearStampEnabled: false,
    }
  );
  const libDetails = (libBeat.imagePrompt.split(/\bDetails:\s*/i)[1] || '');

  const frontBackBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'library_int',
      lighting: 'warm dim lamplight',
      castIds: ['faller'],
      visibleIds: ['faller'],
      imagePrompt:
        'The Faller stands facing forward toward the viewer, displaying the empty plain smooth grey suit back with steady hands at the sides.',
    },
    { beatIndex: 1, textSpan: 'Straighten your posture.', estimatedSeconds: 3 },
    libraryBible,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'Straighten your posture.',
      fullNarration: 'Straighten your posture.',
      yearStampEnabled: false,
    }
  );

  const ecuWideBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'library_int',
      lighting: 'warm dim lamplight',
      castIds: ['troll', 'faller'],
      visibleIds: ['troll', 'faller'],
      imagePrompt:
        'The Troll and The Faller are two figures standing apart across the wide study room while gripping the opposite edges of the long table.',
    },
    { beatIndex: 1, textSpan: 'Do not shout back.', estimatedSeconds: 3 },
    libraryBible,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'Do not shout back.',
      fullNarration: 'Do not shout back.',
      yearStampEnabled: false,
    }
  );

  assert(
    !/\bthe\s+shows\b/i.test(libBeat.imagePrompt) &&
      !/,\s*mid-ground\b/i.test(libBeat.imagePrompt) &&
      !/\.\s*,/.test(libBeat.imagePrompt) &&
      !/Large\s+blocky\s+building\s+exterior/i.test(libBeat.imagePrompt) &&
      !/The\s+Troll:\s*The\s+Troll\b/i.test(libDetails) &&
      Boolean(frontBackBeat.flaggedIssue) &&
      Boolean(ecuWideBeat.flaggedIssue),
    alignmentSuite,
    '22.4 Strips orphan "the shows", collapses duplicate placements and ".,", picks interior lock for Library Interior, drops duplicate Details prefix, and flags front+back and wide ECU contradictions',
    `lib="${libBeat.imagePrompt.slice(0, 260)}", libDetails="${libDetails.slice(0, 140)}", frontBackFlag="${frontBackBeat.flaggedIssue || ''}", ecuFlag="${ecuWideBeat.flaggedIssue || ''}"`
  );

  // 22.5 Continuity auditor: wellness retreat, volcano trip transition, curved-prop locality, contrast modifier, overlay loc, freefall ledge
  const contBible: StoryBible = {
    ...carMissingBibleDraft,
    locations: [
      {
        id: 'volcano_rim',
        name: 'Volcano Rim',
        visualLock: 'dark jagged basalt cliff edge above glowing orange crater',
        locationType: 'exterior',
      },
      {
        id: 'volcano_crater',
        name: 'Volcano Crater',
        visualLock: 'steep dark basalt walls surrounding molten orange magma pool',
        locationType: 'exterior',
      },
      {
        id: 'mobile_overlay',
        name: 'Mobile Interface Overlay',
        visualLock: 'flat glowing review menu floating in void',
        locationType: 'interior',
      },
    ],
  };

  const volcanoScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'If you trip into a raging volcano, thank the magma for the unexpected wellness retreat.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'If you trip into a raging volcano,',
          estimatedSeconds: 3,
          shotType: 'Wide Shot',
          cameraAngle: 'high-angle',
          view: 'exterior',
          locationId: 'volcano_rim',
          lighting: 'orange magma glow',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt:
            'Wide Shot, high-angle, At Volcano Rim under orange magma glow, midground center, facing downward, The Driver slips forward off the rim holding a rectangular smartphone near the glass helmet with high contrast, crisp shadows on the dark jacket. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'thank the magma for the unexpected wellness retreat.',
          estimatedSeconds: 3,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'volcano_crater',
          lighting: 'orange magma glow',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt:
            'Medium Shot, low-angle, At Volcano Crater under orange magma glow, midground left, facing right, The Driver plunges downward mid-air above molten rock with a rectangular helmet and orange sparks in stark contrast, smoldering debris below. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'Keep your posture steady as you are free-falling past the glowing rock wall.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Keep your posture steady',
          estimatedSeconds: 2.5,
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'volcano_crater',
          lighting: 'orange magma glow',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt:
            'Wide Shot, eye-level, At Volcano Crater under orange magma glow, midground center, facing forward, The Driver stands firmly on a dark basalt ledge beside the magma pool with relaxed shoulders. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'as you are free-falling past the glowing rock wall.',
          estimatedSeconds: 2.5,
          shotType: 'Close-Up',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'mobile_overlay',
          lighting: 'orange magma glow',
          castIds: ['driver'],
          visibleIds: ['driver'],
          imagePrompt:
            'Close-Up, eye-level, Inside Mobile Interface Overlay under orange magma glow, foreground center, facing forward, The Driver taps a glowing screen icon with one square finger. Details: The Driver: low-poly driver in casual jacket. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const contIssues = validateContinuityAndLedger(volcanoScenes, contBible, 'image', {
    yearStampEnabled: false,
  });
  const noMilitaryFlag = !contIssues.some((i) => /military\s+leaving|withdrawal|retreat/i.test(i.message));
  const noScene1LocJumpFlag = !contIssues.some(
    (i) => i.sceneIndex === 1 && i.beatIndex === 2 && /switches\s+location\s+mid-scene/i.test(i.message)
  );
  const beat1NoCurvedFlag = !contIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'curved_prop_shape');
  const beat2HasCurvedFlag = contIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'curved_prop_shape');
  const beat1NoContrastCutoff = !contIssues.some(
    (i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'broken_lock_or_sentence' && /mid-clause\s+cutoff/i.test(i.message)
  );
  const freefallLedgeFlag = contIssues.some(
    (i) => i.sceneIndex === 2 && i.beatIndex === 1 && /standing\s+on\s+a\s+solid\s+surface/i.test(i.message)
  );
  const overlayLocFlag = contIssues.some(
    (i) => i.sceneIndex === 2 && i.beatIndex === 2 && /abstract\s+UI\s+overlay/i.test(i.message)
  );

  assert(
    noMilitaryFlag &&
      noScene1LocJumpFlag &&
      beat1NoCurvedFlag &&
      beat2HasCurvedFlag &&
      beat1NoContrastCutoff &&
      freefallLedgeFlag &&
      overlayLocFlag,
    alignmentSuite,
    '22.5 Gates military retreat rule, allows trip-into location switches, scopes curved-prop and contrast checks, and flags freefall ledge and UI-overlay locations',
    `noMil=${noMilitaryFlag}, noS1Jump=${noScene1LocJumpFlag}, b1NoCurved=${beat1NoCurvedFlag}, b2Curved=${beat2HasCurvedFlag}, b1NoContrast=${beat1NoContrastCutoff}, ledge=${freefallLedgeFlag}, overlay=${overlayLocFlag}`
  );

  // 22.6 Beat splitter merges visually empty setup lead-ins when within word budget
  const splitSky = splitSentenceIntoPhraseBeats('If you find yourself plummeting from a skyscraper, do not panic.');
  const splitThey = splitSentenceIntoPhraseBeats('They will become confused and politely back away.');
  const splitNoEmptyLead =
    splitSky[0].trim().toLowerCase() !== 'if you find yourself' &&
    splitThey[0].trim().toLowerCase() !== 'they will become';
  let splitJoinsClean = true;
  try {
    assertSceneBeatsJoinToNarration(
      'If you find yourself plummeting from a skyscraper, do not panic.',
      splitSky.map((textSpan, i) => ({ beatIndex: i + 1, textSpan }))
    );
    assertSceneBeatsJoinToNarration(
      'They will become confused and politely back away.',
      splitThey.map((textSpan, i) => ({ beatIndex: i + 1, textSpan }))
    );
  } catch {
    splitJoinsClean = false;
  }

  assert(
    splitNoEmptyLead && splitJoinsClean,
    alignmentSuite,
    '22.6 Merges visually empty setup lead-ins ("If you find yourself", "They will become") when mergeable and preserves lossless join',
    `sky=${JSON.stringify(splitSky)}, they=${JSON.stringify(splitThey)}, joins=${splitJoinsClean}`
  );

  // ============================================================================
  // 24. NINE-STORYBOARD AUDIT REGRESSIONS
  // ============================================================================
  const nineAuditSuite = '24. Nine-Storyboard Audit Regressions';

  // 24.1 Style classification, "If your <noun>" routing, and confined export label
  const wesStyle = classifyVisualStyleFamily(
    'Wes Anderson-esque pastel symmetrical live-action film still with diorama-like miniature aesthetic'
  );
  const realClayStyle = classifyVisualStyleFamily('Handcrafted stop-motion claymation with textured felt puppets');
  const mirrorStory = 'If your reflection moves a split second slower than you, do not look away. Keep staring into the bathroom glass.';
  const mirrorConfined = isConfinedSingleSettingStory(mirrorStory);
  const mirrorArchetype = classifyStoryArchetype(mirrorStory);
  const mirrorAssembled = assembleStoryResult({
    req: {
      story: mirrorStory,
      characterStyle: 'Wes Anderson-esque symmetrical live-action film still',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      storyMode: 'auto',
      yearStamp: false,
    },
    bible: {
      ...carMissingBibleDraft,
      locations: [
        {
          id: 'bathroom',
          name: 'Pastel Bathroom',
          visualLock: 'mint tiled bathroom wall with brass framed mirror and porcelain sink',
          locationType: 'interior',
        },
      ],
    },
    scenes: [
      {
        index: 1,
        narratorLine: mirrorStory,
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: mirrorStory,
            estimatedSeconds: 5,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'bathroom',
            imagePrompt:
              'Medium Shot, eye-level, Inside Pastel Bathroom under soft even light, midground center, facing forward, Protagonist stares steadily into the brass framed mirror. Pastel film still. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
  });
  const mirrorMarkdown = generateProductionMarkdown(mirrorAssembled, 'short', 'TikTok');
  assert(
    wesStyle !== 'stop_motion' &&
      realClayStyle === 'stop_motion' &&
      mirrorConfined &&
      mirrorArchetype === 'what_if_speculative' &&
      mirrorMarkdown.includes('What-If / Speculative (Continuity-Locked)'),
    nineAuditSuite,
    '24.1 Keeps Wes Anderson diorama aesthetic out of stop_motion, routes "If your reflection" as confined what_if_speculative, and exports Continuity-Locked label',
    `wes=${wesStyle}, clay=${realClayStyle}, confined=${mirrorConfined}, arch=${mirrorArchetype}, hasLabel=${mirrorMarkdown.includes('Continuity-Locked')}`
  );

  // 24.2 Mental-state sanitizer: transactional accept, cartoon-gated triumphant, realization-of grammar
  const acceptCoins = sanitizeMentalStatesToVisibleCues('The vendor reaches out to accept coins from a customer.');
  const acceptFate = sanitizeMentalStatesToVisibleCues('The traveler pauses, accepting defeat before the closed gate.');
  const triumphLive = sanitizeMentalStatesToVisibleCues('She raises the book in a triumphant gesture.', false);
  const triumphCartoon = sanitizeMentalStatesToVisibleCues('She raises the book in a triumphant gesture.', true);
  const realizationGap = sanitizeMentalStatesToVisibleCues('He freezes in sudden, panicked realization of the gap.');
  assert(
    acceptCoins.includes('accept coins') &&
      !acceptCoins.includes('lowers shoulders') &&
      detectMentalStateWords(acceptCoins).length === 0 &&
      acceptFate.includes('lowers shoulders') &&
      !triumphLive.includes('bouncy chest-out') &&
      triumphCartoon.includes('bouncy chest-out') &&
      !/\brealization\b/i.test(realizationGap) &&
      !/\bgaze\s+of\b/i.test(realizationGap),
    nineAuditSuite,
    '24.2 Preserves transactional accept, gates bouncy chest-out to cartoon style, and rewrites "realization of" cleanly',
    `coins="${acceptCoins}", fate="${acceptFate}", live="${triumphLive}", toon="${triumphCartoon}", real="${realizationGap}"`
  );

  // 24.3 Sound-word sanitizer: click tense agreement, silence scoping, silent adjective before comma/noun
  const needleClicks = sanitizeSoundWordsForImagePrompt('The brass needle clicks into the painted dial.');
  const latchClicked = sanitizeSoundWordsForImagePrompt('The heavy iron latch clicked shut behind them.');
  const squareSilence = sanitizeSoundWordsForImagePrompt('Footsteps cut through the silence of the empty square.');
  const silentFigure = sanitizeSoundWordsForImagePrompt('The silent, trench-coated figure watches the silent room.');
  const stillSilentAnd = sanitizeSoundWordsForImagePrompt('The attic remains still and silent and undisturbed.');
  assert(
    needleClicks.includes('snaps visibly') &&
      !needleClicks.includes('snapping visibly') &&
      latchClicked.includes('snapped visibly') &&
      squareSilence.includes('stillness of the empty square') &&
      !squareSilence.includes('dust hanging still') &&
      !silentFigure.includes('still and motionless,') &&
      !silentFigure.includes('silent') &&
      !stillSilentAnd.includes('still and motionless and'),
    nineAuditSuite,
    '24.3 Keeps click tense agreement, scopes dust-hanging-still to shop/clock context, and avoids awkward silent-adjective replacements',
    `clicks="${needleClicks}", clicked="${latchClicked}", silence="${squareSilence}", fig="${silentFigure}", stillAnd="${stillSilentAnd}"`
  );

  // 24.4 Banned-vocab scrub, hand lock hygiene, pose-neutral "and hold", lighting strip, and color accent guards
  const customScrubBible: StoryBible = {
    ...carMissingBibleDraft,
    styleVocabulary: { allowed: ['clean linework'], banned: ['vibrant', 'luminous'] },
  };
  const scrubbedPhrase = scrubBannedStyleVocabulary(
    'A younger, vibrant version stands nearby catching luminous amber light.',
    customScrubBible
  );
  const handLockCleaned = sanitizeHandsLockForCastMember(
    'A person, gloved hand with a smartphone, frost-covered fingers, screen illuminated',
    'A skier in a winter parka with gloved hands and frost-covered fingers'
  );
  const touristsPose = sanitizePoseNeutralLock('The tourists carry large backpacks and hold digital cameras', 16);
  const voidStripped = stripLightingFromLocationLock('Dark void with sharp angular light patterns');
  const cutoffTrimmed = stripTrailingCutoffFragment('Weathered jacket, contrasting.');
  const neutralCutoffTrimmed = stripTrailingCutoffFragment('Tall figure with calm eyes and a neutral.');
  const colorGuardBible = ensureImpliedPropsAndLocationElements(
    {
      ...carMissingBibleDraft,
      props: [
        {
          id: 'phone_prop',
          name: 'Smartphone',
          shortLock: 'Sleek metallic black smartphone',
          firstSceneIndex: 1,
        },
        {
          id: 'slab_prop',
          name: 'Stone Slab',
          shortLock: 'Dark heavy stone slab',
          firstSceneIndex: 1,
        },
        {
          id: 'coat_prop',
          name: 'Wool Coat',
          shortLock: 'Dark charcoal wool coat',
          firstSceneIndex: 1,
        },
      ],
      paletteAccents: [
        { element: 'Smartphone screen', colors: 'blue' },
        { element: 'Stone Slab', colors: 'gray' },
        { element: 'Wool Coat', colors: 'gray' },
      ],
    },
    [{ index: 1, narratorLine: 'Check the smartphone beside the stone slab and wool coat.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Check the smartphone beside the stone slab and wool coat.', estimatedSeconds: 3 }] }]
  );
  const phoneShort = colorGuardBible.props?.find((p) => p.id === 'phone_prop')?.shortLock || '';
  const slabShort = colorGuardBible.props?.find((p) => p.id === 'slab_prop')?.shortLock || '';
  const coatShort = colorGuardBible.props?.find((p) => p.id === 'coat_prop')?.shortLock || '';
  assert(
    !scrubbedPhrase.includes('clean surface detail') &&
      scrubbedPhrase.includes('younger version') &&
      scrubbedPhrase.includes('catching amber light') &&
      handLockCleaned !== 'A person, gloved' &&
      handLockCleaned.includes('gloved hand') &&
      !/smartphone|screen/i.test(handLockCleaned) &&
      !/\band\s+with\b/i.test(touristsPose) &&
      !/\blight\s+patterns?\b/i.test(voidStripped) &&
      !/contrasting/i.test(cutoffTrimmed) &&
      !/and\s+a\s+neutral/i.test(neutralCutoffTrimmed) &&
      !/^blue\b/i.test(phoneShort) &&
      !/^gray\s+dark\b/i.test(slabShort) &&
      !/^gray\b/i.test(coatShort),
    nineAuditSuite,
    '24.4 Scrubs single-word banned adjectives without noun-phrase splice, preserves gloved hand lock, removes and-with/light-patterns/cutoffs, and guards sub-part and shade color prefixes',
    `scrub="${scrubbedPhrase}", hand="${handLockCleaned}", pose="${touristsPose}", void="${voidStripped}", phone="${phoneShort}", slab="${slabShort}", coat="${coatShort}"`
  );

  // 24.5 Beat validation: shot-label leak, mid-body style tags, lowercase placement, grammar repairs, lighting cap, event horizon exemption, conflicting expression drop
  const auditBible: StoryBible = {
    ...carMissingBibleDraft,
    styleFamily: classifyVisualStyleFamily('1970s Polaroid instant film, soft warm grain'),
    worldStyle: '1970s Polaroid instant film, soft warm grain',
    styleTag: '1970s Polaroid instant film, soft warm grain',
    cast: [
      {
        id: 'protag',
        name: 'Protagonist',
        role: 'Protagonist',
        visualLock: 'Woman in tweed coat, steady expression',
        shortLock: 'Woman in tweed coat, steady expression',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'radio',
        name: 'Vintage Radio',
        shortLock: 'walnut casing with glowing amber dial',
        firstSceneIndex: 1,
        stateVariants: [{ state: 'hidden', lock: 'completely hidden beneath heavy plaid wool blanket' }],
      },
    ],
    locations: [
      {
        id: 'hall',
        name: 'Apartment Hallway',
        visualLock: 'narrow wallpapered corridor with wooden doors and patterned runner',
        locationType: 'interior',
      },
    ],
  };
  const cleanupBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'hall',
      lighting: 'electric blue light from screen, harsh ambient blizzard glare, diffused blizzard glare',
      castIds: ['protag'],
      visibleIds: ['protag'],
      imagePrompt:
        'Extreme Close-Up the skier raises a phone, Midground center, Protagonist, The protagonist stands-hall with a friendly smile, aiming The Legend past the shadow that dominates the surrounded walls, in 1970s Polaroid instant film aesthetic, clay, Exact framing near the event horizon.',
    },
    { beatIndex: 1, textSpan: 'Offer a friendly smile.', estimatedSeconds: 3 },
    auditBible,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'Offer a friendly smile.',
      fullNarration: 'Offer a friendly smile.',
      yearStampEnabled: false,
    }
  );
  const cleanupBodyOnly = cleanupBeat.imagePrompt.split(/\bDetails:\s*/i)[0] || '';
  const cleanupDetailsOnly = (cleanupBeat.imagePrompt.split(/\bDetails:\s*/i)[1] || '').split('1970s Polaroid')[0] || '';
  const coveredRadioBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'hall',
      lighting: 'dim warm bedside lamplight',
      castIds: ['protag'],
      visibleIds: ['protag', 'radio'],
      imagePrompt: 'Protagonist stands beside the nightstand where a heavy plaid wool blanket is draped over the radio.',
    },
    { beatIndex: 1, textSpan: 'Throw a blanket over the radio.', estimatedSeconds: 3 },
    auditBible,
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'Throw a blanket over the radio.',
      fullNarration: 'Throw a blanket over the radio.',
      yearStampEnabled: false,
    }
  );
  const tripleLightCapped = formatLightSuffix(
    'electric blue light from screen, harsh ambient blizzard glare, diffused blizzard glare'
  );
  assert(
    !/Extreme Close-Up the/i.test(cleanupBodyOnly) &&
      !cleanupBodyOnly.includes('Midground center') &&
      cleanupBodyOnly.includes('midground center') &&
      !cleanupBodyOnly.includes('stands-hall') &&
      !cleanupBodyOnly.includes('dominates the surrounded') &&
      !cleanupBodyOnly.includes('aiming The Legend') &&
      !cleanupBodyOnly.includes('Protagonist, The protagonist') &&
      !/1970s Polaroid instant film aesthetic/i.test(cleanupBodyOnly) &&
      !cleanupBodyOnly.includes('clay, Exact') &&
      !/steady expression/i.test(cleanupDetailsOnly) &&
      !/Close-Up label conflicts/i.test(cleanupBeat.flaggedIssue || '') &&
      tripleLightCapped.split(',').length === 2 &&
      /hidden beneath/i.test(coveredRadioBeat.imagePrompt),
    nineAuditSuite,
    '24.5 Strips body shot/style/clay leaks, lowercases placement, fixes grammar slips, caps chained light at 2, exempts event horizon, drops conflicting expression, and selects hidden prop variant',
    `body="${cleanupBodyOnly.slice(0, 260)}", det="${cleanupDetailsOnly.slice(0, 120)}", flag="${cleanupBeat.flaggedIssue || ''}", light="${tripleLightCapped}", radio="${coveredRadioBeat.imagePrompt.slice(-180)}"`
  );

  // 24.6 Auditor: plural interior nouns, "light from/bulb" not duplicate_action_run, short time span clock proxy, covered-prop persistence
  const curtainsValid = !hasMalformedLockFragment(
    'Small bedroom with a wooden nightstand, floral patterned wallpaper, curtains'
  );
  const radioScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Wait five minutes beside the clock, then drape a heavy blanket over the radio.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Wait five minutes beside the clock,',
          estimatedSeconds: 3,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'hall',
          lighting: 'dim warm bedside lamplight',
          castIds: ['protag'],
          visibleIds: ['protag', 'radio'],
          imagePrompt:
            'Medium Shot, eye-level, Inside Apartment Hallway under dim warm bedside lamplight, midground left, facing right, Soft light from the ceiling light bulb illuminates Protagonist watching the bedside clock dial while draping a heavy plaid wool blanket draped over the radio. Details: Protagonist: Woman in tweed coat. Vintage Radio: completely hidden beneath heavy plaid wool blanket. 1970s Polaroid instant film, soft warm grain. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'then drape a heavy blanket over the radio.',
          estimatedSeconds: 3,
          shotType: 'Close-Up',
          cameraAngle: 'high-angle',
          view: 'interior',
          locationId: 'hall',
          lighting: 'dim warm bedside lamplight',
          castIds: ['protag'],
          visibleIds: ['protag', 'radio'],
          imagePrompt:
            'Close-Up, high-angle, Inside Apartment Hallway under dim warm bedside lamplight, midground right, facing forward, Pale morning light from the window light bulb glints off the radio dial beside the folded blanket. Details: Vintage Radio: walnut casing with glowing amber dial. 1970s Polaroid instant film, soft warm grain. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const radioIssues = validateContinuityAndLedger(radioScenes, auditBible, 'image', { yearStampEnabled: false });
  const noLightDupRun = !radioIssues.some(
    (i) => i.code === 'duplicate_action_run' && /light\s+(?:from|bulb|the)/i.test(i.message)
  );
  const noMissingFiveMin = !radioIssues.some((i) => i.code === 'missing_quantity_proxy');
  const flaggedCoveredGlint = radioIssues.some(
    (i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'state_variant_mismatch'
  );
  assert(
    curtainsValid && noLightDupRun && noMissingFiveMin && flaggedCoveredGlint,
    nineAuditSuite,
    '24.6 Accepts trailing curtains noun, ignores non-verb "light from/bulb" duplicate runs, accepts clock proxy for "five minutes", and flags covered-prop glint/lock regression',
    `curtains=${curtainsValid}, noLightDup=${noLightDupRun}, noQty=${noMissingFiveMin}, coveredFlag=${flaggedCoveredGlint}`
  );

  // 24.7 Beat splitting compound nouns, <number> <unit>, and comma-wrapping penalty with lossless join
  const splitLegend = splitSentenceIntoPhraseBeats('If a local urban legend approaches you in the fog, stay calm.');
  const splitMirror = splitSentenceIntoPhraseBeats(
    'If your reflection moves a split second slower for five minutes, do not cross the event horizon.'
  );
  const splitDawn = splitSentenceIntoPhraseBeats('When the sun rises, the radio quietly stops broadcasting.');
  const hasNoSplitCompound = (chunks: string[], a: string, b: string) =>
    !chunks.some(
      (c, i) =>
        i + 1 < chunks.length &&
        new RegExp(`\\b${a}\\s*$`, 'i').test(c) &&
        new RegExp(`^\\s*${b}\\b`, 'i').test(chunks[i + 1])
    );
  let auditSplitsJoinClean = true;
  try {
    assertSceneBeatsJoinToNarration(
      'If a local urban legend approaches you in the fog, stay calm.',
      splitLegend.map((textSpan, i) => ({ beatIndex: i + 1, textSpan }))
    );
    assertSceneBeatsJoinToNarration(
      'If your reflection moves a split second slower for five minutes, do not cross the event horizon.',
      splitMirror.map((textSpan, i) => ({ beatIndex: i + 1, textSpan }))
    );
    assertSceneBeatsJoinToNarration(
      'When the sun rises, the radio quietly stops broadcasting.',
      splitDawn.map((textSpan, i) => ({ beatIndex: i + 1, textSpan }))
    );
  } catch {
    auditSplitsJoinClean = false;
  }
  assert(
    hasNoSplitCompound(splitLegend, 'urban', 'legend') &&
      hasNoSplitCompound(splitMirror, 'split', 'second') &&
      hasNoSplitCompound(splitMirror, 'five', 'minutes') &&
      hasNoSplitCompound(splitMirror, 'event', 'horizon') &&
      !splitDawn.some((c) => /^the\s+sun\s+rises,\s*the\s+radio$/i.test(c.trim())) &&
      auditSplitsJoinClean,
    nineAuditSuite,
    '24.7 Keeps compound nouns and quantity units intact, avoids wrapping short comma clauses awkwardly, and preserves lossless joins',
    `legend=${JSON.stringify(splitLegend)}, mirror=${JSON.stringify(splitMirror)}, dawn=${JSON.stringify(splitDawn)}, joins=${auditSplitsJoinClean}`
  );

  // ============================================================================
  // 25. SIX-STORYBOARD AUDIT REGRESSIONS
  // ============================================================================
  const sixAuditSuite = '25. Six-Storyboard Audit Regressions';

  // 25.1 Destructive sound & mental-state sanitizers
  const alleyMelody = sanitizeSoundWordsForImagePrompt('The individual whistles an off-tune melody with no music in the neon alley.');
  const boxMelody = sanitizeSoundWordsForImagePrompt('Inside the antique clock shop, the music box melody stops with no music.');
  const listenPlural = sanitizeSoundWordsForImagePrompt('They listen intently to the heavy door.');
  const listenSingular = sanitizeSoundWordsForImagePrompt('He listens intently to the wall.');
  const silentDepths = sanitizeSoundWordsForImagePrompt('The submersible hangs inside silent depths below.');
  const walletDropSound = sanitizeSoundWordsForImagePrompt('He watches the sound of the wallet dropping onto concrete.');
  const humTickWhisper = sanitizeSoundWordsForImagePrompt('A humming vibration and rhythmic ticking echo as two agents whisper.');
  const signalGuard = sanitizeMentalStatesToVisibleCues('The patron is signaling the museum guard with one hand.');
  const goldFrameHi = sanitizeMentalStatesToVisibleCues('Warm oil lamplight catches gold frame highlights along the wall.');
  assert(
    !/brass\s+(?:comb|cylinder)/i.test(alleyMelody) &&
      /brass\s+(?:comb|cylinder)/i.test(boxMelody) &&
      /\bthey\s+tilt\s+heads\s+toward\s+the\s+heavy\s+door\b/i.test(listenPlural) &&
      /\bhe\s+tilts\s+head\s+toward\s+the\s+wall\b/i.test(listenSingular) &&
      /\bstill\s+depths\b/i.test(silentDepths) &&
      !/still\s+and\s+motionless\s+depths/i.test(silentDepths) &&
      /\bwatches\s+the\s+wallet\s+dropping\b/i.test(walletDropSound) &&
      /subtle\s+vibration/i.test(humTickWhisper) &&
      /pulsing/i.test(humTickWhisper) &&
      /parted\s+lips/i.test(humTickWhisper) &&
      detectSoundWordsInImagePrompt(humTickWhisper).length === 0 &&
      /\bgesturing\b/i.test(signalGuard) &&
      !/casting\s+glint\s+across/i.test(signalGuard) &&
      /\bgold\s+frame\s+highlights\b/i.test(goldFrameHi) &&
      detectMentalStateWords(goldFrameHi).length === 0,
    sixAuditSuite,
    '25.1 Scopes brass-comb-teeth melody rules to shop/clock, fixes listen agreement, silent depths, sound-of-dropping, hum/tick/whisper, signaling, and gold frame highlights',
    `alley="${alleyMelody}", listenPl="${listenPlural}", depths="${silentDepths}", drop="${walletDropSound}", sig="${signalGuard}", gold="${goldFrameHi}"`
  );

  // 25.2 Lighting suffix & canonical field order tail stripping + placement-dangling fix
  const glareFmt = formatLightSuffix('intense magenta neon glare from above');
  const truncCastFmt = formatLightSuffix('harsh directional light, casting sharp');
  const overlapLightFmt = formatLightSuffix(
    'harsh, cold directional light from deep space starfield, cold directional light from deep space'
  );
  const sixSpaceBible: StoryBible = {
    worldStyle: 'Retro VHS sci-fi photography',
    styleFamily: classifyVisualStyleFamily('Retro VHS sci-fi photography'),
    styleTag: 'Retro VHS sci-fi film grain.',
    colorPalette: 'Deep indigo void and stark white suit',
    lighting: 'harsh, cold directional light from deep space starfield',
    cast: [
      {
        id: 'astronaut',
        name: 'The Astronaut',
        visualLock: 'Bulky white space suit with glass helmet visor',
        shortLock: 'Bulky white space suit, glass helmet visor',
        role: 'protagonist',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'deep_space',
        name: 'Deep Space',
        locationType: 'exterior',
        visualLock: 'Infinite black cosmic void studded with distant sharp pinprick stars',
        fixedElements: ['starfield'],
      },
      {
        id: 'boardroom',
        name: 'Boardroom',
        locationType: 'interior',
        visualLock: 'Sleek modern glass conference room with long polished mahogany table',
        fixedElements: ['mahogany table', 'glass windows'],
      },
    ],
    props: [],
    whereabouts: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const canonBoardroom = enforceCanonicalFieldOrder(
    'Inside Boardroom under harsh, cold window lighting, directional window light from the side, casting sharp, midground center, facing forward, from the side, The agent stands rigid in the lips pursed tight in a whistle.',
    sixSpaceBible.locations[1],
    'interior',
    'harsh, cold window lighting',
    sixSpaceBible
  );
  assert(
    !/glare\s+from\s+above\s+light/i.test(glareFmt) &&
      /glare\s+from\s+above/i.test(glareFmt) &&
      !/casting\s+sharp/i.test(truncCastFmt) &&
      (overlapLightFmt.match(/directional\s+light/gi) || []).length === 1 &&
      !/,\s*from\s+the\s+side\s*,/i.test(canonBoardroom) &&
      !/casting\s+sharp/i.test(canonBoardroom) &&
      !/stands\s+rigid\s+in\s+the\s+lips/i.test(canonBoardroom) &&
      /stands\s+rigid,\s+lips\s+pursed/i.test(canonBoardroom),
    sixAuditSuite,
    '25.2 Prevents glare-light suffix, strips truncated casting-sharp and overlapping light tails, and fixes stands-rigid-in-the-lips splice',
    `glare="${glareFmt}", trunc="${truncCastFmt}", overlap="${overlapLightFmt}", canon="${canonBoardroom}"`
  );

  // 25.3 Monochrome charcoal detection, color stripping, and lock/fixedElements hygiene
  const charcoalBible = {
    worldStyle: 'Expressive charcoal sketch illustration',
    colorPalette: 'Black, white, and varying shades of gray',
    styleTag: 'High-contrast charcoal sketch on toothy paper.',
    paletteAccents: [],
  };
  const watercolorCharcoal = {
    worldStyle: 'Charcoal and gold watercolor wash',
    colorPalette: 'Warm sepia, brown, and golden tones',
    styleTag: 'Warm watercolor wash.',
  };
  const walletMono = stripUndeclaredColorsInMonochrome('Holds a brown leather wallet with a brown leather strap.', charcoalBible);
  const locNoContrast = stripLightingFromLocationLock('Narrow metal corridor with riveted steel walls, high-contrast', 15);
  const lockNoGaze = sanitizePoseNeutralLock('Tall woman wearing dark wool trench coat, gaze', 15);
  const dedupSuit = deduplicateLockClauses('Bulky white space suit, pressure suit, dark gloves, tan trench coat, long worn trench coat');
  const enrichedFixedBible = ensureImpliedPropsAndLocationElements(
    {
      ...sixSpaceBible,
      locations: [
        {
          id: 'sub',
          name: 'Submersible Interior',
          locationType: 'interior',
          visualLock: 'Cramped riveted steel hull with a central console panel and thick viewport glass',
          fixedElements: ['central console panel', 'console', 'viewport glass'],
        },
      ],
    },
    [{ index: 1, narratorLine: 'You sit inside the cramped submersible staring at the viewport.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'You sit inside the cramped submersible staring at the viewport.', estimatedSeconds: 3 }] }]
  );
  const subFixed = enrichedFixedBible.locations.find((l) => l.id === 'sub')?.fixedElements || [];
  assert(
    isMonochromeWorldStyle(charcoalBible) &&
      !isMonochromeWorldStyle(watercolorCharcoal) &&
      !/\bbrown\b/i.test(walletMono) &&
      /leather\s+wallet/i.test(walletMono) &&
      /with\s+a\s+leather\s+strap/i.test(walletMono) &&
      !/high[-\s]?contrast/i.test(locNoContrast) &&
      !/\bgaze\b/i.test(lockNoGaze) &&
      !/,\s*pressure\s+suit/i.test(dedupSuit) &&
      (dedupSuit.match(/trench\s+coat/gi) || []).length === 1 &&
      subFixed.includes('central console panel') &&
      !subFixed.includes('console'),
    sixAuditSuite,
    '25.3 Detects monochrome charcoal styles safely, preserves preposition+noun after color strip, drops high-contrast/bare gaze, deduplicates suit/coat and substring fixedElements',
    `wallet="${walletMono}", loc="${locNoContrast}", gaze="${lockNoGaze}", suit="${dedupSuit}", fixed=${JSON.stringify(subFixed)}`
  );

  // 25.4 Malformed lock allowlists & deduplicated issue logging
  const validLockNouns =
    !hasMalformedLockFragment('Dark tailored charcoal suit, white dress shirt, earpieces') &&
    !hasMalformedLockFragment('Small tiled kitchen with metal sink, worn wooden counter') &&
    !hasMalformedLockFragment('Small tiled kitchen with metal sink, counter') &&
    !hasMalformedLockFragment('Tailored navy blazer, silver watch, cufflinks, badge') &&
    hasMalformedLockFragment('Tall figure wearing dark coat, gaze') &&
    hasMalformedLockFragment('Short cropped hair, expression');
  const dupLockIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'The agent stands inside the quiet boardroom.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The agent stands inside the quiet boardroom.',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'boardroom',
            castIds: ['astronaut'],
            visibleIds: ['astronaut'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Boardroom under harsh, cold window lighting, midground left, facing forward, The Astronaut stands beside the long polished mahogany table gripping a brass chair rail while crisp daylight slants across clear glass windows. Details: The Astronaut: Bulky white space suit, gaze. Boardroom: Sleek modern glass conference room with long polished mahogany table. Retro VHS sci-fi film grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    sixSpaceBible,
    'image'
  );
  const malformedCount = dupLockIssues.filter((i) => i.code === 'broken_lock_or_sentence').length;
  assert(
    validLockNouns && malformedCount === 1,
    sixAuditSuite,
    '25.4 Allows earpieces/counter/watch/cufflinks/badge in locks, rejects bare trailing gaze/expression, and logs broken_lock_or_sentence only once per beat',
    `validNouns=${validLockNouns}, malformedCount=${malformedCount}`
  );

  // 25.5 Auditor false positives: whereabouts, persistent state synonyms/timing, no "bears", and prop-token reveal
  const frostBible: StoryBible = {
    ...sixSpaceBible,
    locations: [
      ...sixSpaceBible.locations,
      {
        id: 'kitchen',
        name: 'Home Kitchen',
        locationType: 'interior',
        visualLock: 'Dim cramped apartment kitchen with tiled walls and metal sink',
      },
      {
        id: 'street',
        name: 'City Street',
        locationType: 'exterior',
        visualLock: 'Rain-slicked empty city sidewalk lined with brick storefronts',
      },
    ],
    props: [
      {
        id: 'helmet_glass',
        name: 'Helmet Glass',
        shortLock: 'Curved clear glass helmet visor with metal locking rim',
        firstSceneIndex: 1,
      },
    ],
    whereabouts: [
      { sceneIndex: 1, castId: 'astronaut', place: 'Deep Space', insideOutside: 'outside', suited: 'suited' },
      { sceneIndex: 2, castId: 'astronaut', place: 'Home Kitchen', insideOutside: 'inside', suited: 'unsuited' },
      { sceneIndex: 3, castId: 'astronaut', place: 'Home Kitchen', insideOutside: 'inside', suited: 'unsuited' },
    ],
    stateTimeline: [
      {
        castId: 'astronaut',
        fromSceneIndex: 1,
        condition: 'visor frosted over',
        visibleMarkers: ['white ice crystals on visor'],
      },
    ],
  };
  const compiledPreFrost = compileBeatFromSlots(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'deep_space',
      castIds: ['astronaut'],
      visibleIds: ['astronaut'],
      lighting: 'harsh, cold directional light from deep space starfield',
      subjectPlacement: 'midground left, facing forward',
      physicalAction: 'The Astronaut drifts calmly beside the dark station hull holding a braided tether line.',
      beatCue: 'Distant stars glint across the clear curved glass helmet.',
    },
    { beatIndex: 1, textSpan: 'As the temperature plunges around you,', estimatedSeconds: 3 },
    frostBible,
    undefined,
    {
      sceneIndex: 1,
      sceneNarration: 'As the temperature plunges around you, your visor frosts over completely.',
      format: 'short',
      generationMode: 'image',
      isI2V: false,
    }
  );
  const compiledPostFrost = compileBeatFromSlots(
    {
      shotType: 'Close-Up',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'deep_space',
      castIds: ['astronaut'],
      visibleIds: ['astronaut', 'helmet_glass'],
      focusId: 'helmet_glass',
      lighting: 'harsh, cold directional light from deep space starfield',
      subjectPlacement: 'foreground center, facing left',
      physicalAction: 'The Astronaut drifts slowly while gripping the gloved strap across the chest pack.',
      beatCue: 'Cold starlight rakes sharply across the curved shoulder joint.',
    },
    { beatIndex: 2, textSpan: 'your visor frosts over completely.', estimatedSeconds: 3 },
    frostBible,
    undefined,
    {
      sceneIndex: 1,
      sceneNarration: 'As the temperature plunges around you, your visor frosts over completely.',
      format: 'short',
      generationMode: 'image',
      isI2V: false,
    }
  );
  const fpIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'As the temperature plunges around you, your visor frosts over completely.',
        estimatedSeconds: 6,
        beats: [
          compiledPreFrost,
          {
            ...compiledPostFrost,
            imagePrompt:
              'Close-Up, high-angle, At Deep Space under harsh, cold directional light from deep space starfield, foreground center, facing left, The Astronaut drifts slowly with the glass helmet completely covered in dense white ice crystals as crisp starlight catches the frozen rim. Details: The Astronaut: Bulky white space suit, glass helmet visor. Helmet Glass: Curved clear glass helmet visor with metal locking rim. Retro VHS sci-fi film grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Throw the wallet away and do not return to your home.',
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Throw the wallet away',
            estimatedSeconds: 2.5,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'kitchen',
            castIds: ['astronaut'],
            visibleIds: ['astronaut'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Home Kitchen under dim overhead bulb, midground left, facing right, The Astronaut drops a worn leather wallet into a metal trash bin beside tiled walls with dense white ice crystals on the visor. Details: The Astronaut: Bulky white space suit, glass helmet visor. Home Kitchen: Dim cramped apartment kitchen with tiled walls and metal sink. Retro VHS sci-fi film grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'and do not return to your home.',
            estimatedSeconds: 2.5,
            shotType: 'Wide Shot',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'street',
            castIds: ['astronaut'],
            visibleIds: ['astronaut'],
            imagePrompt:
              'Wide Shot, high-angle, At City Street under cold moonlight, background center, facing away, The Astronaut strides rapidly down the rain-slicked sidewalk away from the closed apartment door with dense white ice crystals on the visor. Details: The Astronaut: Bulky white space suit, glass helmet visor. City Street: Rain-slicked empty city sidewalk lined with brick storefronts. Retro VHS sci-fi film grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 3,
        narratorLine: 'Stay seated quietly at the table.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Stay seated quietly at the table.',
            estimatedSeconds: 3,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'street',
            castIds: ['astronaut'],
            visibleIds: ['astronaut'],
            imagePrompt:
              'Wide Shot, eye-level, At City Street under cold moonlight, midground right, facing forward, The Astronaut stands motionless along the empty brick sidewalk beneath darkened apartment shutters with dense white ice crystals on the visor. Details: The Astronaut: Bulky white space suit, glass helmet visor. City Street: Rain-slicked empty city sidewalk lined with brick storefronts. Retro VHS sci-fi film grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    frostBible,
    'image'
  );
  const s1StateErr = fpIssues.some((i) => i.sceneIndex === 1 && i.code === 'missing_persistent_state');
  const s1PropSetupErr = fpIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'missing_prop_setup');
  const s2WhereaboutsErr = fpIssues.some((i) => i.sceneIndex === 2 && i.code === 'whereabouts_mismatch');
  const s3Whereabouts = fpIssues.find((i) => i.sceneIndex === 3 && i.code === 'whereabouts_mismatch');
  assert(
    !/white\s+ice\s+crystals/i.test(compiledPreFrost.imagePrompt) &&
      !/\bbears\b/i.test(compiledPostFrost.imagePrompt) &&
      /white\s+ice\s+crystals/i.test(compiledPostFrost.imagePrompt) &&
      !s1StateErr &&
      !s1PropSetupErr &&
      !s2WhereaboutsErr &&
      Boolean(s3Whereabouts && /\boutdoors\b/i.test(s3Whereabouts.message) && !/\bcraft\b/i.test(s3Whereabouts.message)),
    sixAuditSuite,
    '25.5 Defers same-scene frost injection, drops awkward "bears", matches visor/helmet state synonyms, matches reversed prop tokens, honors "do not return to your home", and reports outdoors instead of craft',
    `s1State=${s1StateErr}, s1Prop=${s1PropSetupErr}, s2Wb=${s2WhereaboutsErr}, s3Wb="${s3Whereabouts?.message || ''}"`
  );

  // 25.6 Framing contradictions, style-leak scrubbing, negative phrasing, extractVerbObjectPair adjectives, and cross-beat duplicate body check
  const noirBible: StoryBible = {
    ...sixSpaceBible,
    worldStyle: 'Photorealistic neon noir with deep shadows',
    styleFamily: classifyVisualStyleFamily('Photorealistic neon noir'),
    styleTag: 'Photorealistic neon noir with deep shadows.',
    cast: [
      {
        id: 'ind',
        name: 'The Individual',
        visualLock: 'Short cropped hair, dark trench coat, neutral facial expression',
        shortLock: 'Short cropped hair, dark trench coat, neutral facial expression',
        role: 'protagonist',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'alley',
        name: 'Neon Alleyway',
        locationType: 'exterior',
        visualLock: 'Narrow urban alleyway with slick asphalt and damp brick walls',
      },
    ],
  };
  const cleanedBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'alley',
      castIds: ['ind'],
      visibleIds: ['ind'],
      lighting: 'cyan neon glow',
      imagePrompt:
        'At Neon Alleyway under cyan neon glow, foreground right, facing forward, The Individual stands without panic with pursed lips as the detached shadow ripple widens across wet asphalt, rich oil painting textures, visceral, messy charcoal lines, cool desaturated color palette, Cyan light flickers across brick, eye-level, centered, gazing left.',
    },
    { beatIndex: 1, textSpan: 'Stand calm and purse your lips.', estimatedSeconds: 3 },
    noirBible,
    { sceneIndex: 1, format: 'short', generationMode: 'image', isI2V: false }
  );
  const crossDupIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'Stand still and hold the photograph.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Stand still and hold the photograph.',
            estimatedSeconds: 3,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'low-angle',
            view: 'exterior',
            locationId: 'alley',
            castIds: ['ind'],
            visibleIds: ['ind'],
            imagePrompt:
              'Extreme Close-Up, low-angle, At Neon Alleyway under cyan neon glow, foreground left, gazing slightly downward, The Individual wears wet leather boots while pursed lips quiver and hands hold the cursed glossy photograph as the detached shadow silhouette ripples against the slick asphalt finally dissolving into the boot soles. Details: The Individual: Short cropped hair, dark trench coat. Neon Alleyway: Narrow urban alleyway with slick asphalt and damp brick walls. Photorealistic neon noir with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'Look closer at the photograph.',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'alley',
            castIds: ['ind'],
            visibleIds: ['ind'],
            imagePrompt:
              'Close-Up, high-angle, At Neon Alleyway under cyan neon glow, midground right, facing forward, Fingers hold the cursed glossy photograph near a damp brick corner while faint rain droplets bead across the smooth paper border. Details: The Individual: Short cropped hair, dark trench coat. Neon Alleyway: Narrow urban alleyway with slick asphalt and damp brick walls. Photorealistic neon noir with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'The shadow merges back into your feet.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The shadow merges back into your feet.',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'over-the-shoulder',
            view: 'exterior',
            locationId: 'alley',
            castIds: ['ind'],
            visibleIds: ['ind'],
            imagePrompt:
              'Close-Up, over-the-shoulder, At Neon Alleyway under cyan neon glow, foreground right, facing forward, The Individual stands motionless as the detached shadow silhouette ripples against the slick asphalt finally dissolving into the boot soles beneath wet neon reflections. Details: The Individual: Short cropped hair, dark trench coat. Neon Alleyway: Narrow urban alleyway with slick asphalt and damp brick walls. Photorealistic neon noir with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    noirBible,
    'image'
  );
  const ecuBootsLipsBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'alley',
      castIds: ['ind'],
      visibleIds: ['ind'],
      lighting: 'cyan neon glow',
      imagePrompt:
        'At Neon Alleyway under cyan neon glow, foreground left, facing forward, The Individual wears wet leather boots while quivering lips purse tightly against the damp night air.',
    },
    { beatIndex: 1, textSpan: 'Hold steady.', estimatedSeconds: 2 },
    noirBible,
    { sceneIndex: 1, format: 'short', generationMode: 'image', isI2V: false }
  );
  const lowSlightlyDownBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      view: 'exterior',
      locationId: 'alley',
      castIds: ['ind'],
      visibleIds: ['ind'],
      lighting: 'cyan neon glow',
      imagePrompt:
        'At Neon Alleyway under cyan neon glow, midground center, gazing slightly downward, The Individual stands beside a damp brick wall gripping the dark trench coat collar.',
    },
    { beatIndex: 2, textSpan: 'Watch the floor.', estimatedSeconds: 2 },
    noirBible,
    { sceneIndex: 1, format: 'short', generationMode: 'image', isI2V: false }
  );
  const voDup = crossDupIssues.find((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'duplicate_action_run');
  const crossDup = crossDupIssues.find((i) => i.sceneIndex === 2 && i.beatIndex === 1 && i.code === 'duplicate_action_run');
  assert(
    !/without\s+panic/i.test(cleanedBeat.imagePrompt) &&
      /with\s+calm\s+composure/i.test(cleanedBeat.imagePrompt) &&
      /shadow\s+ripples/i.test(cleanedBeat.imagePrompt) &&
      !/rich\s+oil\s+painting\s+textures|messy\s+charcoal\s+lines|cool\s+desaturated\s+color\s+palette/i.test(cleanedBeat.imagePrompt) &&
      !/eye-level,\s*centered,\s*gazing\s+left/i.test(cleanedBeat.imagePrompt) &&
      !/neutral\s+facial\s+expression/i.test(cleanedBeat.imagePrompt) &&
      /Extreme Close-Up label conflicts/i.test(ecuBootsLipsBeat.flaggedIssue || '') &&
      /Low-angle camera conflicts/i.test(lowSlightlyDownBeat.flaggedIssue || '') &&
      Boolean(voDup && /hold\s+photograph/i.test(voDup.message) && !/hold\s+cursed/i.test(voDup.message)) &&
      Boolean(crossDup && /Scene\s+1\s+Beat\s+1/i.test(crossDup.message)),
    sixAuditSuite,
    '25.6 Scrubs style leaks/negative phrasing/conflicting expression/shadow ripple, flags boots+lips ECU and gazing slightly downward low-angle, skips adjectives in hold-photograph dup, and catches cross-beat verbatim copy',
    `ecu="${ecuBootsLipsBeat.flaggedIssue || ''}", low="${lowSlightlyDownBeat.flaggedIssue || ''}", vo="${voDup?.message || ''}", cross="${crossDup?.message || ''}"`
  );

  // 25.7 Beat splitting: instead of, compound nouns, stranded because/they, and empty lead-in attachment
  const sInstead = 'Remain seated inside the cabin instead of opening the door seal.';
  const sBecause = 'Keep your eyes on the helmet glass because the memory parasite watches your leather wallet.';
  const sLeadIn = 'If you find yourself floating alone in deep space, stay calm and inspect your space suit.';
  const cInstead = splitSentenceIntoPhraseBeats(sInstead);
  const cBecause = splitSentenceIntoPhraseBeats(sBecause);
  const cLeadIn = splitSentenceIntoPhraseBeats(sLeadIn);
  const noTrailingBad = (chunks: string[], re: RegExp) =>
    chunks.slice(0, -1).every((c) => !re.test(c.trim()));
  let sixSplitsJoinClean = true;
  try {
    assertSceneBeatsJoinToNarration(sInstead, cInstead.map((textSpan, i) => ({ beatIndex: i + 1, textSpan })));
    assertSceneBeatsJoinToNarration(sBecause, cBecause.map((textSpan, i) => ({ beatIndex: i + 1, textSpan })));
    assertSceneBeatsJoinToNarration(sLeadIn, cLeadIn.map((textSpan, i) => ({ beatIndex: i + 1, textSpan })));
  } catch {
    sixSplitsJoinClean = false;
  }
  assert(
    hasNoSplitCompound(cInstead, 'instead', 'of') &&
      hasNoSplitCompound(cInstead, 'door', 'seal') &&
      hasNoSplitCompound(cBecause, 'helmet', 'glass') &&
      hasNoSplitCompound(cBecause, 'memory', 'parasite') &&
      hasNoSplitCompound(cBecause, 'leather', 'wallet') &&
      noTrailingBad(cBecause, /\b(?:because|although|unless|they|we)\s*$/i) &&
      cLeadIn[0].trim().toLowerCase() !== 'if you find yourself' &&
      sixSplitsJoinClean,
    sixAuditSuite,
    '25.7 Keeps instead-of and compound nouns intact, avoids trailing because/they, attaches empty "If you find yourself" lead-in, and preserves lossless joins',
    `instead=${JSON.stringify(cInstead)}, because=${JSON.stringify(cBecause)}, leadIn=${JSON.stringify(cLeadIn)}, joins=${sixSplitsJoinClean}`
  );

  // ============================================================================
  // SECTION 26: ROUND 8 SIX-STORYBOARD AUDIT REGRESSIONS (P1-P4)
  // ============================================================================
  const r8Suite = '26. Round 8 Audit Regressions';

  // 26.1 Palette accent swatch guard (no stadium_turf turf / uniforms uniform), spotlight suffix, bare color lighting
  const r8BandBible: StoryBible = {
    era: 'Contemporary',
    styleFamily: 'photoreal',
    worldStyle: 'High-contrast sports photorealism',
    styleTag: 'Photorealistic motion blur, vibrant field textures',
    colorPalette: 'Scarlet, gold, vibrant green, clean white',
    paletteAccents: [
      { element: 'stadium_turf', colors: 'vibrant green' },
      { element: 'uniforms', colors: 'scarlet and gold' },
    ],
    lighting: 'Intense overhead sunlight casting sharp high-contrast shadows',
    cast: [
      {
        id: 'spec',
        name: 'Confused Spectator',
        role: 'Accidental Marcher',
        visualLock: 'Protagonist wears a casual navy blue zip-up hoodie, dark denim jeans, startled expression',
        shortLock: 'Navy blue zip-up hoodie, dark denim jeans, startled expression',
        firstSceneIndex: 1,
      },
      {
        id: 'gardener',
        name: 'Gardener',
        role: 'Protagonist',
        visualLock: 'The gardener wears a simple linen apron over a button-down shirt',
        shortLock: 'stitched Gardener wears linen apron, button-down shirt',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'field',
        name: 'Stadium Field',
        locationType: 'exterior',
        visualLock: 'Expansive green grass turf with white yard lines',
        fixedElements: ['grass turf', 'yard lines'],
      },
    ],
    props: [],
    motifs: [],
    events: [],
    whereabouts: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const r8BandBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'field',
      castIds: ['spec'],
      visibleIds: ['spec'],
      lighting: 'warm yellow sunlight',
      imagePrompt:
        'At Stadium Field under warm yellow sunlight, Right-foreground, facing forward, Confused Spectator marches with a confident posture across the vibrant green turf while sharp shadows fall across the scarlet and gold uniform of a musician beside the white yard lines.',
    },
    { beatIndex: 1, textSpan: 'Match the rhythm.', estimatedSeconds: 2 },
    r8BandBible,
    { sceneIndex: 1, format: 'short', generationMode: 'image', isI2V: false }
  );
  const r8SpotSuffix = formatLightSuffix('dramatic overhead spotlight focused on the center table');
  const r8BareColorSuffix = formatLightSuffix('soft moonlight blue and glowing neon green');
  const r8StitchedGhibli = rebuildCastLockWithTraits(
    'stitched Gardener wears linen apron, button-down shirt',
    'The gardener wears a simple linen apron over a button-down shirt',
    14,
    'Ghibli inspired magical realism with lush painterly textures'
  );
  const r8StitchedFelt = rebuildCastLockWithTraits(
    'stitched Gardener wears linen apron',
    'stitched felt gardener wears linen apron',
    14,
    'Stop-motion hand-stitched felt puppet diorama'
  );
  const r8HueOxymoron = neutralizeForbiddenSceneHues(
    'Vibrant hot pink holographic billboards glow with hot pink and purple light.',
    { sceneIndex: 1, palette: 'cold blue, purple', lightHue: 'cold blue moonlight', forbiddenHues: ['hot pink', 'blue'] }
  );
  assert(
    !/stadium_turf|uniforms\s+uniform/i.test(r8BandBeat.imagePrompt) &&
      /across\s+the\s+vibrant\s+green\s+turf/i.test(r8BandBeat.imagePrompt) &&
      /across\s+the\s+scarlet\s+and\s+gold\s+uniform/i.test(r8BandBeat.imagePrompt) &&
      /foreground\s+right/i.test(r8BandBeat.imagePrompt) &&
      !/startled\s+expression/i.test(r8BandBeat.imagePrompt) &&
      r8SpotSuffix === 'dramatic overhead spotlight focused on the center table' &&
      r8BareColorSuffix === 'soft moonlight blue and glowing neon green light' &&
      !/\bstitched\b/i.test(r8StitchedGhibli) &&
      /\bstitched\b/i.test(r8StitchedFelt) &&
      !/Vibrant\s+muted|muted\s+and\s+purple/i.test(r8HueOxymoron) &&
      /\bpurple\s+light\b/i.test(r8HueOxymoron),
    r8Suite,
    '26.1 Stops stadium_turf/uniforms duplication, fixes spotlight and bare-color lighting suffixes, gates stitched by worldStyle, strips startled on confident beat, and avoids hue oxymorons',
    `spot="${r8SpotSuffix}", color="${r8BareColorSuffix}", ghibli="${r8StitchedGhibli}", hue="${r8HueOxymoron}"`
  );

  // 26.2 Sound words (no trench plural on bare soldiers, humming loudly, hum/audible/noise/crunches) & mental states
  const r8ReenactShout = sanitizeSoundWordsForImagePrompt(
    'Reenactor stands on the dirt field, shouting into his smartphone while soldiers pause nearby and mock battle noise fills the air as dirt crunches under boot heels.'
  );
  const r8PlantHum = sanitizeSoundWordsForImagePrompt(
    'The bioluminescent plant leaves tremble while humming loudly with an intense audible hum.'
  );
  const r8Mental = sanitizeMentalStatesToVisibleCues(
    'The reenactor scans the field, eyes widening in realization, while charcoal suit fabric catches sharp geometric highlights.'
  );
  const r8Finger = sanitizePoseNeutralLock('Plain button-down shirt, rhythmic finger tapping, wristwatch', 12);
  const r8Granite = deduplicateLockClauses('Weathered granite stone body with moss patches, granite texture');
  const r8CutoffIntense = isSentenceBrokenOrCutoff('The rich walnut grain of the table gleams under the intense.');
  const r8CutoffVibrant = isSentenceBrokenOrCutoff('Honey swirls in amber and silver, painterly textures, vibrant.');
  assert(
    !/open\s+mouths\s+and\s+raised\s+arms\s+in\s+cold\s+air/i.test(r8ReenactShout) &&
      !/\b(?:noise|crunches)\b/i.test(r8ReenactShout) &&
      !/vibrating\s+faintly\s+loudly/i.test(r8PlantHum) &&
      /vibrating\s+strongly/i.test(r8PlantHum) &&
      detectSoundWordsInImagePrompt(r8PlantHum).length === 0 &&
      !/eyes\s+widening\s+in\s+lowered\s+brow/i.test(r8Mental) &&
      /sharp\s+geometric\s+highlights/i.test(r8Mental) &&
      !/rhythmic\s+finger/i.test(r8Finger) &&
      !/granite\s+texture/i.test(r8Granite) &&
      r8CutoffIntense &&
      r8CutoffVibrant,
    r8Suite,
    '26.2 Fixes trench-carol overfire, humming loudly/audible hum/noise/crunches, in-realization grammar, geometric highlights, rhythmic finger stub, granite texture dedup, and intense/vibrant cutoffs',
    `shout="${r8ReenactShout}", hum="${r8PlantHum}", mental="${r8Mental}", finger="${r8Finger}", granite="${r8Granite}"`
  );

  // 26.3 Validators: cast lock color in palette, tilts pose, ECU horizon gaze tolerance, low-angle gaze fixed downward, CU heels together, and overcast guard
  const r8PaletteIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'If anyone asks, keep marching across the field.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'If anyone asks,',
            estimatedSeconds: 1.5,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static Crisp Frame',
            locationId: 'field',
            castIds: ['spec'],
            visibleIds: ['spec'],
            imagePrompt:
              'Medium Shot, eye-level, At Stadium Field under warm yellow sunlight, midground left, facing forward, Confused Spectator carefully tilts the brass case while marching in a navy blue hoodie across the lush green grass turf under bright overhead sunlight casting sharp crisp shadows on the white yard lines. Details: Confused Spectator: Navy blue zip-up hoodie, dark denim jeans. Photorealistic motion blur, vibrant field textures. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'keep marching across the field.',
            estimatedSeconds: 1.5,
            shotType: 'Close-Up',
            cameraAngle: 'low-angle',
            cameraMovement: 'Static Crisp Frame',
            locationId: 'field',
            castIds: ['spec'],
            visibleIds: ['spec'],
            imagePrompt:
              'Close-Up, low-angle, At Stadium Field under warm yellow sunlight, foreground center, gaze fixed downward, Confused Spectator stands with heels together, back straight on the bright green turf under sharp overhead sunlight. Details: Confused Spectator: Navy blue zip-up hoodie. Photorealistic motion blur, vibrant field textures. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    r8BandBible,
    'image'
  );
  const r8EcuHorizonBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'field',
      castIds: ['spec'],
      visibleIds: ['spec'],
      lighting: 'overcast',
      imagePrompt:
        'At Stadium Field under warm yellow sunlight, foreground center, eyes fixed on the distant horizon, The protagonist shows tight brow concentration while stadium colors blur into motion in the distant background under harsh natural daylight.',
    },
    { beatIndex: 1, textSpan: 'Scan the crowd.', estimatedSeconds: 2 },
    r8BandBible,
    { sceneIndex: 2, format: 'short', generationMode: 'image', isI2V: false, sceneNarration: 'Keep walking toward the exit.' }
  );
  assert(
    !r8PaletteIssues.some((i) => i.code === 'palette_out_of_bounds' && i.beatIndex === 1) &&
      !r8PaletteIssues.some((i) => i.code === 'body_too_short' && /body\/hand pose/i.test(i.message)) &&
      r8PaletteIssues.some((i) => i.code === 'invalid_label_or_style' && i.beatIndex === 2) &&
      !/Close-Up label conflicts/i.test(r8EcuHorizonBeat.flaggedIssue || '') &&
      !/under\s+overcast\s+light/i.test(r8EcuHorizonBeat.imagePrompt),
    r8Suite,
    '26.3 Allows cast-lock colors in palette and tilts pose, flags low-angle gaze fixed downward / CU heels together, ignores ECU horizon gaze/blurred motion, and blocks overcast on sunlit exterior',
    `issues=${JSON.stringify(r8PaletteIssues.map((i) => `${i.beatIndex}:${i.code}:${i.message}`))}, ecu="${r8EcuHorizonBeat.flaggedIssue || ''}", prompt="${r8EcuHorizonBeat.imagePrompt.slice(0, 110)}"`
  );

  // 26.4 Beat splitting: time traveler, historical reenactment, flight paths, chess final, get up, you+are, starts+taking, lead-in realize/discover
  const r8S1 = 'Narrate your tactical movements as if you are a time traveler during a historical reenactment battle.';
  const r8S2 = 'If you realize you accidentally sat at the world championship chess final, do not get up or apologize.';
  const r8S3 = 'Track the flight paths of flying vehicles when the auctioneer starts taking bids near the nearest exit.';
  const r8C1 = splitSentenceIntoPhraseBeats(r8S1);
  const r8C2 = splitSentenceIntoPhraseBeats(r8S2);
  const r8C3 = splitSentenceIntoPhraseBeats(r8S3);
  assert(
    hasNoSplitCompound(r8C1, 'time', 'traveler') &&
      hasNoSplitCompound(r8C1, 'historical', 'reenactment') &&
      hasNoSplitCompound(r8C2, 'chess', 'final') &&
      hasNoSplitCompound(r8C2, 'get', 'up') &&
      hasNoSplitCompound(r8C3, 'flight', 'paths') &&
      hasNoSplitCompound(r8C3, 'starts', 'taking') &&
      hasNoSplitCompound(r8C3, 'nearest', 'exit') &&
      r8C1.slice(0, -1).every((c) => !/\byou\s*$/i.test(c.trim())) &&
      r8C2[0].trim().toLowerCase() !== 'if you realize',
    r8Suite,
    '26.4 Keeps time traveler, historical reenactment, chess final, get up, flight paths, starts taking, nearest exit, and you+are intact while attaching "If you realize"',
    `c1=${JSON.stringify(r8C1)}, c2=${JSON.stringify(r8C2)}, c3=${JSON.stringify(r8C3)}`
  );

  // ============================================================================
  // SECTION 27: ROUND 9 NINE-STORYBOARD AUDIT REGRESSIONS (P1-P4)
  // ============================================================================
  const r9Suite = '27. Round 9 Audit Regressions';

  // 27.1 Lock integrity, sound-word gating, lighting suffix, pressurized open-entrance guard, duplicate label prefix
  const r9RobotIs = rebuildCastLockWithTraits(
    'Polished copper chassis, glowing optic sensor, articulated arms',
    'The Robot is a sleek polished copper automaton with glowing optic sensors',
    14,
    'Minimalist metallic realism, crisp digital lighting'
  );
  const r9RobotLabor = rebuildCastLockWithTraits(
    'Weathered steel chassis, weathered apron, optic sensor',
    'Built for mechanical labor, weathered steel chassis and sturdy optic sensor',
    14,
    'Photorealistic sci-fi documentary'
  );
  const r9Clockwork = rebuildCastLockWithTraits(
    'Elderly man in brass-buttoned waistcoat, round magnifying spectacles',
    'Elderly clockmaker tending clockwork mechanisms within brass-buttoned waistcoat and spectacles',
    14,
    'Painterly gothic fantasy'
  );
  const r9PoseScreens = sanitizePoseNeutralLock(
    'is, Matte steel collar with screens displaying childhood bedroom imagery, fiber emitting soft white light, metallic housing frame, eyes',
    24
  );
  const r9LightBio = formatLightSuffix('warm bioluminescence');
  const r9LightFrom = formatLightSuffix('bioluminescent cyan from coral gears');
  const r9ClockSound = sanitizeSoundWordsForImagePrompt(
    'The clock mechanism seals with a visible click and rhythmic ticking needles.',
    false
  );
  const r9SpectralKeep = sanitizeSoundWordsForImagePrompt(
    'Soft spectral ingredients and pale violet spectral wisps.',
    true
  );
  const r9SpaceExt: StoryBibleLocation = {
    id: 'station_ext',
    name: 'Space Station Exterior',
    locationType: 'exterior',
    visualLock: 'Drifting derelict orbital station suspended in deep space void',
    fixedElements: ['hull plating', 'solar arrays'],
  };
  const r9SpaceInt: StoryBibleLocation = {
    id: 'station_ctrl',
    name: 'Space Station Control Room',
    locationType: 'interior',
    visualLock: 'Dim pressurized flight deck with dark metal consoles and dead CRT monitors',
    fixedElements: ['metal consoles', 'monitors'],
  };
  const r9SpaceBible: StoryBible = {
    era: 'Far Future',
    styleFamily: 'photoreal',
    worldStyle: 'Minimalist metallic realism',
    styleTag: 'Minimalist metallic textures, clean digital lighting, photoreal sharpness',
    colorPalette: 'Cold steel grey, deep navy void, pale amber',
    lighting: 'Harsh overhead emergency lamp light',
    cast: [
      {
        id: 'elias',
        name: 'Elias',
        role: 'Pilot',
        visualLock: 'Elias wears a scuffed white pressurized flight suit with amber visor helmet',
        shortLock: 'scuffed white pressurized flight suit, amber visor helmet',
        firstSceneIndex: 1,
      },
      {
        id: 'robot',
        name: 'The Robot',
        role: 'Caretaker',
        visualLock: 'The Robot is a polished copper chassis automaton with a glowing blue optic sensor',
        shortLock: 'The Robot, Polished copper chassis, glowing blue optic sensor',
        firstSceneIndex: 1,
      },
    ],
    locations: [r9SpaceExt, r9SpaceInt],
    props: [
      {
        id: 'timepiece',
        name: 'Brass Timepiece',
        shortLock: 'ornate brass pocket timepiece with rhythmic ticking needles',
        detailLock: 'ornate brass pocket timepiece with rhythmic ticking needles',
      },
    ],
    motifs: [],
    events: [],
    whereabouts: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const r9SpaceInsideBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'station_ctrl',
      castIds: ['elias', 'robot'],
      visibleIds: ['elias', 'robot'],
      lighting: 'cold steel ambient light',
      imagePrompt:
        'Inside Space Station Control Room under cold steel ambient light, midground left, facing forward, Elias inspects a cracked console beside The Robot while holding the Brass Timepiece near the glowing amber readout.',
    },
    { beatIndex: 1, textSpan: 'Inside, every panel was dark.', estimatedSeconds: 2.5 },
    r9SpaceBible,
    { sceneIndex: 2, format: 'short', generationMode: 'image', isI2V: false, prevLocation: r9SpaceExt }
  );
  assert(
    !/^is,\s*/i.test(r9RobotIs) &&
      !/mechanical\s+labor/i.test(r9RobotLabor) &&
      !/clockwork\s+mechanisms\s+within/i.test(r9Clockwork) &&
      !/^is,\s*/i.test(r9PoseScreens) &&
      /screens\s+with\s+childhood/i.test(r9PoseScreens) &&
      /fiber\s+with\s+soft\s+white/i.test(r9PoseScreens) &&
      !/metallic\s+with\s+frame/i.test(r9PoseScreens) &&
      !/,\s*eyes\s*$/i.test(r9PoseScreens) &&
      r9LightBio === 'warm bioluminescence' &&
      r9LightFrom === 'bioluminescent cyan light from coral gears' &&
      !/steel\s+comb/i.test(r9ClockSound) &&
      !/needle\s+needles/i.test(r9ClockSound) &&
      /steadily\s+pulsing\s+needles/i.test(r9ClockSound) &&
      /into\s+a\s+tight\s+locked\s+position/i.test(r9ClockSound) &&
      /\bspectral\b/i.test(r9SpectralKeep) &&
      !/pale\s+violet\s+pale/i.test(r9SpectralKeep) &&
      !/open\s+entrance/i.test(r9SpaceInsideBeat.imagePrompt) &&
      !/\bticking\b/i.test(r9SpaceInsideBeat.imagePrompt) &&
      !/The\s+Robot:\s*The\s+Robot/i.test(r9SpaceInsideBeat.imagePrompt),
    r9Suite,
    '27.1 Guards cast trait extraction, pose-neutral connectors, bioluminescence lighting, sound-word gating, pressurized open-entrance suppression, and duplicate label prefix',
    `robotIs="${r9RobotIs}", labor="${r9RobotLabor}", clock="${r9Clockwork}", pose="${r9PoseScreens}", lightBio="${r9LightBio}", lightFrom="${r9LightFrom}", clkSnd="${r9ClockSound}", spec="${r9SpectralKeep}", inside="${r9SpaceInsideBeat.imagePrompt.slice(0, 260)}"`
  );

  // 27.2 Absent/off-screen cast guards, inline framing/style/placement/negative cleanup, cutoff detectors
  const r9TailorBible: StoryBible = {
    era: 'Victorian',
    styleFamily: 'photoreal',
    worldStyle: 'Minimalist metallic realism',
    styleTag: 'Minimalist metallic textures, clean digital lighting, photoreal sharpness',
    colorPalette: 'Charcoal black, dim candlelight gold, silver',
    lighting: 'Directional warm candlelight',
    cast: [
      {
        id: 'tailor',
        name: 'The Tailor',
        role: 'Protagonist',
        visualLock: 'The Tailor wears a dark wool waistcoat, linen shirt, and draped measuring tape',
        shortLock: 'Dark wool waistcoat, linen shirt, draped measuring tape',
        firstSceneIndex: 1,
      },
      {
        id: 'client',
        name: 'The Shadowless Client',
        role: 'Visitor',
        visualLock: 'The Shadowless Client wears a tall black overcoat and pale porcelain brooch',
        shortLock: 'Tall black overcoat, pale porcelain brooch',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'shop',
        name: 'Tailor Shop',
        locationType: 'interior',
        visualLock: 'Narrow wooden tailoring parlor with worn floorboards and cutting table',
        fixedElements: ['wooden floorboards', 'cutting table'],
      },
    ],
    props: [],
    motifs: [],
    events: [],
    whereabouts: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const r9GoneClientBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'shop',
      castIds: ['tailor', 'client'],
      visibleIds: ['tailor'],
      lighting: 'directional warm candlelight',
      imagePrompt:
        'Inside Tailor Shop under directional warm candlelight, midground center, facing forward, The Tailor stands beside the empty wooden doorway where The Shadowless Client is gone, holding folded wool cloth.',
    },
    { beatIndex: 1, textSpan: 'The client is gone.', estimatedSeconds: 2 },
    r9TailorBible,
    { sceneIndex: 3, format: 'short', generationMode: 'image', isI2V: false }
  );
  const r9HeaderNoTailorBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'shop',
      castIds: ['client'],
      visibleIds: ['client'],
      lighting: 'directional warm candlelight',
      imagePrompt:
        'Inside Tailor Shop under directional warm candlelight, midground right, facing forward, The Shadowless Client steps across the bare wooden floorboards toward the tall doorway while a brass lantern glows near the counter.',
    },
    { beatIndex: 2, textSpan: 'The visitor slipped out alone.', estimatedSeconds: 2 },
    r9TailorBible,
    { sceneIndex: 4, format: 'short', generationMode: 'image', isI2V: false }
  );
  const r9ExteriorSpaceBeat = validateAndSanitizeBeat(
    {
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'station_ext',
      castIds: ['elias'],
      visibleIds: ['elias'],
      lighting: 'cold starlight',
      imagePrompt:
        'At Space Station Exterior under cold starlight, midground center, The colossal rusted orbital hull drifts silently in the void of space, dwarfing the pilot vessel approaching along the broken solar array.',
    },
    { beatIndex: 1, textSpan: 'The derelict hull dwarfed his ship.', estimatedSeconds: 2.5 },
    r9SpaceBible,
    { sceneIndex: 1, format: 'short', generationMode: 'image', isI2V: false }
  );
  const r9CleanupBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'shop',
      castIds: ['tailor', 'client'],
      visibleIds: ['tailor', 'client'],
      lighting: 'directional warm candlelight',
      imagePrompt:
        'Inside Tailor Shop under directional warm candlelight, foreground left, The Tailor stands under the hanging lamp, The Tailor, gaze locked, Mirror, tailor and client standing nearby, The Shadowless Client leaving unbroken lit floorboards directly beneath their boots and waits with empty hands.',
    },
    { beatIndex: 1, textSpan: 'No shadow fell beneath the boots.', estimatedSeconds: 2.5 },
    r9TailorBible,
    { sceneIndex: 2, format: 'short', generationMode: 'image', isI2V: false }
  );
  const r9CutoffQuietBad = isSentenceBrokenOrCutoff('eyes widened in quiet.');
  const r9CutoffQuietOk = isSentenceBrokenOrCutoff('The room is quiet.');
  const r9CutoffWhileLight = isSentenceBrokenOrCutoff('Fingers move while the harsh chiaroscuro lighting.');
  const r9GoneDetails = r9GoneClientBeat.imagePrompt.split('Details:')[1] || '';
  const r9NoTailorDetails = r9HeaderNoTailorBeat.imagePrompt.split('Details:')[1] || '';
  const r9ExtDetails = r9ExteriorSpaceBeat.imagePrompt.split('Details:')[1] || '';
  assert(
    !/Shadowless\s+Client:/i.test(r9GoneDetails) &&
      !/The\s+Tailor:/i.test(r9NoTailorDetails) &&
      !/Elias:/i.test(r9ExtDetails) &&
      !/A\s+Close-Up\s+captures/i.test(r9CleanupBeat.imagePrompt) &&
      !/heavy\s+grain\s+texture\s+overlay/i.test(r9CleanupBeat.imagePrompt) &&
      !/frame\s+composed\s+with\s+tight\s+focus/i.test(r9CleanupBeat.imagePrompt) &&
      !/occupies\s+the\s+under/i.test(r9CleanupBeat.imagePrompt) &&
      !/foreground\s+lower-left/i.test(r9CleanupBeat.imagePrompt) &&
      !/in\s+gaze\s+locked/i.test(r9CleanupBeat.imagePrompt) &&
      !/Mirror\s+standing\s+nearby/i.test(r9CleanupBeat.imagePrompt) &&
      !/tailor\s+in\s+client\s+standing\s+nearby/i.test(r9CleanupBeat.imagePrompt) &&
      !/;\s*The\s+Tailor\./i.test(r9CleanupBeat.imagePrompt) &&
      !/casts\s+no\s+shadow/i.test(r9CleanupBeat.imagePrompt) &&
      !/with\s+nothing\b/i.test(r9CleanupBeat.imagePrompt) &&
      !/while\s+the\s+harsh\s+chiaroscuro\s+lighting\./i.test(r9CleanupBeat.imagePrompt) &&
      r9CutoffQuietBad &&
      !r9CutoffQuietOk &&
      r9CutoffWhileLight,
    r9Suite,
    '27.2 Excludes absent/header-only/cockpit-exterior cast locks, strips prose framing/duplicate style/placement bugs, rewrites negative absence phrases, and catches quiet/while-lighting cutoffs',
    `gone="${r9GoneDetails.slice(0, 80)}", noTailor="${r9NoTailorDetails.slice(0, 80)}", ext="${r9ExtDetails.slice(0, 80)}", clean="${r9CleanupBeat.imagePrompt}", cutoffs=[${r9CutoffQuietBad},${r9CutoffQuietOk},${r9CutoffWhileLight}]`
  );

  // 27.3 Continuity auditor false positives, ECU placement & low-angle flip, poetic fantasy adapter routing
  const r9AuditBible: StoryBible = {
    era: 'Timeless Fantasy',
    styleFamily: 'illustration_2d',
    worldStyle: 'Ethereal ghostly ink and watercolor fantasy',
    styleTag: 'Ethereal watercolor washes, fine ink linework',
    colorPalette: 'Deep indigo, pale spectral violet, antique silver',
    lighting: 'Soft pale spectral violet glow',
    cast: [
      {
        id: 'scholar',
        name: 'The Scholar',
        role: 'Protagonist',
        visualLock: 'The Scholar wears an indigo wool robe and holds reading spectacles',
        shortLock: 'Indigo wool robe, reading spectacles',
        faceLock: 'Wide dark hazel eyes framed by thin brass spectacles',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'void_chamber',
        name: 'Void Chamber',
        locationType: 'interior',
        visualLock: 'Circular candlelit stone library vault with floating dust motes',
        fixedElements: ['stone pedestal', 'arched stone shelves'],
      },
    ],
    props: [
      {
        id: 'mirror',
        name: 'Ornate Silver Mirror',
        shortLock: 'antique oval silver hand mirror with etched vine filigree handle',
        detailLock: 'antique oval silver hand mirror with etched vine filigree handle',
      },
      {
        id: 'brush',
        name: 'Paint Brush',
        shortLock: 'slender wooden paint brush with pale bristle tip',
        detailLock: 'slender wooden paint brush with pale bristle tip',
      },
      {
        id: 'tome',
        name: 'Ancient Tome',
        shortLock: 'heavy leather-bound ancient tome with brass clasps',
        detailLock: 'heavy leather-bound ancient tome with brass clasps',
      },
    ],
    motifs: [],
    events: [],
    whereabouts: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const r9AuditIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'In the quiet vault, a hand mirror gleams before she learns to paint.',
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'In the quiet vault,',
            estimatedSeconds: 1.5,
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static Crisp Frame',
            locationId: 'void_chamber',
            castIds: ['scholar'],
            visibleIds: ['scholar'],
            imagePrompt:
              'Wide Establishing, eye-level, Inside Void Chamber under soft pale spectral violet glow, midground center, facing forward, The Scholar stands beside the carved stone pedestal clutching the Ancient Tome under towering arched shelves while holding the Ornate Silver Mirror and pale spectral dust drifts upward. Details: The Scholar: Indigo wool robe, reading spectacles; Ancient Tome: heavy leather-bound ancient tome with brass clasps. Ethereal watercolor washes, fine ink linework. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'a hand mirror gleams',
            estimatedSeconds: 1.5,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static Crisp Frame',
            locationId: 'void_chamber',
            castIds: ['scholar'],
            visibleIds: ['scholar'],
            imagePrompt:
              'Extreme Close-Up, eye-level, Inside Void Chamber under soft pale spectral violet glow, foreground center, gaze fixed on glass, Wide dark hazel eyes reflect across the antique silver hand mirror while clutching the Ancient Tome closely against the indigo wool sleeve. Details: The Scholar: Wide dark hazel eyes framed by thin brass spectacles; Ornate Silver Mirror: antique oval silver hand mirror with etched vine filigree handle. Ethereal watercolor washes, fine ink linework. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'before she learns to paint.',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static Crisp Frame',
            locationId: 'void_chamber',
            castIds: ['scholar'],
            visibleIds: ['scholar'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Void Chamber under soft pale spectral violet glow, midground right, facing forward, The Scholar dips the slender Paint Brush into pale silver ink beside the stone pedestal beneath arched shelves while spectral mist swirls gently. Details: The Scholar: Indigo wool robe, reading spectacles; Paint Brush: slender wooden paint brush with pale bristle tip. Ethereal watercolor washes, fine ink linework. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    r9AuditBible,
    'image'
  );
  const r9Varied = enforcePlacementVariety([
    {
      index: 1,
      narratorLine: 'Look down closely at the etched seal.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Look down closely',
          estimatedSeconds: 1.5,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'eye-level',
          cameraMovement: 'Static Crisp Frame',
          imagePrompt:
            'Extreme Close-Up, eye-level, Inside Void Chamber under soft light, background center, etched silver seal rests on dark velvet.',
        },
        {
          beatIndex: 2,
          textSpan: 'at the etched seal.',
          estimatedSeconds: 1.5,
          shotType: 'Close-Up',
          cameraAngle: 'low-angle',
          cameraMovement: 'Static Crisp Frame',
          flaggedIssue: 'Low-angle camera conflicts with downward floor-looking framing.',
          imagePrompt:
            'Close-Up, low-angle, Inside Void Chamber under soft light, foreground center, gazing downward, The Scholar inspects the cracked slate floor.',
        },
      ],
    },
  ]);
  const r9DeepSeaArchetype = classifyStoryArchetype(
    'Beneath the crushing waves of an endless ocean, a clockmaker repairs timepieces for creatures of the deep. Using bioluminescent coral as gears, he winds the internal rhythm of the sea.'
  );
  const r9DupActionIssues = r9AuditIssues.filter((i) => i.code === 'duplicate_action_run');
  assert(
    !r9AuditIssues.some((i) => i.code === 'unapproved_invented_prop' && /pedestal/i.test(i.message)) &&
      !r9AuditIssues.some((i) => i.code === 'wrong_entity_detail_lock' && /mirror/i.test(i.message)) &&
      !r9AuditIssues.some((i) => i.code === 'missing_prop_setup' && /brush/i.test(i.message)) &&
      !r9AuditIssues.some((i) => /spectral/i.test(i.message)) &&
      r9DupActionIssues.every((i) => !/clutch\s+ancient/i.test(i.message)) &&
      !/\bbackground\s+center\b/i.test(r9Varied[0].beats[0].imagePrompt || '') &&
      r9Varied[0].beats[1].cameraAngle === 'high-angle' &&
      /^Close-Up,\s*high-angle/i.test(r9Varied[0].beats[1].imagePrompt || '') &&
      r9DeepSeaArchetype === 'character_narrative',
    r9Suite,
    '27.3 Suppresses pedestal/hand-mirror/Scene-1-debut/spectral auditor false positives, skips adjectives in duplicate action labels, rerolls ECU background placement, flips low-angle downward CU to high-angle, and routes poetic fantasy away from science',
    `issues=${JSON.stringify(r9AuditIssues.map((i) => `${i.beatIndex}:${i.code}:${i.message}`))}, ecu="${r9Varied[0].beats[0].imagePrompt}", cuAngle="${r9Varied[0].beats[1].cameraAngle}", arch="${r9DeepSeaArchetype}"`
  );

  // 27.4 Beat splitting: Round 9 compounds, trailing you/it/shows/use, and 6-word imperative intact
  const r9S1 = 'Watch the live feed while preparing gourmet meals beneath a crystal lens showing the sunlit surface.';
  const r9S2 = 'The clock winds the internal rhythm of fragile beauty until its own birth makes planets spin by.';
  const r9S3 = 'Every book you open shows the edge of memory, and when you turn around it looked like the sound of rain.';
  const r9S4 = 'Do not use salt or heat.';
  const r9C1 = splitSentenceIntoPhraseBeats(r9S1);
  const r9C2 = splitSentenceIntoPhraseBeats(r9S2);
  const r9C3 = splitSentenceIntoPhraseBeats(r9S3);
  const r9C4 = splitSentenceIntoPhraseBeats(r9S4);
  assert(
    hasNoSplitCompound(r9C1, 'live', 'feed') &&
      hasNoSplitCompound(r9C1, 'gourmet', 'meals') &&
      hasNoSplitCompound(r9C1, 'crystal', 'lens') &&
      hasNoSplitCompound(r9C1, 'sunlit', 'surface') &&
      hasNoSplitCompound(r9C2, 'internal', 'rhythm') &&
      hasNoSplitCompound(r9C2, 'fragile', 'beauty') &&
      hasNoSplitCompound(r9C2, 'own', 'birth') &&
      hasNoSplitCompound(r9C2, 'spin', 'by') &&
      hasNoSplitCompound(r9C3, 'turn', 'around') &&
      hasNoSplitCompound(r9C3, 'sound', 'of') &&
      hasNoSplitCompound(r9C3, 'edge', 'of') &&
      hasNoSplitCompound(r9C3, 'you', 'open') &&
      hasNoSplitCompound(r9C3, 'it', 'looked') &&
      hasNoSplitCompound(r9C3, 'shows', 'the') &&
      r9C4.length === 1,
    r9Suite,
    '27.4 Keeps Round 9 compound pairs and you/it/shows boundaries intact and preserves "Do not use salt or heat." as one beat',
    `c1=${JSON.stringify(r9C1)}, c2=${JSON.stringify(r9C2)}, c3=${JSON.stringify(r9C3)}, c4=${JSON.stringify(r9C4)}`
  );

  // ============================================================================
  // 28. ROUND 10: TOASTER & LIGHTHOUSE STORYBOARD REGRESSIONS
  // ============================================================================
  const r10Suite = '28. Toaster & Lighthouse Regressions';
  console.log(`\n--- Running Test Suite 28: ${r10Suite} ---`);

  const r10LighthouseBible: StoryBible = {
    era: 'Timeless Maritime',
    styleFamily: 'stylized_3d',
    worldStyle: 'Retro low polygon pixelated graphics like PS1 graphics',
    styleTag: 'low polygon, pixelated, eerie surface feel',
    colorPalette: 'Deep blues, murky greys, tarnished brass, off-white parchment, glowing yellow accents',
    lighting: 'Low key moonlight and internal flickering brass lamp light',
    cast: [
      {
        id: 'keeper',
        name: 'Lighthouse Keeper',
        role: 'Protagonist',
        visualLock: 'Hunched man in tattered brown wool sweater and worn grey trousers',
        shortLock: 'Hunched man, tattered brown wool sweater, worn grey trousers, wide grinch-like smile, unblinking eyes',
        signature: ['wide unsettling smile', 'unblinking eyes'],
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'lighthouse_int',
        name: 'Lighthouse Interior',
        locationType: 'interior',
        visualLock: 'Circular stone room with iron ladder, brass-caged glass lamp, control levers, wooden floorboards',
        fixedElements: ['iron ladder', 'glass lamp housing', 'control levers', 'floorboards', 'window'],
      },
    ],
    props: [
      {
        id: 'bottle_msg',
        name: 'Message In A Bottle',
        shortLock: 'Clear cylindrical glass bottle, cork stopper, rolled parchment scroll inside',
      },
      {
        id: 'lamp',
        name: 'Lighthouse Lamp',
        shortLock: 'Large brass-caged glass lens, interior light bulb, mechanical rotation gears',
      },
      {
        id: 'cord',
        name: 'Electrical Cord',
        shortLock: 'Black rubberized cable connected to a wall plug',
      },
    ],
    motifs: [],
    events: [],
    whereabouts: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 28.1 Prop states (opened scroll, unplugged cord, unlit lamp + lighting sync), grinch-like & doubt smile strip, negative phrasing & empty-room signature skip
  const r10OpenedScrollBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'detail',
      locationId: 'lighthouse_int',
      castIds: ['keeper'],
      visibleIds: ['keeper', 'bottle_msg'],
      showsQuantityProxy: true,
      lighting: 'dim yellow and brass mechanical glow',
      imagePrompt:
        'Inside Lighthouse Interior under dim yellow and brass mechanical glow, foreground center, Bottom-right, gaze downward, The hunched keeper holds the opened parchment flat with both hands, exposing bold black ink digits reading 2075, while glowing yellow light illuminates the paper, glowing yellow light hits the off-white parchment.',
    },
    { beatIndex: 1, textSpan: 'It was dated fifty years', estimatedSeconds: 2.1 },
    r10LighthouseBible,
    { sceneIndex: 2, format: 'short', generationMode: 'image', isI2V: false, sceneNarration: 'It was dated fifty years in the future.' }
  );

  const r10DoubtBeat = validateAndSanitizeBeat(
    {
      shotType: 'Wide Shot',
      cameraAngle: 'over-the-shoulder',
      view: 'interior',
      locationId: 'lighthouse_int',
      castIds: ['keeper'],
      visibleIds: ['keeper'],
      lighting: 'dim moonlight mixed with fading lamp light',
      imagePrompt:
        'Inside Lighthouse Interior under dim moonlight mixed with fading lamp light, midground left, gazing toward the window, The hunched keeper hesitates at the window, gazing out at the churning dark ocean, his wide eyes betraying sudden doubt.',
    },
    { beatIndex: 1, textSpan: 'He hesitated, looking at the dark ocean.', estimatedSeconds: 3 },
    r10LighthouseBible,
    { sceneIndex: 4, format: 'short', generationMode: 'image', isI2V: false }
  );

  const r10UnlitVanishBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'lighthouse_int',
      castIds: ['keeper'],
      visibleIds: ['keeper', 'lamp'],
      beamState: 'off',
      lighting: 'flickering brass lamp light',
      imagePrompt:
        'Inside Lighthouse Interior under flickering brass lamp light, background left, facing toward the center of the lamp mechanism, facing the brass-caged lens, the hunched lighthouse keeper appears partially transparent while the lighthouse lamp lens turns pitch black, stripping the room of color.',
    },
    { beatIndex: 3, textSpan: 'the ships but vanish', estimatedSeconds: 1.7 },
    r10LighthouseBible,
    { sceneIndex: 5, format: 'short', generationMode: 'image', isI2V: false }
  );

  const r10EmptyRoomBeat = validateAndSanitizeBeat(
    {
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'lighthouse_int',
      castIds: [],
      visibleIds: [],
      beamState: 'off',
      lighting: 'flickering brass lamp light',
      imagePrompt:
        'Inside Lighthouse Interior under flickering brass lamp light, midground left, The circular room stands completely empty, revealing vacant floorboards where the keeper once stood, with dark shadows across the cold iron ladder and the unlit brass-caged glass lens. With no trace of the keeper remaining on the floorboards.',
    },
    { beatIndex: 4, textSpan: 'from the history books forever.', estimatedSeconds: 2.1 },
    r10LighthouseBible,
    { sceneIndex: 5, format: 'short', generationMode: 'image', isI2V: false }
  );

  const r10ToasterGlitchBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'lighthouse_int',
      castIds: ['keeper'],
      visibleIds: ['keeper', 'cord'],
      lighting: 'sharp overhead artificial light',
      imagePrompt:
        'Inside Lighthouse Interior under sharp overhead artificial light, foreground right, The Man is positioned,; a pile of golden-brown toast rises, consistent with early 3D console graphics, pixelated, hard-edged, throughout. The man steadies gaze the impossible origin while yanking the plug head out of the wall outlet, leaving the cord severed, and the disconnected electrical cord lies motionless on the floor.',
    },
    { beatIndex: 1, textSpan: 'He unplugged the cord,', estimatedSeconds: 1.7 },
    r10LighthouseBible,
    { sceneIndex: 4, format: 'short', generationMode: 'image', isI2V: false }
  );

  const r10AuditIssues = validateContinuityAndLedger(
    [
      {
        index: 2,
        narratorLine: 'It was dated fifty years in the future.',
        estimatedSeconds: 3.4,
        quantityCues: ['fifty years'],
        beats: [r10OpenedScrollBeat],
      },
      {
        index: 5,
        narratorLine: 'If he obeyed, he would save the ships but vanish from the history books forever.',
        estimatedSeconds: 6.4,
        beats: [r10UnlitVanishBeat, r10EmptyRoomBeat],
      },
    ],
    r10LighthouseBible,
    'image'
  );

  assert(
    !/grinch/i.test(r10DoubtBeat.imagePrompt) &&
      !/smile/i.test((r10DoubtBeat.imagePrompt.split('Details:')[1] || '')) &&
      !/rolled\s+parchment\s+scroll\s+inside/i.test(r10OpenedScrollBeat.imagePrompt) &&
      !/bottom-right/i.test(r10OpenedScrollBeat.imagePrompt) &&
      !/glowing\s+yellow\s+light\s+hits\s+the\s+off-white\s+parchment/i.test(r10OpenedScrollBeat.imagePrompt) &&
      !/facing\s+toward\s+the\s+center\s+of\s+the\s+lamp\s+mechanism,\s*facing/i.test(r10UnlitVanishBeat.imagePrompt) &&
      !/flickering\s+brass\s+lamp\s+light/i.test(r10UnlitVanishBeat.imagePrompt) &&
      !/flickering\s+brass\s+lamp\s+light/i.test(r10EmptyRoomBeat.imagePrompt) &&
      !/interior\s+light\s+bulb/i.test(r10UnlitVanishBeat.imagePrompt) &&
      !/no\s+trace\s+of/i.test(r10EmptyRoomBeat.imagePrompt) &&
      !/positioned,;/i.test(r10ToasterGlitchBeat.imagePrompt) &&
      !/steadies\s+gaze\s+the/i.test(r10ToasterGlitchBeat.imagePrompt) &&
      !/cord\s+severed/i.test(r10ToasterGlitchBeat.imagePrompt) &&
      !/connected\s+to\s+a\s+wall\s+plug/i.test(r10ToasterGlitchBeat.imagePrompt) &&
      !/consistent\s+with\s+early\s+3D\s+console/i.test(r10ToasterGlitchBeat.imagePrompt) &&
      !r10AuditIssues.some((i) => i.code === 'missing_quantity_proxy') &&
      !r10AuditIssues.some((i) => i.code === 'missing_signature_feature' && i.sceneIndex === 5 && i.beatIndex === 4),
    r10Suite,
    '28.1 Fixes grinch/smile leaks, opened scroll/unplugged cord/unlit lamp states, lighting sync, grammar/placement/facing/clause dups, negative absence, and 2075/vanished-keeper auditor false positives',
    `scroll="${r10OpenedScrollBeat.imagePrompt.slice(0, 220)}", doubt="${r10DoubtBeat.imagePrompt}", vanish="${r10UnlitVanishBeat.imagePrompt.slice(0, 180)}", empty="${r10EmptyRoomBeat.imagePrompt}", toaster="${r10ToasterGlitchBeat.imagePrompt}", issues=${JSON.stringify(r10AuditIssues)}`
  );

  // ============================================================================
  // 29. WHALE ANATOMY, ANCIENT CHAMBER LEVER & DESERT BOTANIST AUDIT REGRESSIONS
  // ============================================================================
  const phaseFourSuite = '29. Whale Anatomy, Chamber Lever & Botanist Audit Regressions';

  // 29.1 Whale Anatomy & Scale (0e1dfb12): interior anatomy type, missing setting detection, scale cast retention, anatomy cast exclusion, inline blocky strip + comma splice repair
  const whaleBible: StoryBible = {
    worldStyle: '1990s low polygon pixelated retro video game graphics',
    styleFamily: classifyVisualStyleFamily('1990s low polygon pixelated retro video game graphics'),
    styleTag: '1990s low-polygon pixelated graphics.',
    colorPalette: 'Deep ocean blue, pale slate grey, muted crimson',
    lighting: 'Diffused underwater light filtering from above',
    archetype: 'science_anatomy_explainer',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'blue_whale',
        name: 'Blue Whale',
        role: 'animal subject',
        visualLock: 'Streamlined massive blue whale with grooved belly, dark tail flukes, white barnacles',
        shortLock: 'Massive blue whale with dark tail flukes and barnacles',
        detailLock: 'Deep blue grooved skin with pale barnacles along tail flukes',
        firstSceneIndex: 1,
      },
      {
        id: 'african_elephant',
        name: 'African Elephant',
        role: 'scale comparison subject',
        visualLock: 'Stout grey blocky elephant with wide ears and curved ivory tusks',
        shortLock: 'Grey elephant with wide ears and curved tusks',
        detailLock: 'Wrinkled grey hide and curved ivory tusks',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'whale_tongue',
        name: 'Whale Tongue',
        shortLock: 'Massive pink ridged flesh organ mass',
        detailLock: 'Dense fleshy ridges on metallic balance pan',
        firstSceneIndex: 1,
      },
      {
        id: 'scale',
        name: 'Metallic Balance Scale',
        shortLock: 'Twin metallic balance pans suspended from steel beam',
        detailLock: 'Brushed metallic balance arm resting horizontally',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'deep_ocean',
        name: 'Deep Ocean',
        locationType: 'exterior',
        visualLock: 'Open abyssal blue water illuminated from overhead',
        fixedElements: ['water', 'light rays'],
      },
    ],
  };
  const whalePlanned: PlannedClipScene[] = [
    {
      index: 1,
      narratorLine: 'The tongue of a blue whale weighs as much as an elephant.',
      estimatedSeconds: 4.5,
      beats: [
        { beatIndex: 1, textSpan: 'The tongue of a blue whale', estimatedSeconds: 2.2 },
        { beatIndex: 2, textSpan: 'weighs as much as an elephant.', estimatedSeconds: 2.3 },
      ],
    },
    {
      index: 2,
      narratorLine: 'Its heart is so large a human could swim cleanly through its arteries.',
      estimatedSeconds: 5.0,
      beats: [
        { beatIndex: 1, textSpan: 'Its heart is so large', estimatedSeconds: 2.5 },
        { beatIndex: 2, textSpan: 'a human could swim cleanly through its arteries.', estimatedSeconds: 2.5 },
      ],
    },
  ];
  const whaleMissingSettings = detectMissingSettingNames(whaleBible, whalePlanned);
  const anatomyLocType = inferLocationType({
    id: 'internal_anatomy',
    name: 'Internal Anatomy Cross Section',
    visualLock: 'Enclosed muscular crimson chamber and wide arterial walls',
  });
  const whaleWithAnatomyBible: StoryBible = {
    ...whaleBible,
    locations: [
      ...whaleBible.locations,
      {
        id: 'internal_anatomy_cross_section',
        name: 'Internal Anatomy Cross Section',
        locationType: anatomyLocType,
        visualLock: 'Crimson muscular tunnel inside thick arterial walls',
        fixedElements: ['arterial walls'],
      },
    ],
  };
  const whaleCompiledBible = compileStoryBeatLedger(whaleWithAnatomyBible, whalePlanned, false);
  const arteryLedger = (whaleCompiledBible.beatLedger || []).find((e) => e.sceneIndex === 2 && e.beatIndex === 2);

  const whaleScaleCompareBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'detail',
      locationId: 'deep_ocean',
      focusId: 'whale_tongue',
      castIds: ['blue_whale', 'african_elephant'],
      visibleIds: ['whale_tongue', 'scale'],
      imagePrompt:
        'A grey African Elephant stands on the left metallic pan, balancing evenly against a massive pink whale tongue resting on the opposite pan, blocky geometry, sharp edges, drift gently, The elephant lowers thick grey legs onto the balanced platform.',
    },
    { beatIndex: 2, textSpan: 'weighs as much as an elephant.', estimatedSeconds: 2.3 },
    whaleWithAnatomyBible,
    { format: 'long', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  const whaleArteryBeat = validateAndSanitizeBeat(
    {
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'internal_anatomy_cross_section',
      castIds: ['blue_whale'],
      imagePrompt:
        'Inside the wide crimson whale artery cutaway tunnel, glowing red blood cells drift past ribbed muscular chamber walls toward the dark cavernous valve.',
    },
    { beatIndex: 2, textSpan: 'a human could swim cleanly through its arteries.', estimatedSeconds: 2.5 },
    whaleWithAnatomyBible,
    { format: 'long', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  const scaleDetOnly = (whaleScaleCompareBeat.imagePrompt.split('Details:')[1] || '').trim();
  const arteryDetOnly = (whaleArteryBeat.imagePrompt.split('Details:')[1] || '').trim();
  assert(
    anatomyLocType === 'interior' &&
      whaleMissingSettings.some((m) => /internal\s+anatomy/i.test(m.name)) &&
      Boolean(arteryLedger && !(arteryLedger.castIds || []).includes('blue_whale')) &&
      /African\s+Elephant:/i.test(scaleDetOnly) &&
      !/Blue\s+Whale:/i.test(scaleDetOnly) &&
      !/Blue\s+Whale:/i.test(arteryDetOnly) &&
      !/blocky\s+geometry/i.test(whaleScaleCompareBeat.imagePrompt) &&
      !/drift\s+gently,\s+The\s+elephant/i.test(whaleScaleCompareBeat.imagePrompt),
    phaseFourSuite,
    '29.1 Infers interior for anatomy cross sections, queues missing anatomy setting, excludes whale skin/flukes on organ scale & artery cutaways while retaining African Elephant, and strips blocky/comma splice',
    `locType=${anatomyLocType}, missing=${JSON.stringify(whaleMissingSettings.map((m) => m.name))}, arteryLedgerCast=${JSON.stringify(arteryLedger?.castIds)}, scaleDet="${scaleDetOnly}", arteryDet="${arteryDetOnly}"`
  );

  // 29.2 Ancient Chamber / Lever (712cd222): Hidden Wall Compartment missing check, Inside enclosure resolution, single-protagonist mechanism anchor, concise lighting header, sound-word scrub ("wordlessly", "emits a deep grinding")
  const chamberBible: StoryBible = {
    worldStyle: 'Retro low-polygon 3D adventure graphics',
    styleFamily: classifyVisualStyleFamily('Retro low-polygon 3D adventure graphics'),
    styleTag: 'Retro low-polygon 3D visuals.',
    colorPalette: 'Slate grey stone, warm amber shaft light, dull tarnished brass',
    lighting: 'Vertical shaft of warm light filtering down from overhead',
    archetype: 'character_narrative',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'girl',
        name: 'The Explorer',
        role: 'protagonist',
        visualLock: 'Woman wearing a dusty olive canvas jacket and leather satchel',
        shortLock: 'Dusty olive canvas jacket, leather satchel',
        handsLock: 'Tanned bare fingers gripping rough stone edges',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'brass_lever',
        name: 'Brass Lever',
        shortLock: 'Heavy corroded brass lever bolted to stone plinth',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'stone_chamber',
        name: 'Ancient Stone Chamber',
        locationType: 'interior',
        visualLock: 'Tall mossy granite blocks lit by an overhead circular skylight',
        fixedElements: ['granite blocks', 'stone plinth'],
      },
    ],
  };
  const chamberPlanned: PlannedClipScene[] = [
    {
      index: 1,
      narratorLine: 'She pulled the lever. A hidden compartment groaned open. Inside, wooden gears turned silently.',
      estimatedSeconds: 6.0,
      beats: [
        { beatIndex: 1, textSpan: 'She pulled the lever.', estimatedSeconds: 2.0 },
        { beatIndex: 2, textSpan: 'A hidden compartment groaned open.', estimatedSeconds: 2.0 },
        { beatIndex: 3, textSpan: 'Inside, wooden gears turned silently.', estimatedSeconds: 2.0 },
      ],
    },
  ];
  const chamberMissingLocs = detectMissingSettingNames(chamberBible, chamberPlanned);
  const chamberWithWallBible: StoryBible = {
    ...chamberBible,
    locations: [
      ...chamberBible.locations,
      {
        id: 'hidden_wall_compartment',
        name: 'Hidden Wall Compartment',
        locationType: 'interior',
        visualLock: 'Narrow dark stone recess packed with interlocking wooden gears',
        fixedElements: ['wooden gears', 'recessed stone panel'],
      },
    ],
  };
  const chamberCompiledBible = compileStoryBeatLedger(chamberWithWallBible, chamberPlanned, false);
  const chamberMechBeat = (chamberCompiledBible.beatLedger || []).find((e) => e.sceneIndex === 1 && e.beatIndex === 2);
  const chamberInsideBeat = (chamberCompiledBible.beatLedger || []).find((e) => e.sceneIndex === 1 && e.beatIndex === 3);
  const chamberLightFmt = formatLightSuffix(
    'vertical shaft of bright warm light filtering down from above, soft ambient room light'
  );
  const scrubbedChamberSound = sanitizeSoundWordsForImagePrompt(
    'The mechanism emits a deep grinding straining outward while The Explorer watches wordlessly.'
  );
  assert(
    chamberMissingLocs.some((m) => /hidden\s+wall\s+compartment/i.test(m.name)) &&
      Boolean(chamberMechBeat?.castIds?.includes('girl')) &&
      chamberInsideBeat?.locationId === 'hidden_wall_compartment' &&
      !chamberLightFmt.includes(',') &&
      !/wordlessly/i.test(scrubbedChamberSound) &&
      !/emits\s+a\s+deep\s+grinding/i.test(scrubbedChamberSound) &&
      detectSoundWordsInImagePrompt('She stands wordlessly beside the lever.').includes('wordlessly'),
    phaseFourSuite,
    '29.2 Queues Hidden Wall Compartment, routes Inside enclosure beats accurately, anchors single protagonist across causal mechanism beat, simplifies multi-clause lighting, and strips wordlessly/grinding leaks',
    `missing=${JSON.stringify(chamberMissingLocs.map((m) => m.name))}, mechCast=${JSON.stringify(chamberMechBeat?.castIds)}, insideLoc=${chamberInsideBeat?.locationId}, light="${chamberLightFmt}", sound="${scrubbedChamberSound}"`
  );

  // 29.3 Desert Botanist (befe403c) & Phase 4 Continuity Validators: boots Medium Shot promotion + bootsLock, blocky style strip, Glowing blue pale blue collapse, under fading strip, ECU foreground placement, and all 6 new audit flags
  const botanistBible: StoryBible = {
    worldStyle: 'Retro low polygon pixelated graphics',
    styleFamily: classifyVisualStyleFamily('Retro low polygon pixelated graphics'),
    styleTag: 'Low polygon pixelated graphics.',
    colorPalette: 'Burnt ochre, grey granite, icy blue',
    lighting: 'Warm arid daylight from overhead',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'botanist',
        name: 'The Botanist',
        role: 'protagonist',
        visualLock: 'Tan canvas jumpsuit, heavy leather boots, worn leather utility belt, braided hair, tanned skin',
        shortLock: 'Tan canvas jumpsuit, heavy leather boots',
        bootsLock: 'Heavy brown leather boots caked in ochre dust',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'ancient_flower',
        name: 'Ancient Flower',
        shortLock: 'Glowing blue petal clusters with thin stem',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'desert_dunes',
        name: 'Desert Dunes',
        locationType: 'exterior',
        visualLock: 'Vast coarse orange sand dunes beneath clear sky',
        fixedElements: ['sand dunes'],
      },
      {
        id: 'icy_peak',
        name: 'Icy Peak',
        locationType: 'exterior',
        visualLock: 'Slick blue ice plateaus and jagged stone crags',
        fixedElements: ['ice plateau'],
      },
    ],
  };
  const bootsPromotedBeat = validateAndSanitizeBeat(
    {
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      locationId: 'desert_dunes',
      castIds: ['botanist'],
      lighting: 'warm yellow light',
      imagePrompt:
        'Heavy brown leather boots press deeply into the scorched orange sand dunes, kicking up gritty dust clouds.',
    },
    { beatIndex: 2, textSpan: 'scorched her boots', estimatedSeconds: 1.5 },
    botanistBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  const botanistCleanBeat = validateAndSanitizeBeat(
    {
      shotType: 'Close-Up',
      cameraAngle: 'high-angle',
      locationId: 'icy_peak',
      castIds: ['botanist'],
      visibleIds: ['ancient_flower'],
      lighting: 'cold blue light',
      imagePrompt:
        'The ground features blocky, low polygon pixelated geometry with distinct vertex surface details in icy blue tones throughout. The Botanist reaches toward the Glowing blue pale blue flower under fading.',
    },
    { beatIndex: 1, textSpan: 'where the ancient, glowing flower pulsed', estimatedSeconds: 2.0 },
    botanistBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  const ecuMidgroundInputScene: Scene[] = [
    {
      index: 1,
      narratorLine: 'The flower pulsed brightly.',
      estimatedSeconds: 2,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'The flower pulsed brightly.',
          estimatedSeconds: 2,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'eye-level',
          view: 'detail',
          locationId: 'icy_peak',
          imagePrompt:
            'Extreme Close-Up, eye-level, At Icy Peak under cold blue light, midground right, focused forward, The ancient flower pulses with vivid light across slick ice. Low polygon pixelated graphics. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const ecuPlacedVaried = enforcePlacementVariety(ecuMidgroundInputScene);
  const ecuPlacedStr = extractCanonicalPlacement(ecuPlacedVaried[0].beats[0].imagePrompt || '');

  // Audit synthetic scenes triggering all 6 new continuity validators
  const auditPhase4Scenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'She pulled the lever as gears turned.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'She pulled the lever',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'interior',
          locationId: 'stone_chamber',
          lighting: 'vertical shaft of bright warm light filtering down from above, soft ambient room light',
          castIds: ['girl'],
          imagePrompt:
            'Medium Shot, low-angle, Inside Ancient Stone Chamber under vertical shaft of bright warm light filtering down from above, soft ambient room light, foreground left, facing center, Heavy leather boots step across cracked stone while The Explorer pulls the corroded brass lever downward. Retro low-polygon 3D visuals. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'as gears turned.',
          estimatedSeconds: 2,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'eye-level',
          view: 'detail',
          locationId: 'hidden_wall_compartment',
          lighting: 'warm light',
          castIds: [],
          imagePrompt:
            'Extreme Close-Up, eye-level, Inside Hidden Wall Compartment under warm light, background right, facing center, Large wooden gears rotate sharply inside the recessed stone panel. Retro low-polygon 3D visuals. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'boots scorched in the sand',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'desert_dunes',
          lighting: 'warm daylight',
          castIds: ['botanist'],
          imagePrompt:
            'Medium Shot, low-angle, At Desert Dunes under warm daylight, foreground center, facing forward, Heavy brown leather boots sink into blistering ochre sand dunes under glowing blue pale blue glare. Details: Blue Whale: Massive body with dark tail flukes and pale barnacles. Retro low-polygon 3D visuals. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const combinedAuditBible: StoryBible = {
    ...chamberWithWallBible,
    locations: [...chamberWithWallBible.locations, ...botanistBible.locations, ...whaleWithAnatomyBible.locations],
  };
  auditPhase4Scenes[0].beats[2].locationId = 'internal_anatomy_cross_section';
  const phase4Issues = validateContinuityAndLedger(auditPhase4Scenes, combinedAuditBible, 'image', {
    yearStampEnabled: false,
  });
  const bootsDetOnly = (bootsPromotedBeat.imagePrompt.split('Details:')[1] || '').trim();
  assert(
    bootsPromotedBeat.shotType === 'Close-Up' &&
      bootsPromotedBeat.view === 'detail' &&
      /Heavy brown leather boots caked in ochre dust/i.test(bootsDetOnly) &&
      !/Tan canvas jumpsuit/i.test(bootsDetOnly) &&
      !/blocky,\s*low\s+polygon\s+pixelated\s+geometry/i.test(botanistCleanBeat.imagePrompt) &&
      !/glowing\s+blue\s+pale\s+blue/i.test(botanistCleanBeat.imagePrompt) &&
      !/under\s+fading/i.test(botanistCleanBeat.imagePrompt) &&
      ecuPlacedStr.startsWith('foreground') &&
      phase4Issues.some((i) => i.code === 'broken_field_order' && i.beatIndex === 2) &&
      phase4Issues.some((i) => i.code === 'wrong_view_lock' && i.beatIndex === 3) &&
      phase4Issues.some((i) => i.code === 'wrong_entity_detail_lock' && i.beatIndex === 3) &&
      phase4Issues.some((i) => i.code === 'palette_out_of_bounds' && i.beatIndex === 3) &&
      phase4Issues.some((i) => i.code === 'repeated_lighting_phrase' && i.beatIndex === 1) &&
      phase4Issues.some((i) => i.code === 'whereabouts_mismatch' && i.beatIndex === 2),
    phaseFourSuite,
    '29.3 Promotes pure boots Medium Shot to Close-Up+bootsLock, strips inline blocky/vertex leaks, collapses double colors, strips "under fading.", forces ECU to foreground, and catches all 6 continuity rules',
    `bootsShot=${bootsPromotedBeat.shotType}/${bootsPromotedBeat.view}, bootsDet="${bootsDetOnly}", bot="${botanistCleanBeat.imagePrompt.slice(0, 220)}", ecuPlaced="${ecuPlacedStr}", codes=${JSON.stringify(phase4Issues.map((i) => `${i.beatIndex}:${i.code}`))}`
  );

  // ============================================================================
  // 30. BLACK DEATH & MAGNA CARTA HISTORICAL AUDIT REGRESSIONS
  // ============================================================================
  const historicalSuite = '30. Black Death & Magna Carta Historical Audit Regressions';
  const blackDeathNarration = 'The year 1347 brought terror to Europe with the arrival of the Black Death across Sicilian docks and medieval cities.';
  const magnaCartaNarration = 'In 1215, English barons forced King John to sign the Magna Carta at Runnymede meadow.';
  const blackDeathArch = classifyStoryArchetype(blackDeathNarration);
  const magnaCartaArch = classifyStoryArchetype(magnaCartaNarration);
  assert(
    blackDeathArch === 'historical_documentary' && magnaCartaArch === 'historical_documentary',
    historicalSuite,
    '30.1 Correctly classifies historical narrations starting with "The year 1347" and "In 1215" as historical_documentary',
    `blackDeath=${blackDeathArch}, magnaCarta=${magnaCartaArch}`
  );

  // ============================================================================
  // 31. PHASE 4 EDGE-CASE & REPAIR ROLLBACK REGRESSIONS
  // ============================================================================
  const phase4EdgeSuite = '31. Phase 4 Edge-Case & Repair Rollback Regressions';

  // 31.1 Natural lighting descriptions (torchlight, starlight, lantern glow)
  const torchLit = formatLightSuffix('flickering amber torchlight');
  const starLit = formatLightSuffix('cool silver starlight');
  const lanternLit = formatLightSuffix('warm amber lantern glow');
  const torchDupFixed = formatLightSuffix('flickering amber torchlight light');
  const starDupFixed = formatLightSuffix('cool silver starlight light');
  const lightBible: StoryBible = {
    storyGist: 'At Strasbourg Street under flickering torchlight, a dancer kneels beside stone walls.',
    archetype: 'historical_documentary',
    styleFamily: 'photoreal',
    worldStyle: 'Gritty photorealism with deep shadows and worn textures',
    styleTag: 'Gritty photorealism with deep shadows.',
    colorPalette: 'Warm amber, dark slate, charcoal shadow',
    lighting: 'Flickering amber torchlight',
    events: ['Dancer kneels under torchlight'],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'dancer',
        name: 'Woman Dancer',
        role: 'Protagonist',
        visualLock: 'Gaunt woman in coarse brown linen shift, matted dark hair',
        shortLock: 'Gaunt woman in coarse brown linen shift',
        exteriorLock: 'Gaunt woman in coarse brown linen shift',
        signature: ['coarse brown linen shift', 'matted dark hair'],
        firstSceneIndex: 1,
      },
    ],
    props: [],
    locations: [
      {
        id: 'strasbourg_street',
        name: 'Strasbourg Street',
        locationType: 'exterior',
        visualLock: 'Narrow cobblestone path, timber-framed houses, damp stone walls',
        exteriorLock: 'Narrow cobblestone path, timber-framed houses',
        fixedElements: ['cobblestone path', 'timber-framed houses'],
      },
    ],
    motifs: ['iron wall brackets'],
  };
  const naturalLightScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Flickering torchlight and cool starlight fell across the empty cobblestone street.',
      estimatedSeconds: 7.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Flickering torchlight fell across the street.',
          estimatedSeconds: 2.5,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'strasbourg_street',
          lighting: 'flickering amber torchlight',
          castIds: ['dancer'],
          focusId: 'dancer',
          imagePrompt:
            'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground left, facing right toward the timber wall, Woman Dancer kneels onto wet cobblestones bracing both hands at her knees while flickering amber torchlight from wall torches illuminates her brow. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'and cool starlight washed the distant rooftops.',
          estimatedSeconds: 2.5,
          shotType: 'Wide Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'strasbourg_street',
          lighting: 'cool silver starlight',
          castIds: ['dancer'],
          focusId: 'dancer',
          imagePrompt:
            'Wide Shot, low-angle, At Strasbourg Street under cool silver starlight, midground right, facing forward toward the alley, Woman Dancer stands beside damp stone walls gripping her linen shawl while cool silver starlight and warm amber lantern glow trace the upper eaves. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'Shadows stretched along the stone.',
          estimatedSeconds: 2.5,
          shotType: 'Close-Up',
          cameraAngle: 'high-angle',
          view: 'exterior',
          locationId: 'strasbourg_street',
          lighting: 'flickering amber torchlight light',
          castIds: ['dancer'],
          focusId: 'dancer',
          imagePrompt:
            'Close-Up, high-angle, At Strasbourg Street under flickering amber torchlight light, foreground center, gazing downward toward wet cobbles, Woman Dancer steadies one palm on damp masonry as flickering amber torchlight light hits her coarse brown sleeve. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const natLightIssues = validateContinuityAndLedger(naturalLightScenes, lightBible, 'image', {
    yearStampEnabled: false,
  });
  const b1LightErrors = natLightIssues.filter(
    (i) => i.beatIndex === 1 && (i.code === 'body_too_short' || i.code === 'duplicate_light_word' || i.code === 'repeated_lighting_phrase')
  );
  const b2LightErrors = natLightIssues.filter(
    (i) => i.beatIndex === 2 && (i.code === 'body_too_short' || i.code === 'duplicate_light_word' || i.code === 'repeated_lighting_phrase')
  );
  const b3DupLightCaught = natLightIssues.some(
    (i) => i.beatIndex === 3 && (i.code === 'duplicate_light_word' || i.code === 'repeated_lighting_phrase')
  );
  assert(
    torchLit === 'flickering amber torchlight' &&
      starLit === 'cool silver starlight' &&
      lanternLit === 'warm amber lantern glow' &&
      torchDupFixed === 'flickering amber torchlight' &&
      starDupFixed === 'cool silver starlight' &&
      b1LightErrors.length === 0 &&
      b2LightErrors.length === 0 &&
      b3DupLightCaught,
    phase4EdgeSuite,
    '31.1 Preserves torchlight, starlight, and lantern glow as valid natural lighting while collapsing/flagging duplicate light-word suffixes',
    `torch="${torchLit}", dupFixed="${torchDupFixed}", b1=${b1LightErrors.length}, b2=${b2LightErrors.length}, b3Caught=${b3DupLightCaught}`
  );

  // 31.2 Title-card exemptions
  const titleCard1215 =
    'An upper-third title card reads "1215" in clean archival sans serif, declared yellow, on a dark matte slate banner.';
  const titleCard1518 =
    'An upper-third title card reads "1518" in clean archival sans serif, flickering amber, on a dark matte slate banner.';
  TITLE_CARD_SENTENCE_RE.lastIndex = 0;
  const matches1215 = TITLE_CARD_SENTENCE_RE.test(titleCard1215);
  TITLE_CARD_SENTENCE_RE.lastIndex = 0;
  const matches1518 = TITLE_CARD_SENTENCE_RE.test(titleCard1518);
  TITLE_CARD_SENTENCE_RE.lastIndex = 0;
  const meadowBible: StoryBible = {
    storyGist: 'In 1215, Runnymede Meadow stretches beneath overcast skies.',
    archetype: 'historical_documentary',
    styleFamily: 'stylized_3d',
    worldStyle: 'Low polygon, flat shaded, faceted terrain feel',
    styleTag: 'Low polygon, flat shaded.',
    colorPalette: 'Muted green, dark slate, declared yellow',
    lighting: 'Warm afternoon sunlight',
    events: ['Empty meadow establishing frame'],
    withheld: [],
    forbidden: [],
    assumptions: [],
    openingPlace: { name: 'Runnymede Meadow', visualLock: 'Wide grassy meadow, low polygon terrain' },
    cast: [],
    props: [],
    locations: [
      {
        id: 'runnymede_meadow',
        name: 'Runnymede Meadow',
        locationType: 'exterior',
        visualLock: 'Wide grassy meadow, low polygon terrain, shallow riverbank',
        exteriorLock: 'Wide grassy meadow, low polygon terrain',
        fixedElements: ['grassy meadow', 'shallow riverbank'],
      },
    ],
    motifs: ['parchment'],
  };
  const titleCardScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'In 1215, English barons forced King John to sign the Magna Carta at Runnymede meadow.',
      estimatedSeconds: 4.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In 1215,',
          estimatedSeconds: 1.5,
          shotType: 'Wide Establishing',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'runnymede_meadow',
          lighting: 'warm afternoon sunlight',
          yearStamp: '1215',
          castIds: [],
          imagePrompt: `Wide Establishing, eye-level, At Runnymede Meadow under warm afternoon sunlight, background left, facing the open sweep of Runnymede Meadow, uninhabited exterior view displaying wide grassy meadow, low polygon terrain, bathed in warm sunlight beneath empty skies with zero figures present. ${titleCard1215} Details: Runnymede Meadow: Wide grassy meadow, low polygon terrain. Low polygon, flat shaded. Vertical 9:16 portrait composition. --ar 9:16`,
        },
        {
          beatIndex: 2,
          textSpan: 'English barons forced King John to sign the Magna Carta at Runnymede meadow.',
          estimatedSeconds: 3.0,
          shotType: 'Wide Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'runnymede_meadow',
          lighting: 'warm afternoon sunlight',
          castIds: [],
          imagePrompt:
            'Wide Shot, low-angle, At Runnymede Meadow under warm afternoon sunlight, midground right, angled toward the riverbank, uninhabited damp grassy meadow and flat low polygon slope stretch beside wind-rippled reeds illuminated brightly from the upper left by afternoon sunlight. Details: Runnymede Meadow: Wide grassy meadow, low polygon terrain. Low polygon, flat shaded. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const titleCardIssues = validateContinuityAndLedger(titleCardScenes, meadowBible, 'image', {
    yearStampEnabled: true,
    expectedYearStamp: '1215',
    expectedYearTarget: { sceneIndex: 1, beatIndex: 1 },
  });
  const cardFalsePositives = titleCardIssues.filter(
    (i) =>
      i.beatIndex === 1 &&
      (i.code === 'text_or_argument_leak' ||
        i.code === 'cutoff_fragment' ||
        i.code === 'missing_year_stamp' ||
        i.code === 'short_tail_sentence')
  );
  assert(
    matches1215 && matches1518 && cardFalsePositives.length === 0,
    phase4EdgeSuite,
    '31.2 Exempts archival upper-third title card sentences from text leak, cutoff, missing stamp, and short-sentence false positives',
    `m1215=${matches1215}, m1518=${matches1518}, falsePos=${JSON.stringify(cardFalsePositives.map((i) => i.code))}`
  );

  // 31.3 Mental-state sanitization at Step 2
  const sanitizedLockStep2 = sanitizePoseNeutralLock(
    sanitizeMentalStatesToVisibleCues('weary customer, grief-stricken eyes, melancholic realization, contemplation', false),
    12
  );
  let step2MentalBibleChecked = false;
  const origFetchStep2 = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body || '');
      let payload: any = {};
      if (bodyStr.includes('Produce the JSON Story Bible')) {
        payload = {
          storyGist: 'The customer enters the quiet workshop with a brass locket.',
          archetype: 'single_character_drama',
          styleFamily: 'photoreal',
          worldStyle: 'Macro photography, sepia tones',
          styleTag: 'Macro photography, sepia tones.',
          colorPalette: 'Warm amber, dark wood, tarnished brass',
          cast: [
            {
              id: 'customer',
              name: 'The Customer',
              role: 'Visitor',
              visualLock: 'Wearer in dark wool cloak, grief-stricken face, quiet realization, worn scarf',
              shortLock: 'Visitor in dark wool cloak with predatory focus',
              exteriorLock: 'Visitor in dark wool cloak, quiet contemplation',
              interiorLock: 'Visitor in dark wool cloak, profound acceptance',
              signature: ['dark wool cloak', 'melancholy realization', 'tattered scarf'],
              firstSceneIndex: 1,
            },
          ],
          props: [],
          locations: [
            {
              id: 'antique_workshop',
              name: 'Antique Workshop',
              locationType: 'interior',
              visualLock: 'Stone walls, wooden workbenches, shelves of brass gears',
              interiorLock: 'Stone walls, wooden workbenches, shelves of brass gears',
              fixedElements: ['wooden workbenches', 'stone walls'],
            },
          ],
          motifs: ['brass gears'],
          whereabouts: [
            {
              sceneIndex: 1,
              castId: 'customer',
              castName: 'The Customer',
              locationId: 'antique_workshop',
              place: 'Antique Workshop',
              insideOutside: 'inside',
              suited: 'suited',
            },
          ],
        };
      } else {
        payload = {
          scenes: [
            {
              sceneIndex: 1,
              effectLevel: 1,
              beats: [
                {
                  beatIndex: 1,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  view: 'interior',
                  focusId: 'customer',
                  lighting: 'warm amber lantern light',
                  castIds: ['customer'],
                  locationId: 'antique_workshop',
                  visibleIds: [],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt:
                    'Inside Antique Workshop under warm amber lantern light, midground center, facing the workbench, The Customer stands beside dark wood shelves lowering a tarnished brass cuff while warm amber lantern light highlights rough wool sleeve creases.',
                },
              ],
            },
          ],
        };
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const step2Result = await executeDirectPipeline(
      {
        story: 'The visitor stepped inside the silent antique workshop.',
        characterStyle: 'Macro photography, sepia tones',
        format: 'short',
        platform: 'tiktok',
        durationMode: 'automatic',
        generationMode: 'image',
        yearStamp: false,
      },
      'mock-step2-key'
    );
    const cust = step2Result.storyBible?.cast.find((c) => c.id === 'customer');
    const lockText = `${cust?.visualLock || ''} ${cust?.shortLock || ''} ${cust?.exteriorLock || ''} ${cust?.interiorLock || ''} ${(cust?.signature || []).join(' ')}`;
    step2MentalBibleChecked =
      Boolean(cust) &&
      !/\b(?:grief-stricken|realization|contemplation|acceptance|predatory\s+focus)\b/i.test(lockText) &&
      /\bdark wool cloak\b/i.test(cust?.visualLock || '');
  } finally {
    globalThis.fetch = origFetchStep2;
  }
  assert(
    !/\b(?:grief-stricken|realization|contemplation|melancholic)\b/i.test(sanitizedLockStep2) && step2MentalBibleChecked,
    phase4EdgeSuite,
    '31.3 Sanitizes mental-state descriptors into visible physical cues during Step 2 Story Bible construction',
    `step2Lock="${sanitizedLockStep2}", e2eClean=${step2MentalBibleChecked}`
  );

  // 31.4 Malformed lock fragments (from wood-wide-web issues & bare/dangling tokens)
  const malformedDangling = 'Gnarled wood-like body, pale, knotted wood limbs, slender';
  const malformedConnector = 'skeletal anatomy, dark, face, skeletal limbs and';
  const cleanDropped = dropMalformedLockFragments(malformedDangling);
  const brokenAuditScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'The elder tree entity stands rooted in damp forest soil.',
      estimatedSeconds: 3.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'The elder tree entity stands rooted in damp forest soil.',
          estimatedSeconds: 3.5,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'strasbourg_street',
          lighting: 'dappled sunlight',
          castIds: ['dancer'],
          focusId: 'dancer',
          imagePrompt:
            'Medium Shot, eye-level, At Strasbourg Street under dappled sunlight, foreground left, facing forward, Woman Dancer stands beside weathered cobblestones gripping her coarse linen sleeve softly illuminated by warm dappled sunlight from above. Details: Woman Dancer: gnarled wood-like body, posture. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const malformedIssues = validateContinuityAndLedger(brokenAuditScenes, lightBible, 'image', {
    yearStampEnabled: false,
  });
  assert(
    hasMalformedLockFragment(malformedDangling) &&
      hasMalformedLockFragment(malformedConnector) &&
      !/\bslender\b/i.test(cleanDropped) &&
      !/,\s*pale\s*,/i.test(cleanDropped) &&
      /Gnarled wood-like body/i.test(cleanDropped) &&
      malformedIssues.some((i) => i.code === 'broken_lock_or_sentence'),
    phase4EdgeSuite,
    '31.4 Detects and drops malformed single-word/connector/bare lock fragments and flags broken_lock_or_sentence in audit',
    `cleanDropped="${cleanDropped}", flagged=${malformedIssues.some((i) => i.code === 'broken_lock_or_sentence')}`
  );

  // 31.5 Spliced body text, cutoff tails, and sub-1.0s beats
  const cutoffFixed = stripTrailingCutoffFragment('Both decaying hands shiver slightly under the cold, diffuse,');
  const cutoffRestored = repairOrDropCutoffSentences(
    'He reaches toward the.',
    'He reaches toward the iron door latch.',
    () => true
  );
  const sanitizedCutoffBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'strasbourg_street',
      lighting: 'flickering amber torchlight',
      castIds: ['dancer'],
      focusId: 'dancer',
      imagePrompt:
        'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground right, facing left, Woman Dancer steps carefully across damp cobbles wearing her coarse brown linen shift casting sharp.',
    },
    {
      beatIndex: 1,
      textSpan: 'Woman Dancer stepped across wet cobblestones.',
      estimatedSeconds: 3.0,
    },
    lightBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  const cutoffAuditScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'The dancer froze on the wet cobblestones.',
      estimatedSeconds: 3.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'The dancer froze on the wet cobblestones.',
          estimatedSeconds: 3.0,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'strasbourg_street',
          lighting: 'flickering amber torchlight',
          castIds: ['dancer'],
          focusId: 'dancer',
          imagePrompt:
            'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground left, facing forward, Woman Dancer braces against timber siding beside damp cobbles while flickering torchlight hits her linen shift under fading. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const cutoffAuditIssues = validateContinuityAndLedger(cutoffAuditScenes, lightBible, 'image', {
    yearStampEnabled: false,
  });
  const mergedSubSecond = mergeSubSecondNonClauseBeats(['King John', 'faced a fierce rebellion across England.']);
  const preservedDateSubSecond = mergeSubSecondNonClauseBeats(['In 1215,', 'English barons forced King John to sign the charter.']);
  const splitCharters = splitSentenceIntoPhraseBeats('In 1215, English barons forced King John to sign.');
  assert(
    !/diffuse,\s*$/i.test(cutoffFixed) &&
      cutoffRestored === 'He reaches toward the iron door latch.' &&
      !/casting\s+sharp\.?$/i.test(sanitizedCutoffBeat.imagePrompt) &&
      cutoffAuditIssues.some((i) => i.code === 'cutoff_fragment') &&
      mergedSubSecond.length === 1 &&
      preservedDateSubSecond.length === 2 &&
      preservedDateSubSecond[0] === 'In 1215,' &&
      verifySceneBeatsJoinToNarration('In 1215, English barons forced King John to sign.', splitCharters).valid,
    phase4EdgeSuite,
    '31.5 Cleans spliced/cutoff tails, flags cutoff_fragment in audit, merges sub-1.0s non-clauses, and keeps standalone date beats lossless',
    `cutoffFixed="${cutoffFixed}", mergedLen=${mergedSubSecond.length}, dateKept=${preservedDateSubSecond[0]}`
  );

  // 31.6 Paired-location cross-cutting (opposing trenches & disjoint cutaway vs same-cast switch)
  const pairedPlanned = [
    {
      index: 1,
      narratorLine: "In winter, opposing trenches stretched across No Man's Land.",
      estimatedSeconds: 3.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: "In winter, opposing trenches stretched across No Man's Land.",
          estimatedSeconds: 3.0,
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'Both sides huddled inside their own trenches watching frost settle.',
      estimatedSeconds: 6.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Both sides huddled inside their own trenches',
          estimatedSeconds: 3.0,
        },
        {
          beatIndex: 2,
          textSpan: 'watching frost settle.',
          estimatedSeconds: 3.0,
        },
      ],
    },
    {
      index: 3,
      narratorLine: 'At dawn, soldiers stepped out onto the frozen crater field.',
      estimatedSeconds: 3.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'At dawn, soldiers stepped out onto the frozen crater field.',
          estimatedSeconds: 3.0,
        },
      ],
    },
  ];
  const oppMeta = analyzeOppositeSidesNarrative(pairedPlanned);
  const pairedBible: StoryBible = {
    storyGist: "British and German soldiers face each other across No Man's Land before dawn.",
    archetype: 'historical_documentary',
    styleFamily: 'photoreal',
    worldStyle: 'Gritty historical realism',
    styleTag: 'Gritty historical realism.',
    colorPalette: 'Cold gray overcast, mud brown, muted wool',
    lighting: 'Overcast winter light',
    events: ['Opposing trenches face off', 'Soldiers step onto frozen crater field'],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'british_soldier',
        name: 'British Soldier',
        role: 'Allied soldier',
        visualLock: 'Soldier in muddy brown wool greatcoat, flat steel helmet',
        shortLock: 'Soldier in muddy brown wool greatcoat',
        exteriorLock: 'Soldier in muddy brown wool greatcoat, flat steel helmet',
        firstSceneIndex: 1,
      },
      {
        id: 'german_soldier',
        name: 'German Soldier',
        role: 'German soldier',
        visualLock: 'Soldier in tattered grey wool tunic, spiked helmet',
        shortLock: 'Soldier in tattered grey wool tunic',
        exteriorLock: 'Soldier in tattered grey wool tunic, spiked helmet',
        firstSceneIndex: 2,
      },
    ],
    props: [],
    locations: [
      {
        id: 'british_trench',
        name: 'British Trench',
        locationType: 'exterior',
        visualLock: 'Timber-shored muddy trench, stacked sandbags, frost-rimed duckboards',
        exteriorLock: 'Timber-shored muddy trench, stacked sandbags',
        fixedElements: ['sandbags', 'duckboards'],
      },
      {
        id: 'german_trench',
        name: 'German Trench',
        locationType: 'exterior',
        visualLock: 'Log-reinforced chalk trench, wooden firing step, barbed wire parapet',
        exteriorLock: 'Log-reinforced chalk trench, wooden firing step',
        fixedElements: ['firing step', 'parapet'],
      },
      {
        id: 'no_mans_land',
        name: "No Man's Land",
        locationType: 'exterior',
        visualLock: 'Frozen shell craters, tangled barbed wire, frost-covered mud plain',
        exteriorLock: 'Frozen shell craters, tangled barbed wire',
        fixedElements: ['shell craters', 'barbed wire'],
      },
    ],
    motifs: ['frost'],
  };
  const compiledPairedBible = compileStoryBeatLedger(pairedBible, pairedPlanned, false);
  const scene2LedgerLocs = (compiledPairedBible.beatLedger || [])
    .filter((e) => e.sceneIndex === 2)
    .map((e) => e.locationId);
  const pairedCrosscutScenes: Scene[] = [
    {
      index: 1,
      narratorLine: pairedPlanned[0].narratorLine,
      estimatedSeconds: 3.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: pairedPlanned[0].narratorLine,
          estimatedSeconds: 3.0,
          shotType: 'Wide Establishing',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'no_mans_land',
          lighting: 'overcast winter light',
          castIds: [],
          imagePrompt:
            "Wide Establishing, eye-level, At No Man's Land under overcast winter light, background center, facing the cratered horizon, uninhabited frost-covered mud plain with frozen shell craters and rusted barbed wire under cold gray overcast light with zero figures present. Details: No Man's Land: Frozen shell craters, tangled barbed wire. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16",
        },
      ],
    },
    {
      index: 2,
      narratorLine: pairedPlanned[1].narratorLine,
      estimatedSeconds: 6.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Both sides huddled inside their own trenches',
          estimatedSeconds: 3.0,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'british_trench',
          lighting: 'overcast winter light',
          castIds: ['british_soldier'],
          focusId: 'british_soldier',
          imagePrompt:
            'Medium Shot, eye-level, At British Trench under overcast winter light, foreground left, facing forward toward the sandbag wall, British Soldier crouches beside timber shoring pressing both gloved hands near his wool collar under cold overcast winter light. Details: British Soldier: Soldier in muddy brown wool greatcoat. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'watching frost settle.',
          estimatedSeconds: 3.0,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'german_trench',
          lighting: 'overcast winter light',
          castIds: ['german_soldier'],
          focusId: 'german_soldier',
          imagePrompt:
            'Medium Shot, low-angle, At German Trench under overcast winter light, midground right, facing rightward across timber logs, German Soldier stands along the wooden firing step gripping his grey coat lapel beneath cold overcast winter light. Details: German Soldier: Soldier in tattered grey wool tunic. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
    {
      index: 3,
      narratorLine: pairedPlanned[2].narratorLine,
      estimatedSeconds: 3.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: pairedPlanned[2].narratorLine,
          estimatedSeconds: 3.0,
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'no_mans_land',
          lighting: 'overcast winter light',
          castIds: ['british_soldier', 'german_soldier'],
          focusId: 'british_soldier',
          imagePrompt:
            "Wide Shot, eye-level, At No Man's Land under overcast winter light, midground center, facing one another, British Soldier and German Soldier stand motionless in frozen mud craters with lowered empty hands under cold overcast winter light. Details: British Soldier: Soldier in muddy brown wool greatcoat. German Soldier: Soldier in tattered grey wool tunic. Gritty historical realism. Vertical 9:16 portrait composition. --ar 9:16",
        },
      ],
    },
  ];
  const disjointPairedIssues = validateContinuityAndLedger(pairedCrosscutScenes, pairedBible, 'image', {
    yearStampEnabled: false,
  });
  const badSameCastSwitchScenes: Scene[] = pairedCrosscutScenes.map((sc) =>
    sc.index !== 2
      ? sc
      : {
          ...sc,
          beats: sc.beats.map((b, idx) =>
            idx === 1 ? { ...b, castIds: ['british_soldier'], focusId: 'british_soldier' } : b
          ),
        }
  );
  const sameCastSwitchIssues = validateContinuityAndLedger(badSameCastSwitchScenes, pairedBible, 'image', {
    yearStampEnabled: false,
  });
  assert(
    oppMeta.hasOppositeSides &&
      oppMeta.firstMeetingSceneIndex === 3 &&
      scene2LedgerLocs.includes('british_trench') &&
      scene2LedgerLocs.includes('german_trench') &&
      !disjointPairedIssues.some((i) => i.sceneIndex === 2 && i.code === 'whereabouts_mismatch') &&
      sameCastSwitchIssues.some((i) => i.sceneIndex === 2 && i.code === 'whereabouts_mismatch'),
    phase4EdgeSuite,
    '31.6 Alternates paired opposing locations via cross-cutting without false mid-scene switch errors while catching same-cast unmotivated jumps',
    `s2Locs=${JSON.stringify(scene2LedgerLocs)}, disjointWhereabouts=${disjointPairedIssues.filter((i) => i.code === 'whereabouts_mismatch').length}, sameCastCaught=${sameCastSwitchIssues.some((i) => i.code === 'whereabouts_mismatch')}`
  );

  // 31.7 Repair loop advisory warning gate, destructive-repair rollback, and bounded max-2-pass cap
  const cleanRepairTestScene: Scene = {
    index: 1,
    narratorLine: 'Woman Dancer knelt in the torchlit street.',
    estimatedSeconds: 3.0,
    beats: [
      {
        beatIndex: 1,
        textSpan: 'Woman Dancer knelt in the torchlit street.',
        estimatedSeconds: 3.0,
        shotType: 'Medium Shot',
        cameraAngle: 'eye-level',
        view: 'exterior',
        locationId: 'strasbourg_street',
        lighting: 'flickering amber torchlight',
        castIds: ['dancer'],
        focusId: 'dancer',
        imagePrompt:
          'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground left, facing right toward the timber wall, Woman Dancer kneels onto wet cobblestones bracing both hands at her knees while flickering amber torchlight from wall torches illuminates her brow. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
      },
    ],
  };
  const brokenShortScene: Scene = {
    index: 1,
    narratorLine: 'Woman Dancer knelt in the torchlit street.',
    estimatedSeconds: 3.0,
    beats: [
      {
        beatIndex: 1,
        textSpan: 'Woman Dancer knelt in the torchlit street.',
        estimatedSeconds: 3.0,
        shotType: 'Medium Shot',
        cameraAngle: 'eye-level',
        view: 'exterior',
        locationId: 'strasbourg_street',
        lighting: 'flickering amber torchlight',
        castIds: ['dancer'],
        focusId: 'dancer',
        imagePrompt:
          'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground left, Woman Dancer stands on stones. Details: Woman Dancer: Gaunt woman in coarse brown linen shift. Gritty photorealism with deep shadows. Vertical 9:16 portrait composition. --ar 9:16',
      },
    ],
  };
  const repairReq: GenerateStoryRequest = {
    story: 'Woman Dancer knelt in the torchlit street.',
    characterStyle: 'Gritty photorealism with deep shadows',
    format: 'short',
    platform: 'tiktok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: false,
  };
  let advisoryCalls = 0;
  let rollbackCalls = 0;
  let improveCalls = 0;
  let repairMode: 'advisory' | 'rollback' | 'improve' = 'advisory';
  const origFetchRepair = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      if (repairMode === 'advisory') {
        advisoryCalls++;
        return new Response('{}', { status: 200 });
      }
      if (repairMode === 'rollback') {
        rollbackCalls++;
        const worsePayload = {
          scenes: [
            {
              sceneIndex: 1,
              effectLevel: 1,
              beats: [
                {
                  beatIndex: 1,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  view: 'exterior',
                  focusId: 'dancer',
                  lighting: 'flickering amber torchlight',
                  castIds: ['dancer'],
                  locationId: 'strasbourg_street',
                  visibleIds: [],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt:
                    'Medium Shot, eye-level, At Strasbourg Street under flickering amber torchlight, foreground left, brokenCamelToken proving this is a bad short prompt.',
                },
              ],
            },
          ],
        };
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(worsePayload) }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      improveCalls++;
      const cleanPayload = {
        scenes: [
          {
            sceneIndex: 1,
            effectLevel: 1,
            beats: [
              {
                beatIndex: 1,
                shotType: 'Medium Shot',
                cameraAngle: 'eye-level',
                view: 'exterior',
                focusId: 'dancer',
                lighting: 'flickering amber torchlight',
                castIds: ['dancer'],
                locationId: 'strasbourg_street',
                visibleIds: [],
                showsKeyAction: true,
                showsActors: true,
                imagePrompt: cleanRepairTestScene.beats[0].imagePrompt,
              },
            ],
          },
        ],
      };
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(cleanPayload) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    repairMode = 'advisory';
    const warningOnlyOut = await repairFlaggedStoryboardBeats(
      [cleanRepairTestScene],
      [
        {
          sceneIndex: 1,
          beatIndex: 1,
          severity: 'warning',
          code: 'repeated_composition',
          message: 'Advisory placement nudge only',
        },
      ],
      lightBible,
      repairReq,
      'mock-repair-key',
      undefined,
      undefined,
      { validationOptions: { yearStampEnabled: false } }
    );

    repairMode = 'rollback';
    const preErrorsForBroken = validateContinuityAndLedger([brokenShortScene], lightBible, 'image', {
      yearStampEnabled: false,
    });
    const rolledBackOut = await repairFlaggedStoryboardBeats(
      [brokenShortScene],
      preErrorsForBroken,
      lightBible,
      repairReq,
      'mock-repair-key',
      undefined,
      undefined,
      { validationOptions: { yearStampEnabled: false } }
    );

    repairMode = 'improve';
    const improvedOut = await repairFlaggedStoryboardBeats(
      [brokenShortScene],
      preErrorsForBroken,
      lightBible,
      repairReq,
      'mock-repair-key',
      undefined,
      undefined,
      { validationOptions: { yearStampEnabled: false } }
    );
    const postImprovedErrors = validateContinuityAndLedger(improvedOut, lightBible, 'image', {
      yearStampEnabled: false,
    }).filter((i) => i.severity !== 'warning');

    assert(
      advisoryCalls === 0 &&
        warningOnlyOut[0].beats[0].imagePrompt === cleanRepairTestScene.beats[0].imagePrompt &&
        rollbackCalls === 1 &&
        rolledBackOut[0].beats[0].imagePrompt === brokenShortScene.beats[0].imagePrompt &&
        improveCalls === 1 &&
        postImprovedErrors.length === 0,
      phase4EdgeSuite,
      '31.7 Skips advisory warnings, rolls back non-improving repairs with oscillation guard, and keeps strict error-reducing repairs',
      `advCalls=${advisoryCalls}, rollbackCalls=${rollbackCalls}, improveCalls=${improveCalls}, postErrs=${postImprovedErrors.length}`
    );
  } finally {
    globalThis.fetch = origFetchRepair;
  }

  // 31.8 Botanist storyboard audit regressions (noun echo, mental cues, near-dup collapse, period-after-gaze, ECU bench exclusion, middle stub audit, surrounding_forest)
  const nounEchoOut = sanitizeSoundWordsForImagePrompt(
    "revealing the hiker's echo and an echo across mist while boots echo."
  );
  const mentalCueOut = sanitizeMentalStatesToVisibleCues(
    'weary expression, bewilderment, dawning horror, captivated, fearful face'
  );
  const wearyShouldersOut = sanitizeMentalStatesToVisibleCues('Slumped weary shoulders leaning over potted soil');
  const nearDupCollapsed = deduplicatePromptSentences(
    'Intertwined, thick tree roots violently smash through the iron-framed glass roof, creating a claustrophobic wooden cage. Twisted ancient roots pierce the greenhouse glass roof, plunging the workspace into a claustrophobic cage of dark, damp timber.'
  );
  const nearDupSentenceCount = nearDupCollapsed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean).length;

  const botanistAuditBible: StoryBible = {
    worldStyle: 'Painterly twilight illustration with damp moss greens',
    styleFamily: 'illustration_2d',
    colorPalette: 'damp moss green, muted earth brown, cool blue',
    archetype: 'character_narrative',
    openingPlace: {
      locationId: 'greenhouse',
      name: 'Victorian Greenhouse',
      visualLock: 'Iron-framed glass greenhouse crowded with misted terracotta pots',
    },
    lighting: 'Cool overcast greenhouse light filtering through misty panes',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'botanist',
        name: 'The Botanist',
        role: 'protagonist',
        visualLock: 'Woman in a mud-streaked canvas apron and rolled linen sleeves',
        shortLock: 'Mud-streaked canvas apron, rolled linen sleeves',
        handsLock: 'Soil-stained bare fingers smudged with dark loam',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'mimic_fern',
        name: 'Mimic Fern',
        shortLock: 'Serrated emerald fern frond curled in dark terracotta pot',
        firstSceneIndex: 1,
      },
      {
        id: 'potting_bench',
        name: 'Potting Bench',
        shortLock: 'Weathered timber potting bench dusted with damp soil',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'greenhouse',
        name: 'Victorian Greenhouse',
        locationType: 'interior',
        visualLock: 'Iron-framed glass greenhouse crowded with misted terracotta pots',
        fixedElements: ['iron-framed glass roof', 'terracotta pots'],
      },
    ],
  };

  const periodGazeSanitized = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      focusId: 'botanist',
      lighting: 'cool misty skylight',
      castIds: ['botanist'],
      locationId: 'greenhouse',
      visibleIds: ['mimic_fern'],
      showsKeyAction: true,
      showsActors: true,
      imagePrompt:
        'Medium Shot, eye-level, At Victorian Greenhouse under cool misty skylight, foreground left, gazing downward at the bench. The Botanist lifts a damp clay pot toward cool overcast skylight with soil-stained fingers. Details: The Botanist: Mud-streaked canvas apron, rolled linen sleeves. Painterly twilight illustration with damp moss greens.',
    },
    { beatIndex: 1, textSpan: 'She noticed the strange fern on her bench.', estimatedSeconds: 3.0 },
    botanistAuditBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );

  const ecuMimicFernCompiled = compileBeatFromSlots(
    {
      beatIndex: 1,
      subjectPlacement: 'Mimic Fern isolated at frame center',
      physicalAction: 'coiling serrated emerald fronds tremble gently beneath condensed water droplets',
      beatCue: 'cool misty skylight catching damp soil grains',
    },
    { beatIndex: 1, textSpan: 'Its serrated leaves pulsed softly.', estimatedSeconds: 2.5 },
    botanistAuditBible,
    {
      sceneIndex: 1,
      beatIndex: 1,
      locationId: 'greenhouse',
      view: 'interior',
      lighting: 'cool misty skylight',
      castIds: [],
      focusId: 'mimic_fern',
      visibleIds: ['mimic_fern', 'potting_bench'],
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
    },
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'Its serrated leaves pulsed softly.',
    }
  );

  const middleStubScene: Scene = {
    index: 1,
    narratorLine: 'The botanist freezes beside the bench as dark tendrils curl.',
    estimatedSeconds: 3.5,
    beats: [
      {
        beatIndex: 1,
        textSpan: 'The botanist freezes beside the bench as dark tendrils curl.',
        estimatedSeconds: 3.5,
        shotType: 'Medium Shot',
        cameraAngle: 'eye-level',
        view: 'interior',
        locationId: 'greenhouse',
        lighting: 'cool misty skylight',
        castIds: ['botanist'],
        focusId: 'botanist',
        imagePrompt:
          'Medium Shot, eye-level, At Victorian Greenhouse under cool misty skylight, foreground left, facing toward the bench, The Botanist lowers one mud-stained palm beside a curved terracotta rim as mist thickens near the iron mullions. The botanist stands. Thick droplets cling tightly along the dark fern stem above the soil. Details: The Botanist: Mud-streaked canvas apron, rolled linen sleeves. Victorian Greenhouse: Iron-framed glass greenhouse crowded with misted terracotta pots. Painterly twilight illustration with damp moss greens. Vertical 9:16 portrait composition. --ar 9:16',
      },
    ],
  };
  const middleStubIssues = validateContinuityAndLedger([middleStubScene], botanistAuditBible, 'image', {
    yearStampEnabled: false,
  });

  const botanistForestPlanned: PlannedClipScene[] = [
    {
      index: 1,
      narratorLine: 'As she nurtures it, the trees begin to shift their positions, trapping her in a labyrinth of her own making.',
      estimatedSeconds: 4.0,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'As she nurtures it, the trees begin to shift their positions, trapping her in a labyrinth of her own making.',
          estimatedSeconds: 4.0,
        },
      ],
    },
  ];
  const botanistMissingSettings = detectMissingSettingNames(botanistAuditBible, botanistForestPlanned);

  assert(
    nounEchoOut.includes("hiker's faint visual imprint") &&
      nounEchoOut.includes('an faint visual imprint') === false &&
      !nounEchoOut.includes("hiker's ripples") &&
      !/\becho\b/i.test(nounEchoOut) &&
      detectMentalStateWords(mentalCueOut).length === 0 &&
      wearyShouldersOut === 'Slumped weary shoulders leaning over potted soil' &&
      nearDupSentenceCount === 1 &&
      /gazing downward at the bench,\s*The Botanist/i.test(periodGazeSanitized.imagePrompt) &&
      !/\bgazing downward at the bench\./i.test(periodGazeSanitized.imagePrompt) &&
      ecuMimicFernCompiled.imagePrompt.includes('Mimic Fern:') &&
      !ecuMimicFernCompiled.imagePrompt.includes('Potting Bench:') &&
      middleStubIssues.some((i) => i.code === 'short_tail_sentence' && i.message.includes('The botanist stands.')) &&
      botanistMissingSettings.some((m) => m.id === 'surrounding_forest' && m.isInterior === false),
    phase4EdgeSuite,
    '31.8 Fixes noun echo preservation, mental cues, near-duplicate sentence collapse, period-after-gaze header, ECU bench exclusion, middle stub audit, and surrounding_forest detection',
    `nounEcho="${nounEchoOut}", nearDupCount=${nearDupSentenceCount}, ecuHasBench=${ecuMimicFernCompiled.imagePrompt.includes('Potting Bench:')}, middleStub=${middleStubIssues.some((i) => i.code === 'short_tail_sentence')}, forestQueued=${botanistMissingSettings.some((m) => m.id === 'surrounding_forest')}`
  );

  // 31.9 Part 1-2 Continuity & Budget fixes: demographic + garment colors, Close-Up outfit retention, Location survival under <35% Details cap
  const enrichedBotanistLock = enrichCastDemographicAndGarmentColors(
    'Canvas apron, wool sweater, trousers, muddy work boots, tangled dark hair',
    {
      name: 'Botanist',
      role: 'protagonist',
      visualLock: 'The botanist wears a worn canvas apron over a wool sweater and trousers, muddy work boots, tangled dark hair.',
    },
    'A reclusive botanist finds a rare fern. As she nurtures it, the trees begin to shift.',
    botanistAuditBible,
    14
  );
  const untouchedSoldiersLock = enrichCastDemographicAndGarmentColors(
    'Muddy olive-drab wool tunics, steel Brodie helmets',
    { name: 'British Soldiers', role: 'group', visualLock: 'Soldiers in olive-drab tunics' },
    'British Soldiers held the line.'
  );

  const botanistFaceCastMember = {
    id: 'botanist',
    name: 'Botanist',
    role: 'protagonist',
    visualLock: 'Woman with tangled dark hair, olive canvas apron, charcoal wool sweater, dark trousers, muddy work boots',
    shortLock: 'Woman, olive canvas apron, charcoal wool sweater, dark trousers, tangled dark hair',
    faceLock: 'Tangled dark hair, wide eyes',
  };
  const closeUpRetainsOutfit = pickBodyPartDetailLock(
    botanistFaceCastMember,
    'looks down with wide eyes at the glowing fern',
    'Close-Up'
  );
  const ecuStaysEyeTight = pickBodyPartDetailLock(
    botanistFaceCastMember,
    'dilated pupils reflect the pale flicker',
    'Extreme Close-Up'
  );

  const budgetBotanistBible: StoryBible = {
    ...botanistAuditBible,
    cast: [
      {
        ...botanistFaceCastMember,
        interiorLock: 'Woman, olive canvas apron, charcoal wool sweater, dark trousers, tangled dark hair',
        firstSceneIndex: 1,
      },
    ],
  };
  const mediumShotWithSetting = compileBeatFromSlots(
    {
      beatIndex: 1,
      subjectPlacement: 'Woman stands at midground left beside the weathered potting bench facing right',
      physicalAction: 'Botanist parts damp dark soil around the wooden potting bench with soil-stained fingers while mist drifts over clay pots',
      beatCue: 'cool overcast skylight filtering across rusted iron mullions and mossy shelves',
    },
    { beatIndex: 1, textSpan: 'She inspected the damp potting bench.', estimatedSeconds: 3.0 },
    budgetBotanistBible,
    {
      sceneIndex: 1,
      beatIndex: 1,
      locationId: 'greenhouse',
      view: 'interior',
      lighting: 'cool misty skylight',
      castIds: ['botanist'],
      focusId: 'botanist',
      visibleIds: [],
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
    },
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'A reclusive botanist inspects her bench.',
    }
  );
  const extractDetailsOnlySegment = (prompt: string): string => {
    const bodyWithoutTail = prompt.replace(/\s*Painterly twilight illustration[\s\S]*$/i, '').trim();
    const m = bodyWithoutTail.match(/\bDetails:\s*[\s\S]*$/i);
    return m ? m[0] : '';
  };
  const mediumDetailsSeg = extractDetailsOnlySegment(mediumShotWithSetting.imagePrompt);
  const mediumDetailsRatio = mediumDetailsSeg ? mediumDetailsSeg.length / Math.max(1, mediumShotWithSetting.imagePrompt.length) : 0;

  const propHeavyMedium = compileBeatFromSlots(
    {
      beatIndex: 2,
      subjectPlacement: 'Woman stands at midground left beside the weathered potting bench facing right',
      physicalAction: 'Botanist parts damp dark soil around the coiled Mimic Fern with soil-stained fingers while mist drifts over clay pots',
      beatCue: 'cool overcast skylight filtering across rusted iron mullions and mossy shelves',
    },
    { beatIndex: 2, textSpan: 'She noticed the strange fern on her bench.', estimatedSeconds: 3.0 },
    budgetBotanistBible,
    {
      sceneIndex: 1,
      beatIndex: 2,
      locationId: 'greenhouse',
      view: 'interior',
      lighting: 'cool misty skylight',
      castIds: ['botanist'],
      focusId: 'botanist',
      visibleIds: ['mimic_fern'],
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
    },
    {
      format: 'short',
      generationMode: 'image',
      isI2V: false,
      sceneIndex: 1,
      sceneNarration: 'A reclusive botanist finds a rare fern.',
    }
  );
  const propHeavyDetailsSeg = extractDetailsOnlySegment(propHeavyMedium.imagePrompt);
  const propHeavyRatio = propHeavyDetailsSeg ? propHeavyDetailsSeg.length / Math.max(1, propHeavyMedium.imagePrompt.length) : 0;

  assert(
    /\bwoman\b/i.test(enrichedBotanistLock) &&
      /\b(?:olive|tan)\s+canvas\s+apron\b/i.test(enrichedBotanistLock) &&
      /\b(?:charcoal|moss-green)\s+wool\s+sweater\b/i.test(enrichedBotanistLock) &&
      untouchedSoldiersLock === 'Muddy olive-drab wool tunics, steel Brodie helmets' &&
      /\bwoman\b/i.test(closeUpRetainsOutfit) &&
      /\b(?:olive\s+canvas\s+apron|charcoal\s+wool\s+sweater)\b/i.test(closeUpRetainsOutfit) &&
      !/\btrousers\b/i.test(closeUpRetainsOutfit) &&
      ecuStaysEyeTight === 'Tangled dark hair, wide eyes' &&
      mediumShotWithSetting.imagePrompt.includes('Victorian Greenhouse:') &&
      mediumShotWithSetting.imagePrompt.includes('Botanist:') &&
      /\bwoman\b/i.test(mediumDetailsSeg) &&
      /\b(?:apron|sweater)\b/i.test(mediumDetailsSeg) &&
      mediumDetailsRatio < 0.35 &&
      propHeavyRatio < 0.35,
    phase4EdgeSuite,
    '31.9 Enriches cast demographic & garment colors, retains Close-Up upper outfit while keeping ECU tight, and preserves Setting + Cast under <35% budget',
    `enriched="${enrichedBotanistLock}", cu="${closeUpRetainsOutfit}", ecu="${ecuStaysEyeTight}", det="${mediumDetailsSeg}", ratio=${mediumDetailsRatio.toFixed(3)}, propRatio=${propHeavyRatio.toFixed(3)}`
  );

  // 31.10 Part 3-4 Screen direction, Close-Up foreground + eye-level downward face reaction, waist-high bench posture & inline style-leak cleanup
  const p3RawScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'A reclusive botanist finds a rare fern.',
      estimatedSeconds: 4.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'A reclusive botanist',
          estimatedSeconds: 1.5,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'greenhouse',
          castIds: ['botanist'],
          focusId: 'botanist',
          imagePrompt:
            'Medium Shot, eye-level, Inside Victorian Greenhouse under cool misty skylight, midground left, facing right toward the bench, Botanist kneels before the potting bench while her soil-stained fingers part wet dark soil.',
        },
        {
          beatIndex: 2,
          textSpan: 'finds a rare fern',
          estimatedSeconds: 1.5,
          shotType: 'Medium Shot',
          cameraAngle: 'low-angle',
          view: 'interior',
          locationId: 'greenhouse',
          castIds: ['botanist'],
          focusId: 'botanist',
          imagePrompt:
            'Medium Shot, low-angle, Inside Victorian Greenhouse under cool misty skylight, foreground right, facing left toward the bench, Botanist steadies one elbow beside the clay pot as glowing spores rise.',
        },
        {
          beatIndex: 3,
          textSpan: 'that mimics human speech.',
          estimatedSeconds: 1.5,
          shotType: 'Close-Up',
          cameraAngle: 'high-angle',
          view: 'interior',
          locationId: 'greenhouse',
          castIds: ['botanist'],
          focusId: 'botanist',
          imagePrompt:
            'Close-Up, high-angle, Inside Victorian Greenhouse under cool misty skylight, midground center, looking down with wide eyes at the glowing fern, Botanist parts serrated fronds drifting cold mist.',
        },
      ],
    },
  ];
  const p3AuditRawIssues = validateContinuityAndLedger(p3RawScenes, budgetBotanistBible, 'image', {
    yearStampEnabled: false,
  });
  const p3Normalized = enforcePlacementVariety(p3RawScenes);
  const p3b1 = p3Normalized[0].beats[0];
  const p3b2 = p3Normalized[0].beats[1];
  const p3b3 = p3Normalized[0].beats[2];
  const p3b2Place = extractCanonicalPlacement(p3b2.imagePrompt || '');
  const p3b3Place = extractCanonicalPlacement(p3b3.imagePrompt || '');

  const styleLeakSanitized = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      focusId: 'botanist',
      lighting: 'cool misty skylight',
      castIds: ['botanist'],
      locationId: 'greenhouse',
      visibleIds: ['mimic_fern'],
      showsKeyAction: true,
      showsActors: true,
      imagePrompt:
        'Medium Shot, eye-level, Inside Victorian Greenhouse under cool misty skylight, foreground left, facing right toward the bench, Botanist recoils against the potting bench with raised fingers, bioluminescent blue spores illuminating her face, damp decaying wood and moss textures visible in the tight, dark, claustrophobic frame, deep, muted tones. Details: Botanist: Woman, olive canvas apron, charcoal wool sweater. Painterly twilight illustration with damp moss greens.',
    },
    { beatIndex: 1, textSpan: 'She was trapped inside the greenhouse.', estimatedSeconds: 3.0 },
    budgetBotanistBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );

  assert(
    p3AuditRawIssues.some((i) => /kneels beside a waist-high/i.test(i.message)) &&
      p3AuditRawIssues.some((i) => /flipped screen direction/i.test(i.message)) &&
      p3AuditRawIssues.some((i) => /Close-Up placement/i.test(i.message)) &&
      p3AuditRawIssues.some((i) => /should use eye-level instead of high-angle/i.test(i.message)) &&
      /\bleans forward before the potting bench\b/i.test(p3b1.imagePrompt || '') &&
      !/\bkneels\b/i.test(p3b1.imagePrompt || '') &&
      (p3b2Place.endsWith(' left') || p3b2Place.endsWith(' center')) &&
      /\bfacing right\b/i.test(p3b2.imagePrompt || '') &&
      p3b3Place.startsWith('foreground') &&
      p3b3.cameraAngle === 'eye-level' &&
      /^Close-Up,\s*eye-level/i.test(p3b3.imagePrompt || '') &&
      !/claustrophobic\s+frame|deep,?\s*muted\s+tones/i.test(
        (styleLeakSanitized.imagePrompt.split(/\bDetails:\s*/i)[0] || '')
      ) &&
      styleLeakSanitized.imagePrompt.includes('Painterly twilight illustration with damp moss greens.'),
    phase4EdgeSuite,
    '31.10 Preserves same-scene screen direction, keeps Close-Up foreground + eye-level downward face reaction, fixes waist-high bench kneel, and strips inline frame/tone leaks',
    `b1="${p3b1.imagePrompt}", b2Place="${p3b2Place}", b3Place="${p3b3Place}", b3Angle="${p3b3.cameraAngle}", leakOut="${styleLeakSanitized.imagePrompt.split(/\bDetails:\s*/i)[0]}"`
  );

  // ============================================================================
  // 32. ROBLOX LIE-COUNTER AUDIT & PIPELINE FIX REGRESSIONS
  // ============================================================================
  const robloxSuite = '32. Roblox Lie-Counter Storyboard Regressions';

  const rbxBible: StoryBible = {
    worldStyle: 'Roblox R6-style 3D animation with rigid blocky limbs, glossy plastic surfaces, and vibrant colors',
    styleFamily: classifyVisualStyleFamily('Roblox R6-style 3D animation'),
    styleTag: 'Glossy plastic 3D shapes, vibrant solid color surfaces.',
    colorPalette: 'vibrant red, bright blue, flat yellow, neutral beige, clean white',
    lighting: 'Omnidirectional soft light standard for Roblox environments',
    era: 'Contemporary Roblox-style digital world',
    spatialMap: 'Living Room connects through an open doorway to the Kitchen with red dining table.',
    cast: [
      {
        id: 'boy',
        name: 'Boy',
        role: 'protagonist',
        visualLock: 'Yellow stud head, blue plastic shirt, muted grey trousers, neutral decal face',
        shortLock: 'Yellow stud head, blue plastic shirt, muted grey trousers',
        handsLock: 'Rigid C-shaped plastic claw hands',
        faceLock: 'Yellow cylindrical stud head, 2D printed neutral decal face',
        firstSceneIndex: 1,
      },
      {
        id: 'maya',
        name: 'Maya',
        role: 'sister',
        visualLock: 'Yellow stud head, red plastic dress, blocky yellow shoes',
        shortLock: 'Yellow stud head, red plastic dress, blocky yellow shoes',
        handsLock: 'Rigid C-shaped plastic claw hands',
        faceLock: 'Yellow cylindrical stud head, 2D printed small smile, small smile decal',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'glowing_number',
        name: 'Glowing Number',
        shortLock: 'glowing red plastic digit',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'living_room',
        name: 'Living Room',
        locationType: 'interior',
        visualLock: 'beige floor, wooden block shelf, light blue sofa',
      },
      {
        id: 'kitchen',
        name: 'Kitchen',
        locationType: 'interior',
        visualLock: 'yellow walls, red table, grey tiled floor',
      },
      {
        id: 'bedroom',
        name: 'Bedroom',
        locationType: 'interior',
        visualLock: 'blue walls, blocky bed, wooden desk',
      },
    ],
    whereabouts: [],
    motifs: ['floating red digit', 'sealed flat mouth'],
    events: ['Boy stays at zero', 'Boy takes the blame'],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 32.1 "light blue sofa" must NOT be stripped or flagged as lighting_in_location_lock
  const keptLightBlueLoc = stripLightingFromLocationLock('beige floor, wooden block shelf, light blue sofa', 15);
  const lightBlueAudit = validateContinuityAndLedger(
    [
      {
        index: 5,
        narratorLine: 'Maya started sweating bullets inside the living room.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Maya started sweating bullets inside the living room.',
            estimatedSeconds: 3,
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            view: 'interior',
            locationId: 'living_room',
            lighting: 'warm indoor light',
            castIds: ['boy', 'maya'],
            imagePrompt:
              'Wide Shot, low-angle, Inside Living Room under warm indoor light, midground center, Boy stands left and Maya stands right on the beige floor beside the light blue sofa as cartoon sweat drops pop along Maya head. Details: Boy: Yellow stud head, blue plastic shirt, muted grey trousers. Maya: Yellow stud head, red plastic dress, blocky yellow shoes. Living Room: beige floor, wooden block shelf, light blue sofa. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    rbxBible,
    'image',
    { yearStampEnabled: false }
  );

  // 32.2 Strip internal "under bright," & dedupe "small small"; strip small smile / red number on clean zero beats
  const cutoffStripped = stripTrailingCutoffFragment(
    'Protagonist walks down a flat grey sidewalk, past blocky brown houses with yellow windows under bright, gazing calmly forward at the street ahead.'
  );
  const cutoffStillFlagged = isSentenceBrokenOrCutoff(
    'Protagonist walks down a flat grey sidewalk, past blocky brown houses with yellow windows under bright, gazing calmly forward.'
  );
  const dupWordClean = fixBrokenArticleLockGrammar('Yellow cylindrical stud head, 2D printed small small decal');
  const zeroCounterBeat = validateAndSanitizeBeat(
    {
      beatIndex: 5,
      shotType: 'Wide Establishing',
      cameraAngle: 'low-angle',
      view: 'interior',
      focusId: 'boy',
      locationId: 'kitchen',
      lighting: 'dim blue ambient light',
      castIds: ['boy'],
      visibleIds: ['boy', 'glowing_number'],
      showsKeyAction: true,
      showsActors: true,
      imagePrompt:
        'Wide Establishing, low-angle, Inside Kitchen under dim blue ambient light, midground left, looking forward, Boy sits calmly at the table while a singular glowing white zero floats perfectly still above his yellow stud head. Details: Boy: Yellow stud head, blue plastic shirt, muted grey trousers, red number. Glowing Number: glowing red plastic digit. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 5, textSpan: 'and stay at a clean zero.', estimatedSeconds: 2.6 },
    rbxBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  const panicMayaBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      focusId: 'maya',
      locationId: 'living_room',
      lighting: 'neutral light',
      castIds: ['maya'],
      showsKeyAction: true,
      showsActors: true,
      imagePrompt:
        'Close-Up, eye-level, Inside Living Room under neutral light, foreground center, gazing downward, Maya widens her 2D printed eyes in intense panic as her plastic torso shivers beside the sofa. Details: Maya: Yellow cylindrical stud head, 2D printed small smile, small smile decal. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 1, textSpan: 'Maya started sweating bullets', estimatedSeconds: 1.7 },
    rbxBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 5 }
  );

  // 32.3 Mid-scene location switch majority anchor (Scene 7 Beat 1 in Bedroom vs Beats 2-4 in Kitchen flags Beat 1, not Beat 4)
  // Plus Roblox R6 anatomical contradiction & duplicate word audit checks
  const s7AndR6Issues = validateContinuityAndLedger(
    [
      {
        index: 7,
        narratorLine: 'My number immediately ticked up to one, Maya looked at me like I was her hero.',
        estimatedSeconds: 6.8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'My number immediately ticked',
            estimatedSeconds: 1.7,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'bedroom',
            focusId: 'boy',
            lighting: 'bright and clear soft plastic overhead light',
            castIds: ['boy'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Bedroom under bright and clear soft plastic overhead light, midground center, Boy stands perfectly still while a glowing red plastic number snaps to one above his head and his C-shaped plastic mouth closes tight. Details: Boy: Yellow stud head, blue plastic shirt, muted grey trousers. Bedroom: blue walls, blocky bed, wooden desk. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'up to one,',
            estimatedSeconds: 1.3,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'low-angle',
            view: 'interior',
            locationId: 'kitchen',
            lighting: 'neutral light',
            castIds: [],
            imagePrompt:
              'Extreme Close-Up, low-angle, Inside Kitchen under neutral light, foreground center, A vivid red plastic digit one hovers above Boy beside yellow kitchen walls. Details: Glowing Number: glowing red plastic digit. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'Maya looked at me',
            estimatedSeconds: 1.7,
            shotType: 'Close-Up',
            cameraAngle: 'over-the-shoulder',
            view: 'interior',
            locationId: 'kitchen',
            focusId: 'maya',
            lighting: 'neutral light',
            castIds: ['maya'],
            imagePrompt:
              'Close-Up, over-the-shoulder, Inside Kitchen under neutral light, foreground right, Maya looks up at Boy with bright wide 2D printed eyes and a small grateful smile. Details: Maya: Yellow cylindrical stud head, 2D printed small small decal. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 4,
            textSpan: 'like I was her hero,',
            estimatedSeconds: 2.1,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'kitchen',
            focusId: 'boy',
            lighting: 'neutral light',
            castIds: ['boy'],
            imagePrompt:
              'Wide Shot, eye-level, Inside Kitchen under neutral light, midground center, Boy stands tall beside the red kitchen table with glowing red digit one above his stud head. Details: Boy: Yellow stud head, blue plastic shirt, muted grey trousers. Kitchen: yellow walls, red table, grey tiled floor. Glossy plastic 3D shapes, vibrant solid color surfaces. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    rbxBible,
    'image',
    { yearStampEnabled: false }
  );

  assert(
    keptLightBlueLoc.includes('light blue sofa') &&
      !lightBlueAudit.some((i) => i.code === 'lighting_in_location_lock') &&
      !lightBlueAudit.some((i) => i.code === 'overcast_light_conflict') &&
      !/under bright/i.test(cutoffStripped) &&
      cutoffStillFlagged &&
      dupWordClean === 'Yellow cylindrical stud head, 2D printed small decal' &&
      !/red number/i.test(zeroCounterBeat.imagePrompt) &&
      !/Glowing Number:/i.test(zeroCounterBeat.imagePrompt) &&
      !/small smile/i.test(panicMayaBeat.imagePrompt) &&
      s7AndR6Issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 1 && i.code === 'whereabouts_mismatch') &&
      !s7AndR6Issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 4 && i.code === 'whereabouts_mismatch') &&
      s7AndR6Issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 1 && i.code === 'cast_trait_contradiction') &&
      s7AndR6Issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 3 && i.code === 'broken_lock_or_sentence') &&
      !s7AndR6Issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 1 && i.code === 'overcast_light_conflict'),
    robloxSuite,
    '32.1-32.3 Preserves light blue sofa, clears multi-word lighting false positives, strips under-bright cutoffs & duplicate words, strips red number on clean zero & small smile on panic, flags Scene 7 Beat 1 anomaly and R6 mouth contradictions',
    `loc="${keptLightBlueLoc}", audit=${JSON.stringify(lightBlueAudit.map((x) => `${x.code}:${x.message}`))}, cutoff="${cutoffStripped}", zero="${zeroCounterBeat.imagePrompt}", panic="${panicMayaBeat.imagePrompt}", s7=${JSON.stringify(s7AndR6Issues.map((x) => `B${x.beatIndex}:${x.code}`))}`
  );

  // ============================================================================
  // PART 33: MEMORY CURRENCY STORYBOARD FIXES & SPECIFICS LOCKING
  // ============================================================================
  const memSuite = 'Part 33 - Memory Story & Specifics Fixes';
  const memoryStoryText =
    "In this town, every time you buy something at a store, you don't pay with cash or a credit card—you pay with an actual memory from your own life, leaving a permanent blank spot in your brain. My older cousin Jake is addicted to flexing expensive designer sneakers and shiny watches. Yesterday afternoon, I walked into the corner convenience store and saved the only memory he had left of our late grandpa teaching us how to fish at the lake.";
  const memoryStoryArchetype = classifyStoryArchetype(memoryStoryText);
  const bedroomLocType = inferLocationType({ id: 'jakes_bedroom', name: "Jake's Bedroom", visualLock: 'metal bed, sticky notes' });
  const porchLocType = inferLocationType({ id: 'porch_ext', name: 'Porch Exterior', visualLock: 'wooden railings, porch chair' });
  const porchLockValid = !hasMalformedLockFragment('Blocky wooden railings, geometric chair, flooring');
  const cleanHeLock = sanitizePoseNeutralLock(
    'Young man with short messy hair in a simple charcoal cotton hoodie. He stands with a neutral expression',
    18
  );

  const memBible: StoryBible = {
    cast: [
      {
        id: 'cashier',
        name: 'Convenience Store Cashier',
        role: 'Antagonist',
        visualLock: '48-year-old pale man, receding brown hair, black glasses, thin mustache, olive-green uniform vest, white button-up shirt',
        shortLock: '48-year-old pale man, receding brown hair, black glasses, mustache, olive-green vest, white shirt',
        interiorLock: '48-year-old pale man, receding brown hair, black glasses, mustache, olive-green vest, white shirt',
        firstSceneIndex: 2,
      },
    ],
    props: [
      {
        id: 'memory_orb',
        name: 'Memory Orb',
        shortLock: 'Faceted translucent glass sphere, glowing electric blue core',
        interiorLock: 'Faceted translucent glass sphere, glowing electric blue core',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'store_int',
        name: 'Convenience Store Interior',
        locationType: 'interior',
        visualLock: 'Cramped blocky shelves, grey linoleum tiles, checkout counter',
        interiorLock: 'Cramped blocky shelves, grey linoleum tiles, checkout counter',
      },
    ],
    worldStyle: 'Low-poly retro 3D, vertex-snapped, flat-shaded',
    styleTag: 'Low-poly retro 3D, vertex-snapped, flat-shaded',
    colorPalette: 'Desaturated grey, muted green, electric blue',
    lighting: 'Cool fluorescent light',
    styleFamily: 'stylized_3d',
    whereabouts: [],
    motifs: ['glowing memory orb'],
    events: ['Memory transaction at convenience store'],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const s1b1Cashier = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Wide Establishing',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'store_int',
      lighting: 'bright_daylight',
      castIds: ['cashier'],
      imagePrompt:
        'Wide Establishing, eye-level, Inside Convenience Store Interior under bright_daylight, midground center, The Convenience Store Cashier stands behind the automatic register in his olive-green vest and white shirt. Low-poly retro 3D, vertex-snapped, flat-shaded. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 1, textSpan: 'In this town,', estimatedSeconds: 1.3 },
    memBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );

  const leakFixedBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Wide Establishing',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'store_int',
      lighting: 'beat-specific',
      castIds: ['cashier'],
      imagePrompt:
        'Wide Establishing, eye-level, Inside Convenience Store Interior under beat-specific light, midground center, The Convenience Store Cashier watches the Memory The orb slide open with a sharp mechanical, casting The its light across the floor. Low-poly retro 3D, vertex-snapped, flat-shaded. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 2, textSpan: 'of your real memories,', estimatedSeconds: 1.7 },
    memBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );

  const placeholderAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 20,
        narratorLine: 'because I still have every memory that actually matters.',
        estimatedSeconds: 3.9,
        beats: [
          {
            beatIndex: 2,
            textSpan: 'that actually matters.',
            estimatedSeconds: 1.3,
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'store_int',
            lighting: 'beat-specific',
            castIds: [],
            imagePrompt:
              'Wide Establishing, eye-level, Inside Convenience Store Interior under beat-specific light, foreground left, The shelves stand tall under bright_daylight inside the shop. Details: Convenience Store Interior: Cramped blocky shelves, grey linoleum tiles, checkout counter. Low-poly retro 3D, vertex-snapped, flat-shaded. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    memBible,
    'image',
    { yearStampEnabled: false }
  );

  assert(
    memoryStoryArchetype === 'character_narrative' &&
      bedroomLocType === 'interior' &&
      porchLocType === 'exterior' &&
      porchLockValid &&
      !/\bHe\s+with\s+a\s+neutral\s*$/i.test(cleanHeLock) &&
      s1b1Cashier.imagePrompt.includes('Convenience Store Cashier:') &&
      s1b1Cashier.imagePrompt.includes('48-year-old') &&
      !/bright_daylight/i.test(s1b1Cashier.imagePrompt) &&
      !/beat-specific/i.test(leakFixedBeat.imagePrompt) &&
      !/Memory\s+The\s+orb/i.test(leakFixedBeat.imagePrompt) &&
      !/\bThe\s+its\b/i.test(leakFixedBeat.imagePrompt) &&
      placeholderAuditIssues.some((i) => i.code === 'placeholder_wording'),
    memSuite,
    '33.1-33.6 Routes first-person memory story to character_narrative, detects Bedroom interior, clears flooring mass noun, guards dangling He-with lock, locks Scene 1 Beat 1 Cashier specifics, and strips/flags bright_daylight and beat-specific light leaks',
    `arch=${memoryStoryArchetype}, bed=${bedroomLocType}, porch=${porchLocType}, porchValid=${porchLockValid}, cleanHe="${cleanHeLock}", s1b1="${s1b1Cashier.imagePrompt}", leakFixed="${leakFixedBeat.imagePrompt}", issues=${JSON.stringify(placeholderAuditIssues.map((x) => x.code))}`
  );

  // ============================================================================
  // PART 34: PEDOMETER AUDIT FIXES (50-60 WORD GUIDANCE, DANGLING LOCKS, TWILIGHT SYNC, PLACEMENT & OPENER LEAKS)
  // ============================================================================
  const pedoSuite = '34. Pedometer Audit Fixes';

  const cleanSeriousLock = cleanCompleteLock(
    'Early 30s woman, honey-brown ponytail, burgundy hoodie, dark jeans, and a serious',
    25
  );
  const cleanWideLock = cleanCompleteLock(
    '50s townsperson, grey cap, tan windbreaker, and a wide',
    25
  );
  const danglingLockFlagged = isCastLockMalformedOrIncomplete(
    'Early 30s woman, honey-brown ponytail, burgundy hoodie, and a serious'
  );

  const strippedMetaOpener = stripProseFramingOpeners(
    'A Close-Up shot at eye-level inside the kitchen under warm incandescent light shows a focus on an ankle. Elena Vance checks the glowing crimson numbers 4998 on the digital pedometer strapped above her ankle.'
  );

  const pedoBible: StoryBible = {
    cast: [
      {
        id: 'elena',
        name: 'Elena Vance',
        role: 'Protagonist',
        visualLock: 'Early 30s woman, dark brown hair in low ponytail, burgundy hooded sweatshirt, dark denim jeans, white sneakers',
        shortLock: 'Early 30s woman, low dark brown ponytail, burgundy hoodie, dark jeans, white sneakers',
        interiorLock: 'Early 30s woman, low dark brown ponytail, burgundy hoodie, dark jeans, white sneakers',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'pedometer',
        name: 'Digital Ankle Pedometer',
        shortLock: 'Matte-black plastic ankle strap with glowing crimson LED readout',
        interiorLock: 'Matte-black plastic ankle strap with glowing crimson LED readout',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'town_street',
        name: 'Town Street',
        locationType: 'exterior',
        visualLock: 'Tree-lined asphalt sidewalk, brick storefronts, painted crosswalk, parked sedans, streetlamp poles',
        exteriorLock: 'Tree-lined asphalt sidewalk, brick storefronts, painted crosswalk, parked sedans, streetlamp poles',
      },
    ],
    worldStyle: 'Realistic 3D animation',
    styleTag: 'Realistic 3D animation',
    colorPalette: 'Warm amber, slate grey, deep indigo, crimson LED',
    lighting: 'Twilight exterior ambient light',
    styleFamily: 'stylized_3d',
    whereabouts: [],
    motifs: ['glowing digital ankle pedometer'],
    events: ['Elena reaches 4999 steps before stopping'],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const placementSanitizedPrompt = enforceCanonicalFieldOrder(
    'At Town Street under twilight exterior ambient light, : protagonist; : townsperson. Elena Vance freezes at the curb while a townsperson in a beige coat watches her ankle pedometer.',
    pedoBible.locations[0],
    'exterior',
    'twilight exterior ambient light',
    pedoBible
  );

  const twilightSingle = formatLightSuffix('twilight');
  const twilightAmbient = formatLightSuffix('twilight exterior ambient');

  const s10b1Twilight = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'town_street',
      lighting: 'dim twilight',
      castIds: ['elena'],
      imagePrompt:
        'Medium Shot, eye-level, At Town Street under twilight exterior ambient light, midground center, Elena Vance in her burgundy hoodie and dark denim jeans stops abruptly along the asphalt sidewalk outside the brick storefronts, glancing down at the crimson LED readout showing 4999 on the Digital Ankle Pedometer strapped above her white sneaker. Details: Town Street: Tree-lined asphalt sidewalk, brick storefronts, painted crosswalk, parked sedans, streetlamp poles. Elena Vance: Early 30s woman, dark brown hair in low ponytail, burgundy hooded sweatshirt, dark denim jeans, white sneakers. Realistic 3D animation. Vertical 9:16 portrait composition. --ar 9:16',
    },
    { beatIndex: 1, textSpan: 'She stopped at step 4999.', estimatedSeconds: 2.0 },
    pedoBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 10 }
  );

  const syncedScenes = enforcePerScenePrimaryLighting(
    [
      {
        index: 10,
        narratorLine: 'She stopped at step 4999.',
        estimatedSeconds: 2.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'She stopped at step 4999.',
            estimatedSeconds: 2.0,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'town_street',
            lighting: 'dim twilight',
            castIds: ['elena'],
            imagePrompt:
              'Medium Shot, eye-level, At Town Street under twilight exterior ambient light, midground center, Elena Vance in her burgundy hoodie and dark denim jeans stops abruptly along the wet asphalt sidewalk beside painted crosswalk stripes and glowing brick storefronts, leaning slightly forward with widened eyes as her clenched hand points down at the glowing crimson numbers 4999 above her white sneaker. Details: Town Street: Tree-lined asphalt sidewalk, brick storefronts, painted crosswalk, parked sedans, streetlamp poles. Elena Vance: Early 30s woman, dark brown hair in low ponytail, burgundy hooded sweatshirt, dark denim jeans, white sneakers. Realistic 3D animation. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    pedoBible
  );

  const syncedAuditIssues = validateContinuityAndLedger(
    syncedScenes,
    pedoBible,
    'image',
    { yearStampEnabled: false }
  );

  const batchWordBudgetInfo = buildSceneBatchPrompt({
    batchScenes: [
      {
        index: 10,
        narratorLine: 'She stopped at step 4999.',
        estimatedSeconds: 2.0,
        beats: [{ beatIndex: 1, textSpan: 'She stopped at step 4999.', estimatedSeconds: 2.0 }],
      },
    ],
    bible: pedoBible,
    previousBeatSummaries: [],
    req: {
      story: 'She stopped at step 4999.',
      characterStyle: 'Realistic 3D animation',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      yearStamp: false,
    },
    totalPlannedScenes: 10,
  });

  assert(
    !/and\s+a\s+serious/i.test(cleanSeriousLock) &&
      !/and\s+a\s+wide/i.test(cleanWideLock) &&
      danglingLockFlagged &&
      !/^A\s+Close-Up\s+shot/i.test(strippedMetaOpener) &&
      strippedMetaOpener.startsWith('Elena Vance checks the glowing crimson numbers 4998') &&
      !/:\s*protagonist\s*;/i.test(placementSanitizedPrompt) &&
      !/:\s*townsperson\b/i.test(placementSanitizedPrompt) &&
      twilightSingle === 'twilight light' &&
      twilightAmbient === 'twilight exterior ambient light' &&
      s10b1Twilight.lighting === 'dim twilight' &&
      /under dim twilight light\b/i.test(s10b1Twilight.imagePrompt) &&
      syncedScenes[0].beats[0].lighting === 'dim twilight' &&
      /under dim twilight light\b/i.test(syncedScenes[0].beats[0].imagePrompt) &&
      !syncedAuditIssues.some((i) => i.code === 'overcast_light_conflict') &&
      batchWordBudgetInfo.modeInstructions.includes('26 to 38') &&
      batchWordBudgetInfo.prompt.includes('50 to 60'),
    pedoSuite,
    '34.1-34.6 Strips dangling tail fragments, removes Close-Up meta openers and colon placement leaks, preserves light suffix on twilight ambient, syncs beat.lighting to header to clear overcast_light_conflict, and raises batch guidance to 50 to 60 words',
    `cleanSerious="${cleanSeriousLock}", cleanWide="${cleanWideLock}", stripped="${strippedMetaOpener}", placement="${placementSanitizedPrompt}", twilightSingle="${twilightSingle}", twilightAmbient="${twilightAmbient}", s10Light="${s10b1Twilight.lighting}", syncedPrompt="${syncedScenes[0].beats[0].imagePrompt}", issues=${JSON.stringify(syncedAuditIssues.map((x) => x.code))}`
  );

  // ============================================================================
  // PART 35: VOYNICH & DYATLOV PASS HISTORICAL DOCUMENTARY AUDIT FIXES
  // ============================================================================
  const docSuite = '35. Voynich & Dyatlov Pass Fixes';

  const docBible: StoryBible = {
    cast: [
      {
        id: 'scribe',
        name: 'Medieval Scribe',
        role: 'Historical Author',
        visualLock: '40-year-old man, tan skin, short dark tonsured hair, thin eyebrows, brown wool tunic',
        shortLock: '40-year-old man, tan skin, short dark tonsured hair, thin eyebrows, brown wool tunic',
        interiorLock: '40-year-old man, tan skin, short dark tonsured hair, thin eyebrows, brown wool tunic',
        firstSceneIndex: 1,
      },
      {
        id: 'hikers',
        name: 'Hiker Group',
        role: 'Expedition Members',
        visualLock: 'Eight young adults, varied skin tones, grey blue and black winter parkas, wool scarves. Footwear: Heavy leather winter boots.',
        shortLock: 'Eight young adults, varied skin tones, grey blue and black winter parkas, wool scarves. Footwear: Heavy leather winter boots.',
        exteriorLock: 'Eight young adults, varied skin tones, grey blue and black winter parkas, wool scarves. Footwear: Heavy leather winter boots.',
        firstSceneIndex: 1,
      },
    ],
    props: [
      {
        id: 'quill_inkpot',
        name: 'Quill And Inkpot',
        shortLock: 'White bird feather quill, small rounded ceramic inkpot',
        interiorLock: 'White bird feather quill, small rounded ceramic inkpot',
        firstSceneIndex: 2,
      },
      {
        id: 'geiger',
        name: 'Geiger Counter',
        shortLock: 'Metal box, rectangular, grey, analog needle gauge',
        exteriorLock: 'Metal box, rectangular, grey, analog needle gauge',
        firstSceneIndex: 3,
      },
    ],
    locations: [
      {
        id: 'scriptorium',
        name: 'Medieval Scriptorium',
        locationType: 'interior',
        visualLock: 'Stone walls, slanted oak desk, iron candle holders, parchment storage shelves',
        interiorLock: 'Stone walls, slanted oak desk, iron candle holders, parchment storage shelves',
      },
      {
        id: 'ridge',
        name: 'Jagged Granite Mountain Ridge',
        locationType: 'exterior',
        visualLock: 'Steep rocky slopes, deep snowdrifts, large granite boulders, sparse dark pine trees',
        exteriorLock: 'Steep rocky slopes, deep snowdrifts, large granite boulders, sparse dark pine trees',
      },
    ],
    worldStyle: 'Low poly, angular, retro PS1 aesthetic',
    styleTag: 'Low poly 3D geometry with retro surface grain',
    colorPalette: 'Sepia, brown, cold white, granite grey, neon green',
    lighting: 'Natural cold white daylight',
    styleFamily: 'stylized_3d',
    whereabouts: [],
    motifs: ['weathered parchment', 'abandoned tent'],
    events: ['Scribe writes codex; hikers flee without gear; radiation measured'],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const socksNoBootsBeat = validateAndSanitizeBeat(
    {
      beatIndex: 4,
      shotType: 'Extreme Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'ridge',
      lighting: 'natural cold white daylight',
      castIds: ['hikers'],
      imagePrompt:
        'Extreme Close-Up, eye-level, At Jagged Granite Mountain Ridge under natural cold white daylight, foreground left, facing downward at exposed ankles, Bare-skinned wool-socked feet clad only in thin grey wool socks press directly into frozen snowdrifts without boots, showing A bare hand in a thick wool mitten brushing icy snow.',
    },
    { beatIndex: 4, textSpan: 'into the freezing cold without proper gear.', estimatedSeconds: 3.0 },
    docBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );

  const geigerCleanedBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'ridge',
      lighting: 'natural cold white daylight',
      focusId: 'geiger',
      visibleIds: ['geiger'],
      imagePrompt:
        'Close-Up, eye-level, At Jagged Granite Mountain Ridge under natural cold white daylight, foreground left, A detailed close-up shot captures A weathered, its analog needle vibrating against the neon green scale beside snowy granite rock. The scene features distinct geometric edges, low poly 3D rendering, and subtle retro grain.',
    },
    { beatIndex: 2, textSpan: 'while others showed signs of radiation exposure.', estimatedSeconds: 3.0 },
    docBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );

  const docAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 2,
        narratorLine: 'It wrote and fled into the freezing cold without proper gear.',
        estimatedSeconds: 7.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'It is a handwritten codex carbon-dated',
            estimatedSeconds: 2.0,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'scriptorium',
            lighting: 'warm candle yellow light',
            castIds: ['scribe'],
            visibleIds: ['scribe'],
            imagePrompt:
              'Medium Shot, high-angle, Inside Medieval Scriptorium under warm candle yellow light, foreground center, facing downward toward the slanted oak desk, Medieval Scribe sits on the wooden bench gripping a white feather quill above an open parchment page beside burning tallow candles along stone walls. Details: Medieval Scribe: 40-year-old man, tan skin, short dark tonsured hair, thin eyebrows, brown wool tunic. Medieval Scriptorium: Stone walls, slanted oak desk, iron candle holders, parchment storage shelves. Low poly 3D geometry with retro surface grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'to the 15th century,',
            estimatedSeconds: 2.0,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'scriptorium',
            lighting: 'warm candle yellow light',
            castIds: ['scribe'],
            visibleIds: ['scribe', 'quill_inkpot'],
            imagePrompt:
              'Close-Up, high-angle, Inside Medieval Scriptorium under warm candle yellow light, foreground left, facing downward at the oak desk, Medieval Scribe leans slightly over the slanted oak desk and dips the white bird feather quill smoothly into the small rounded ceramic inkpot filled with black ink beneath candlelight. Details: Medieval Scribe: 40-year-old man, tan skin, short dark tonsured hair, thin eyebrows, brown wool tunic. Quill And Inkpot: White bird feather quill, small rounded ceramic inkpot. Low poly 3D geometry with retro surface grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
          socksNoBootsBeat,
        ],
      },
      {
        index: 3,
        narratorLine: 'Some suffered unexplained internal injuries, while others showed signs of radiation exposure.',
        estimatedSeconds: 5.1,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Some suffered unexplained internal injuries,',
            estimatedSeconds: 2.1,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'ridge',
            lighting: 'natural cold white daylight',
            castIds: ['hikers'],
            visibleIds: ['hikers'],
            imagePrompt:
              'Close-Up, high-angle, At Jagged Granite Mountain Ridge under natural cold white daylight, foreground center, facing forward toward the snowdrift, A translucent neon green wireframe ribcage schematic illuminates the chest of a fallen hiker wearing a dark winter parka atop stark white snowdrifts beside granite boulders. Details: Hiker Group: Eight young adults, varied skin tones, grey blue and black winter parkas, wool scarves. Jagged Granite Mountain Ridge: Steep rocky slopes, deep snowdrifts, large granite boulders. Low poly 3D geometry with retro surface grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
          geigerCleanedBeat,
        ],
      },
    ],
    docBible,
    'image',
    { yearStampEnabled: false }
  );

  const repairedMedWideAngles = enforcePlacementVariety(
    [
      {
        index: 1,
        narratorLine: 'She inspected the cover.',
        estimatedSeconds: 2.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'She inspected the cover.',
            estimatedSeconds: 2.0,
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            view: 'interior',
            locationId: 'scriptorium',
            flaggedIssue: 'Low-angle camera conflicts with downward floor-looking framing',
            imagePrompt:
              'Medium Shot, low-angle, Inside Medieval Scriptorium under warm candle yellow light, foreground center, facing downward toward the manuscript cover, Medieval Scribe leans over the slanted oak desk pressing one fingertip onto the leather book. Details: Medieval Scribe: 40-year-old man, tan skin. Low poly 3D geometry with retro surface grain. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ]
  );

  assert(
    !/heavy\s+leather\s+winter\s+boots/i.test(socksNoBootsBeat.imagePrompt) &&
      !/bare-skinned\s+wool-socked/i.test(socksNoBootsBeat.imagePrompt) &&
      /thin\s+wool-socked\s+feet/i.test(socksNoBootsBeat.imagePrompt) &&
      !/bare\s+hand\s+in\s+a\s+(?:thick\s+)?wool\s+mitten/i.test(socksNoBootsBeat.imagePrompt) &&
      /wool-mittened\s+hand/i.test(socksNoBootsBeat.imagePrompt) &&
      !/A\s+detailed\s+close-up\s+shot/i.test(geigerCleanedBeat.imagePrompt) &&
      !/The\s+scene\s+features\s+distinct\s+geometric\s+edges/i.test(geigerCleanedBeat.imagePrompt) &&
      /weathered\s+geiger\s+counter,\s+its\s+analog/i.test(geigerCleanedBeat.imagePrompt) &&
      !docAuditIssues.some((i) => i.code === 'missing_sensory_carrier') &&
      !docAuditIssues.some((i) => i.code === 'missing_prop_setup') &&
      repairedMedWideAngles[0].beats[0].cameraAngle === 'high-angle' &&
      !repairedMedWideAngles[0].beats[0].flaggedIssue,
    docSuite,
    '35.1-35.5 Suppresses Heavy leather winter boots on sock-only beats, repairs mitten/sock oxymorons and dangling weathered noun stubs, strips inline close-up/geometric leaks, clears false missing_sensory_carrier and missing_prop_setup, and flips Medium Shot low-angle downward beats to high-angle without stale flags',
    `socks="${socksNoBootsBeat.imagePrompt}", geiger="${geigerCleanedBeat.imagePrompt}", issues=${JSON.stringify(docAuditIssues.map((x) => `${x.sceneIndex}.${x.beatIndex}:${x.code}`))}, angle="${repairedMedWideAngles[0].beats[0].cameraAngle}", flag="${repairedMedWideAngles[0].beats[0].flaggedIssue || ''}"`
  );

  // ============================================================================
  // SUITE 36: SCENE STATE GRAPH & OVERLAY EXPORT TRACK
  // ============================================================================
  const graphSuite = 'Suite 36: Scene State Graph & Overlay Export';

  const whiplashStory: StoryGenerationResult = {
    title: 'Arthur and Dale Continuity Check',
    totalDurationSeconds: 12,
    generationMode: 'image',
    styleProfile: {
      artStyle: 'Editorial ink illustration',
      colorPalette: 'Warm amber and slate',
      lighting: 'Warm dusk',
      eraAndSetting: 'Suburban street',
    },
    characterSheet: {
      Arthur: 'Arthur, tired suburban man wearing a yellow vest',
      Dale: 'Dale, stern neighbor wearing a charcoal coat',
    },
    locationSheet: {
      'Suburban Street': 'Suburban Street lined with mailboxes',
      'Front Porch': 'Front Porch with wooden steps',
    },
    storyBible: {
      cast: [
        { id: 'c_arthur', name: 'Arthur', role: 'Lead', visualLock: 'Arthur wearing a yellow vest' },
        { id: 'c_dale', name: 'Dale', role: 'Neighbor', visualLock: 'Dale wearing a charcoal coat' },
      ],
      locations: [
        { id: 'loc_street', name: 'Suburban Street', visualLock: 'Suburban Street', locationType: 'exterior' },
        { id: 'loc_porch', name: 'Front Porch', visualLock: 'Front Porch', locationType: 'exterior' },
      ],
      events: [],
      withheld: [],
      forbidden: [],
      worldStyle: 'Editorial ink',
      colorPalette: 'Warm amber and slate',
      lighting: 'Warm dusk',
      styleFamily: 'illustration_2d',
      assumptions: [],
    },
    scenes: [
      {
        index: 1,
        narratorLine: 'Dale leaves a sticky note "Made too much." and glares at the empty leash.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Dale stands on the porch leaving a note "Made too much."',
            imagePrompt: 'Medium Shot at Front Porch under warm sunset lighting. Arthur wearing a yellow vest stands near the railing.',
            estimatedSeconds: 2,
            locationId: 'loc_porch',
            view: 'exterior',
            shotType: 'Wide Shot',
            lighting: 'warm sunset',
            castIds: ['c_arthur'],
          },
          {
            beatIndex: 2,
            textSpan: 'An office chair sits on the curb in harsh blue glare.',
            imagePrompt: 'Medium Shot at Suburban Street under cool blue lighting. Arthur sits on an office chair beside a hanging leash.',
            estimatedSeconds: 2,
            locationId: 'loc_street',
            view: 'exterior',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            lighting: 'cool blue',
            castIds: ['c_arthur'],
          },
          {
            beatIndex: 3,
            textSpan: 'He says "I\'m not flattered." back on the porch.',
            imagePrompt: 'Medium Shot at Front Porch with overhead perspective and low-angle framing under cool fluorescent light. Arthur waves.',
            estimatedSeconds: 2,
            locationId: 'loc_porch',
            view: 'exterior',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            lighting: 'cool fluorescent',
            castIds: ['c_arthur'],
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Flip back to warm light at the same porch.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Arthur breathes under warm lamplight.',
            imagePrompt: 'Medium Shot at Front Porch under warm lamplight. Arthur holds a mug.',
            estimatedSeconds: 2,
            locationId: 'loc_porch',
            view: 'exterior',
            shotType: 'Medium Shot',
            lighting: 'warm lamplight',
            castIds: ['c_arthur'],
          },
          {
            beatIndex: 2,
            textSpan: 'Cold moonlight suddenly coats the porch.',
            imagePrompt: 'Medium Shot at Front Porch under cold moonlight. Arthur blinks at the porch rail.',
            estimatedSeconds: 2,
            locationId: 'loc_porch',
            view: 'exterior',
            shotType: 'Medium Shot',
            lighting: 'cold moonlight',
            castIds: ['c_arthur'],
          },
        ],
      },
    ],
  };

  const stateGraph = buildSceneStateGraph(whiplashStory);
  const anomalyCodes = new Set(stateGraph.anomalies.map((a) => a.code));

  assert(
    anomalyCodes.has('location_whiplash') &&
      anomalyCodes.has('zone_conflict') &&
      anomalyCodes.has('camera_contradiction') &&
      anomalyCodes.has('companion_prop_missing') &&
      anomalyCodes.has('lighting_flip') &&
      anomalyCodes.has('wardrobe_drift') &&
      anomalyCodes.has('unquoted_overlay_hint'),
    graphSuite,
    '36.1 Detects location whiplash, zone conflict, camera contradiction, empty leash, lighting flip, wardrobe drift, and wide-shot overlay hints',
    `codes=${JSON.stringify([...anomalyCodes])}`
  );

  const overlays = buildSceneStateGraph(whiplashStory).overlayCues;

  assert(
    overlays.length === 2 &&
      overlays[0].kind === 'note' &&
      overlays[0].text === 'Made too much.' &&
      overlays[1].text === "I'm not flattered." &&
      overlays[0].key === 'S1B1' &&
      overlays[1].key === 'S1B3',
    graphSuite,
    '36.2 Extracts diegetic note/quote overlay cues cleanly for Markdown export without mutating prompts',
    `overlays=${JSON.stringify(overlays.map((o) => ({ key: o.key, kind: o.kind, text: o.text })))}`
  );

  const whiplashMd = generateProductionMarkdown(whiplashStory, 'short', 'TikTok');
  assert(
    whiplashMd.includes('## Overlay & Text-Card Notes') &&
      whiplashMd.includes('**Overlay Note (NOTE):** "Made too much."') &&
      whiplashMd.includes('**Overlay Note (QUOTE):** "I\'m not flattered."') &&
      whiplashMd.includes('### Continuity Check Notes') &&
      whiplashMd.includes('location_whiplash') &&
      whiplashMd.includes('Overlay Text-Card Notes:** 2'),
    graphSuite,
    '36.3 Embeds overlay text-card notes and continuity check notes directly inside exported Production Markdown (.md)',
    `hasOverlays=${whiplashMd.includes('## Overlay & Text-Card Notes')}, hasContinuityNotes=${whiplashMd.includes('### Continuity Check Notes')}`
  );

  // ============================================================================
  // SUITE 37: Markdown Continuity Round-Trip & State Graph Error Bridge
  // ============================================================================
  const exportRoundTripSuite = 'Suite 37: Export Round-Trip & State Graph Repair Bridge';
  const richExportStory: StoryGenerationResult = {
    ...whiplashStory,
    storyBible: {
      ...whiplashStory.storyBible!,
      props: [
        {
          id: 'p_note',
          name: 'Sticky Note',
          shortLock: 'Yellow square paper note with dark ink',
          detailLock: 'Slightly curled corner, matte paper texture',
        },
      ],
      whereabouts: [
        {
          sceneIndex: 1,
          castId: 'c_arthur',
          castName: 'Arthur',
          locationId: 'loc_porch',
          place: 'Front Porch',
          insideOutside: 'outside',
          suited: 'unsuited',
        },
      ],
      stateTimeline: [
        {
          castId: 'c_arthur',
          fromSceneIndex: 1,
          condition: 'dry overcoat',
          visibleMarkers: ['crisp shoulders'],
        },
      ],
      colorScript: [
        {
          sceneIndex: 1,
          palette: 'Warm amber porch light against cool slate street',
          lightHue: 'amber',
          forbiddenHues: ['magenta'],
        },
      ],
    },
  };

  const richMd = generateProductionMarkdown(richExportStory, 'short', 'TikTok');
  assert(
    richMd.includes('## Prop Continuity Sheet') &&
      richMd.includes('Sticky Note') &&
      richMd.includes('## Continuity & State Reference') &&
      richMd.includes('### Character Whereabouts') &&
      richMd.includes('### Character State Timeline') &&
      richMd.includes('### Color Script') &&
      richMd.includes('## Overlay & Text-Card Notes') &&
      richMd.includes('### Continuity Check Notes'),
    exportRoundTripSuite,
    '37.1 Exported Markdown (.md) embeds Prop Sheet, Whereabouts, State Timeline, Color Script, Overlay Notes, and Continuity Check Notes',
    `sections=[props:${richMd.includes('## Prop Continuity Sheet')}, ref:${richMd.includes('## Continuity & State Reference')}, where:${richMd.includes('### Character Whereabouts')}, state:${richMd.includes('### Character State Timeline')}, color:${richMd.includes('### Color Script')}]`
  );

  const bridgedIssues = collectStateGraphErrorIssues(
    whiplashStory.scenes,
    whiplashStory.storyBible!,
    'image'
  );
  const bridgedCodes = new Set(bridgedIssues.map((i) => i.code));
  assert(
    bridgedIssues.length >= 2 &&
      bridgedIssues.every((i) => i.severity === 'error') &&
      bridgedCodes.has('missing_location') &&
      bridgedCodes.has('state_ledger_violation'),
    exportRoundTripSuite,
    '37.2 collectStateGraphErrorIssues maps state-graph error anomalies into error-severity ContinuityIssueRecord entries',
    `codes=${JSON.stringify([...bridgedCodes])}, count=${bridgedIssues.length}`
  );

  // ============================================================================
  // SUITE 38: Flow I2V-Only Standardization & Legacy Migration
  // ============================================================================
  const flowOnlySuite = 'Suite 38: Flow I2V-Only Standardization';
  const legacyVideoStory: StoryGenerationResult = {
    title: 'Legacy Video Migration Check',
    totalDurationSeconds: 5,
    generationMode: 'video',
    styleProfile: {
      artStyle: 'Cinematic 3D realism',
      colorPalette: 'Cool twilight blue and warm sodium amber',
      lighting: 'Single streetlamp key light',
      eraAndSetting: 'Modern rainy alley',
    },
    characterSheet: { c_mira: 'Mira, teal raincoat, dark bob hair' },
    locationSheet: { loc_alley: 'Wet cobblestone alley, brick wall, warm lamp' },
    scenes: [
      {
        index: 1,
        narratorLine: 'Mira paused beneath the lamp.',
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Mira paused beneath the lamp.',
            estimatedSeconds: 5,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'loc_alley',
            castIds: ['c_mira'],
            imagePrompt: 'Medium shot. Mira stands beneath the warm streetlamp in rain. --ar 9:16',
            startFramePrompt: 'Medium shot. Mira stands beneath the warm streetlamp in rain. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Slow camera push-in as rain drips from her hood.',
          },
        ],
      },
    ],
  };

  const flowOnlyMd = generateProductionMarkdown(legacyVideoStory, 'short', 'TikTok');
  const flowDisplayPrompt = getDisplayPromptForBeat(
    legacyVideoStory.scenes[0].beats[0],
    legacyVideoStory
  );
  assert(
    flowOnlyMd.includes('Text to Video (Google Flow Start Frame + Motion)') &&
      !flowOnlyMd.includes('Standard Clip') &&
      Boolean(flowDisplayPrompt.startFramePrompt?.includes('streetlamp')) &&
      flowDisplayPrompt.primaryPrompt.includes('Slow camera push-in'),
    flowOnlySuite,
    '38.1 Video exports and beat prompt display always use Flow I2V Start Frame + Motion format'
  );

  const legacyMd = flowOnlyMd.replace(
    'Text to Video (Google Flow Start Frame + Motion)',
    'Text to Video (Standard Clip)'
  );
  const parsedLegacyMd = parseProductionStoryboardMarkdown(legacyMd);
  const parsedLegacyJson = normalizeSingleStoryboardJson({
    title: 'Legacy JSON Video',
    generationMode: 'video',
    videoWorkflow: 'standard',
    totalDurationSeconds: 4,
    scenes: [
      {
        index: 1,
        narratorLine: 'A lantern flickers.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'A lantern flickers.',
            estimatedSeconds: 4,
            imagePrompt: 'Close-up of brass lantern. --ar 9:16',
          },
        ],
      },
    ],
  });
  assert(
    parsedLegacyMd.result.generationMode === 'video' &&
      parsedLegacyMd.result.videoWorkflow === 'i2v' &&
      parsedLegacyJson.result.generationMode === 'video' &&
      parsedLegacyJson.result.videoWorkflow === 'i2v' &&
      parsedLegacyJson.request.videoWorkflow === 'i2v',
    flowOnlySuite,
    '38.2 Legacy standard video Markdown and JSON imports migrate cleanly to videoWorkflow i2v',
    `md=${parsedLegacyMd.result.videoWorkflow}, json=${parsedLegacyJson.result.videoWorkflow}`
  );

  // ============================================================================
  // SUITE 39: Systemic Fixes from Fleming/Penicillin Live Audit
  // ============================================================================
  const systemicSuite = 'Suite 39: Systemic Audit & Grammar Fixes';
  const flemingBible: StoryBible = {
    era: '1928 to 1945',
    worldStyle: 'Retro low polygon pixelated graphics',
    styleFamily: 'stylized_3d',
    events: [],
    assumptions: [],
    colorPalette: 'Brown, White, Grey, Yellow, Blue-Green, Gold',
    lighting: 'Warm directional natural light',
    cast: [
      {
        id: 'c_fleming',
        name: 'Alexander Fleming',
        role: 'Scientist',
        visualLock: '47-year-old man, pale skin, short grey hair, wire-rimmed glasses, tweed vest',
        shortLock: '47-year-old man, pale skin, short grey hair, wire-rimmed glasses, tweed vest',
        signature: ['wire-rimmed glasses', 'tweed vest'],
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'loc_lab',
        name: "Fleming's London Lab",
        visualLock: 'Cluttered wooden worktables, shelves filled with glass beakers, large window',
        exteriorLock: 'Brick building facade with tall narrow windows',
        interiorLock: 'Brick building facade with tall narrow windows',
        fixedElements: ['wooden worktable', 'glass shelving unit', 'window frame'],
      },
      {
        id: 'loc_micro',
        name: 'Microscopic Cutaway',
        visualLock: 'Abstract circular field filled with yellow agar substrate and blue-green mold',
        fixedElements: ['agar substrate'],
      },
      {
        id: 'loc_podium',
        name: 'Awards Podium',
        visualLock: 'Staged area with dark velvet curtains and ceremonial floral arrangements',
        fixedElements: ['wooden stand', 'velvet curtains'],
      },
    ],
    props: [
      {
        id: 'p_dish',
        name: 'Petri Dish',
        shortLock: 'Circular glass container with lid, transparent material',
      },
    ],
    withheld: [],
    forbidden: [],
    whereabouts: [],
  };
  const flemingScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'In September 1928, Alexander Fleming returned to his lab.',
      estimatedSeconds: 4,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In September 1928,',
          estimatedSeconds: 2,
          shotType: 'Wide Establishing',
          cameraAngle: 'eye-level',
          view: 'exterior',
          locationId: 'loc_lab',
          castIds: ['c_fleming'],
          imagePrompt:
            "Wide Establishing, eye-level, At Fleming's London Lab under warm natural light, full uninhabited exterior view with zero figures present. An upper-third title card reads \"SEP 1928\" in blocky pixel lettering, White, on a beveled dark slate frame. Low polygon graphics. --ar 9:16",
        },
        {
          beatIndex: 2,
          textSpan: 'Alexander Fleming returned to his lab.',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'loc_podium',
          castIds: ['c_fleming'],
          imagePrompt:
            'Medium Shot, eye-level, At Awards Podium under warm light, midground center, Alexander Fleming in wire-rimmed glasses and tweed vest stands on the wooden podium. Low polygon graphics. --ar 9:16',
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'One dish had grown mold.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'One dish',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'loc_lab',
          castIds: ['c_fleming'],
          imagePrompt: "Medium Shot, eye-level, At Fleming's London Lab, Alexander Fleming checks the wooden table. --ar 9:16",
        },
        {
          beatIndex: 2,
          textSpan: 'had grown',
          estimatedSeconds: 2,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'high-angle',
          view: 'detail',
          locationId: 'loc_micro',
          castIds: [],
          imagePrompt: 'Extreme Close-Up, high-angle, Inside Microscopic Cutaway, blue-green fungal filaments spread across agar. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'mold.',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'loc_lab',
          castIds: ['c_fleming'],
          imagePrompt: "Medium Shot, eye-level, At Fleming's London Lab, Alexander Fleming looks toward the window. --ar 9:16",
        },
      ],
    },
  ];

  const flemingAudit = validateContinuityAndLedger(flemingScenes, flemingBible, 'image');
  const s1b1SigIssues = flemingAudit.filter(
    (i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'missing_signature_feature'
  );
  const s1b2PropIssues = flemingAudit.filter(
    (i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'unapproved_invented_prop'
  );
  const flemingStateIssues = collectStateGraphErrorIssues(flemingScenes, flemingBible, 'image');
  assert(
    s1b1SigIssues.length === 0 && s1b2PropIssues.length === 0 && flemingStateIssues.length === 0,
    systemicSuite,
    '39.1 Eliminates uninhabited possessive-location false positives, honors location-named props, and exempts cutaway inserts from whiplash',
    `sig=${s1b1SigIssues.length}, prop=${s1b2PropIssues.length}, whiplash=${flemingStateIssues.length}`
  );

  const indoorLabLock = selectLocationLockForView(
    flemingBible.locations[0],
    'exterior',
    undefined,
    1,
    2,
    'Alexander Fleming walks toward the cluttered wooden worktable covered in glass beakers'
  );
  const cleanedGrammar = repairBrokenPeriodPunctuation(
    "The a recovered patient's hand rests beside shelves, side, with a narrowed eyes."
  );
  const flemingCleanedCutoff = stripTrailingCutoffFragment(
    'Howard Florey leans over the bed, maintained in a bright, clean.'
  );
  const preservedValid = stripTrailingCutoffFragment(
    'The scientist stands beside the window, bathed in a soft light.'
  );
  assert(
    !/brick building facade/i.test(indoorLabLock) &&
      /wooden worktable/i.test(indoorLabLock) &&
      !/\bThe a\b/i.test(cleanedGrammar) &&
      !/\bwith a narrowed eyes\b/i.test(cleanedGrammar) &&
      !/,\s*side\s*,/i.test(cleanedGrammar) &&
      !/maintained in a bright, clean/i.test(flemingCleanedCutoff) &&
      /bathed in a soft light/i.test(preservedValid),
    systemicSuite,
    '39.2 Blocks facade locks on indoor beats and repairs double-article, article+plural, dangling side, and adj-list cutoffs without over-stripping',
    `lock="${indoorLabLock}", grammar="${cleanedGrammar}", cutoff="${flemingCleanedCutoff}"`
  );

  // ============================================================================
  // 40. ENRICHED MARKDOWN EXPORT ROUND-TRIP & GRAMMAR GUARDS
  // ============================================================================
  const mdEnrichSuite = 'Suite 40: Enriched Markdown & Grammar Guards';
  const richExportSample: StoryGenerationResult = {
    ...sampleResult,
    title: 'Molasses Tank Test',
    characterSheet: { 'Boston Resident': 'Man in wool newsboy cap and thick overcoat' },
    locationSheet: { 'North End Street': 'Narrow cobblestone street bordered by brick buildings' },
    storyBible: {
      ...(sampleResult.storyBible || {
        events: [],
        withheld: [],
        forbidden: [],
        worldStyle: 'Editorial ink',
        colorPalette: 'Warm amber',
        lighting: 'Low sun',
        styleFamily: 'illustration_2d',
        assumptions: [],
        threat: '',
      }),
      cast: [
        {
          id: 'boston_resident',
          name: 'Boston Resident',
          role: 'Eyewitness',
          visualLock: 'Man in wool newsboy cap and thick overcoat',
          faceLock: 'Weathered cheeks, thick dark mustache',
          bootsLock: 'Scuffed leather work boots',
          signature: ['wool newsboy cap', 'brass coat buttons'],
        },
      ],
      locations: [
        {
          id: 'north_end_street',
          name: 'North End Street',
          visualLock: 'Narrow cobblestone street bordered by brick buildings',
          detailLock: 'Wet red brick mortar and slick cobblestones',
          fixedElements: ['cobblestone street', 'iron lamp post'],
          lightingVariants: [{ lighting: 'amber', lock: 'Low angled amber sunlight across brick' }],
        },
      ],
      props: [
        {
          id: 'tank',
          name: 'Riveted Molasses Tank',
          shortLock: 'Tall riveted cast-iron storage tank',
          detailLock: 'Thick iron rivets along vertical seam',
          stateVariants: [{ state: 'ruptured', lock: 'Split vertical seam oozing dark molasses' }],
        },
      ],
      heroObjects: [
        {
          name: 'Brass Pressure Gauge',
          sceneIndex: 1,
          requiredFeatures: ['cracked glass dial', 'red danger needle'],
        },
      ],
    },
  };
  const enrichedMd = generateProductionMarkdown(richExportSample, 'short', 'TikTok');
  const parsedEnrichedMd = parseProductionStoryboardMarkdown(enrichedMd);
  assert(
    enrichedMd.includes('  - _Face:_ Weathered cheeks, thick dark mustache') &&
      enrichedMd.includes('  - _Footwear:_ Scuffed leather work boots') &&
      enrichedMd.includes('  - _Signature:_ wool newsboy cap, brass coat buttons') &&
      enrichedMd.includes('  - _Fixed Elements:_ cobblestone street, iron lamp post') &&
      enrichedMd.includes('  - _Detail:_ Wet red brick mortar and slick cobblestones') &&
      enrichedMd.includes('  - _Lighting (amber):_ Low angled amber sunlight across brick') &&
      enrichedMd.includes('  - _State (ruptured):_ Split vertical seam oozing dark molasses') &&
      enrichedMd.includes('## Hero Objects') &&
      enrichedMd.includes('cracked glass dial, red danger needle') &&
      Object.keys(parsedEnrichedMd.result.characterSheet || {}).length === 1 &&
      Object.keys(parsedEnrichedMd.result.locationSheet || {}).length === 1 &&
      !parsedEnrichedMd.result.characterSheet?.['_Face'],
    mdEnrichSuite,
    '40.1 Enriched Markdown (.md) continuity sheets include detailed StoryBible locks and round-trip cleanly without fake characters'
  );

  assert(
    isSentenceBrokenOrCutoff('The sedan occupies the with the driver visible.') &&
      isSentenceBrokenOrCutoff('A male driver wearing a dark, grips the wheel.') &&
      isSentenceBrokenOrCutoff('Mummy facing the Mummy, the hero backs away.') &&
      !isSentenceBrokenOrCutoff('The sedan occupies the lane with the driver visible.'),
    mdEnrichSuite,
    '40.2 Flags missing-noun placement cutoffs, cutoff garment adjectives, and self-facing duplicate entities without false positives'
  );

  const enc = new TextEncoder();
  const sseChunks = [
    'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"planning..."}]}}]}\r\n\r\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"{\\"ok\\":"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"true}"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":5,"thoughtsTokenCount":3,"totalTokenCount":20}}\n\ndata: [DONE]\n\n',
  ];
  const sseStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of sseChunks) {
        controller.enqueue(enc.encode(c));
      }
      controller.close();
    },
  });
  const sseProgressHits: boolean[] = [];
  const sseOut = await readGeminiSseStream(
    new Response(sseStream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }),
    { onProgress: (p) => sseProgressHits.push(p.isThinking) }
  );
  assert(
    sseOut.text === '{"ok":true}' &&
      sseOut.finishReason === 'STOP' &&
      Number(sseOut.usageMetadata?.totalTokenCount) === 20 &&
      sseProgressHits.length >= 1,
    mdEnrichSuite,
    '40.3 Parses multi-chunk Gemini SSE streams while separating thinking parts, capturing usageMetadata, and emitting progress updates'
  );

  // ============================================================================
  // SUITE 41: D.B. COOPER REGRESSION GUARDS (INITIALS, LOCKS, CLEANUP, ABSENCE)
  // ============================================================================
  const dbCooperSuite = '41. Zero-Token Cleanup & Absence Guards';
  const dbSplits = splitSentenceIntoPhraseBeats(
    'In 1971, a man known only as D.B. Cooper hijacked a Boeing 727 passenger jet.'
  );
  assert(
    !dbSplits.some((b) => /\bD\.B\.$/.test(b.trim())) &&
      dbSplits.some((b) => /\bD\.B\.\s+Cooper\b/.test(b)),
    dbCooperSuite,
    '41.1 Keeps dotted initials attached to following proper names (D.B. Cooper never splits across beats)'
  );

  const strippedBareFace = stripBareTraitNounsFromLock(
    '45-year-old man, tan skin, hair, thick dark eyebrows, eyes'
  );
  const cleanedAgentHands = sanitizeHandsLockForCastMember(
    'human hands, with manila folder, holding a pen',
    '45-year-old man, tan skin, human hands'
  );
  assert(
    strippedBareFace === '45-year-old man, tan skin, thick dark eyebrows' &&
      !/manila|folder|pen/i.test(cleanedAgentHands) &&
      !/^with\s/i.test(cleanedAgentHands),
    dbCooperSuite,
    '41.2 Strips bare unmodified trait nouns (hair, eyes) and prop-carrying clauses (with manila folder) from cast locks'
  );

  const fixedThousands = repairBrokenPeriodPunctuation('He demanded $200, 000 in ransom bills.');
  const cleanedLight = formatLightSuffix('low-poly ambient moonlight');
  const cleanedMidShot = stripProseFramingOpeners(
    'Heavy rain falls. Low-angle Wide Shot, D.B. Cooper grips the metal rail.'
  );
  assert(
    fixedThousands.includes('$200,000') &&
      !/low-poly/i.test(cleanedLight) &&
      /ambient moonlight/i.test(cleanedLight) &&
      !/low-angle\s+wide\s+shot/i.test(cleanedMidShot) &&
      /D\.B\.\s+Cooper grips/i.test(cleanedMidShot),
    dbCooperSuite,
    '41.3 Repairs spaced thousands (200,000), strips style leaks from lighting, and removes mid-sentence angle+shot labels'
  );

  const dbBible = {
    storyGist: 'Hijacking mystery.',
    archetype: 'mystery_documentary' as const,
    styleFamily: 'stylized_3d' as const,
    worldStyle: 'low-poly stylized 3D',
    colorPalette: 'slate blue, pine green, pale moonlight',
    lighting: 'ambient moonlight',
    era: '1971',
    cast: [
      {
        id: 'cooper',
        name: 'Cooper',
        role: 'Hijacker',
        visualLock: 'man in dark charcoal suit, black sunglasses, dark tie',
        shortLock: 'man in dark charcoal suit, black sunglasses',
      },
    ],
    props: [
      {
        id: 'ransom_bag',
        name: 'Ransom Bag',
        shortLock: 'canvas duffel bag filled with bundled bills',
      },
    ],
    locations: [
      {
        id: 'forest',
        name: 'Washington Forest',
        visualLock: 'dense towering pine trees, muddy floor, misty night air',
        shortLock: 'dense towering pine trees, muddy floor',
        type: 'exterior' as const,
      },
    ],
    events: ['Searchers comb the forest.'],
    withheld: [],
    forbidden: [],
  };
  const compiledAbsentBeat = compileBeatFromSlots(
    {
      beatIndex: 4,
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'forest',
      lighting: 'ambient moonlight',
      castIds: ['cooper'],
      visibleIds: ['cooper', 'ransom_bag'],
      subjectPlacement: 'midground center',
      physicalAction:
        'A muddy clearing under pine branches shows empty overturned leaves framing the absence of the wider ransom bag and no trace of D.B. Cooper across the damp moss.',
      beatCue: 'Cold pale moonlight falls across wet ferns and dark pine trunks.',
    },
    {
      beatIndex: 4,
      textSpan: 'No trace of D.B. Cooper or the ransom bag was ever found.',
      estimatedSeconds: 2.8,
    },
    dbBible as any,
    {
      sceneIndex: 3,
      beatIndex: 4,
      locationId: 'forest',
      view: 'exterior',
      lighting: 'ambient moonlight',
      castIds: ['cooper'],
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
    },
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );
  const absentDetails = compiledAbsentBeat.imagePrompt.split('Details:')[1] || '';
  assert(
    !/Cooper:/i.test(absentDetails) && !/Ransom Bag:/i.test(absentDetails),
    dbCooperSuite,
    '41.4 Suppresses ghost Details locks for absent cast (Cooper) and absent props (Ransom Bag)'
  );

  // ============================================================================
  // SUITE 42: 1904 MARATHON REGRESSION GUARDS (ABBREVS, LIGHTING, SANITIZERS)
  // ============================================================================
  const marathonSuite = '42. Abbreviation, Lighting & Sanitizer Guards';
  const marathonBible = {
    storyGist: 'Chaotic 1904 marathon.',
    archetype: 'character_narrative' as const,
    styleFamily: 'stylized_3d' as const,
    worldStyle: 'low-poly retro 3D',
    colorPalette: 'dusty brown, navy blue, white',
    lighting: 'High-noon direct overhead light, creating distinct, sharp-edged shadows.',
    era: '1904',
    cast: [
      {
        id: 'lorz',
        name: 'Frederick Lorz',
        role: 'Marathon Winner',
        visualLock: '22-year-old male, pale skin, short dark hair, white singlet',
        shortLock: '22-year-old male, pale skin, white singlet',
      },
      {
        id: 'hallucinating_runner',
        name: 'Hallucinating Runner',
        role: 'Marathon Competitor',
        visualLock: '25-year-old male, olive skin, messy black hair, gray jersey',
        shortLock: '25-year-old male, olive skin, gray jersey',
      },
    ],
    props: [],
    locations: [
      {
        id: 'st_louis_course',
        name: 'St. Louis Marathon Course',
        visualLock: 'winding dirt road, wooden fences, blocky trees',
        shortLock: 'winding dirt road, wooden fences, blocky trees',
        type: 'exterior' as const,
      },
    ],
    events: ['Chaos unfolded on the dirt course.'],
    withheld: [],
    forbidden: [],
  };
  const stLouisIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'During the 1904 Olympic marathon in St. Louis, chaos unfolded.',
        estimatedSeconds: 3.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'During the 1904 Olympic marathon in St. Louis,',
            estimatedSeconds: 3.0,
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'st_louis_course',
            lighting: 'high-noon direct overhead light',
            castIds: ['lorz'],
            imagePrompt:
              'Wide Establishing, eye-level, At St. Louis Marathon Course under high-noon direct overhead light, foreground center, facing forward, Frederick Lorz stands on the dusty winding dirt road wearing his white singlet beside wooden fences. Details: Frederick Lorz: 22-year-old male, pale skin, white singlet. St. Louis Marathon Course: winding dirt road, wooden fences, blocky trees. Low poly, retro 3D. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    marathonBible as any,
    'image'
  );
  assert(
    !stLouisIssues.some((i) => /"St"|\("St"\)/.test(i.message)),
    marathonSuite,
    '42.1 Preserves dotted abbreviations (St. Louis Marathon Course) when auditing Details entries'
  );

  const marathonLightClean = formatLightSuffix(
    'High-noon direct overhead light, creating distinct, sharp-edged shadows.'
  );
  assert(
    !/creating\s+distinct/i.test(marathonLightClean) &&
      /high-noon direct overhead light/i.test(marathonLightClean),
    marathonSuite,
    '42.2 Drops dangling participial lighting clauses ("creating distinct,") in formatLightSuffix'
  );

  const cheeredCleaned = sanitizeSoundWordsForImagePrompt(
    'Spectators stand with their arms raised and mouths open in still cheering while runners pass.'
  );
  const mentalCleaned = sanitizeMentalStatesToVisibleCues(
    'The runner contemplates the open metal tin on the dusty ground.'
  );
  assert(
    !/open mouths and raised arms.*open mouths and raised arms|mouths open.*open mouths/i.test(cheeredCleaned) &&
      /frowns intently at/i.test(mentalCleaned) &&
      !/lowers brow while staring/i.test(mentalCleaned),
    marathonSuite,
    '42.3 Avoids duplicating "open mouths and raised arms" after cheering and outputs grammatical "frowns intently at"'
  );

  assert(
    !isCastMemberMentionedInText(
      { id: 'hallucinating_runner', name: 'Hallucinating Runner' },
      'The Race Official holds a raised hand toward the runner while two runners lean on the fence.',
      marathonBible.cast
    ) &&
      isCastMemberMentionedInText(
        { id: 'hallucinating_runner', name: 'Hallucinating Runner' },
        'The hallucinating runner stares down at the open tin.',
        marathonBible.cast
      ),
    marathonSuite,
    '42.4 Stops generic unnamed role words (runner/runners) from matching Hallucinating Runner'
  );

  // ============================================================================
  // SUITE 43: STRUCTURAL FIXES (STYLE TAG, FALLBACK GUARD, UNIVERSAL CHECKS)
  // ============================================================================
  const structSuite = '43. Style Tag, Fallback & Grammar Invariants';
  const clampedLowPoly = clampStyleTag(
    'Low-poly 3D models with vertex-heavy jagged geometry',
    'Low-poly 3D'
  );
  assert(
    !/vertex-heavy$/i.test(clampedLowPoly) &&
      !/\b(?:with|and|featuring|of)$/i.test(clampedLowPoly) &&
      /low-poly 3d/i.test(clampedLowPoly),
    structSuite,
    '43.1 clampStyleTag never leaves orphaned trailing modifiers like "with vertex-heavy"'
  );

  const repairedBatch = repairBrokenPeriodPunctuation(
    'Warm candle light glows while dancers spin inside the street. focused on The page turns to reveal stars. The which remains flat.'
  );
  assert(
    repairedBatch.includes('candlelight') &&
      repairedBatch.includes('in the street') &&
      !repairedBatch.includes('focused on The page') &&
      !repairedBatch.includes('The which remains'),
    structSuite,
    '43.2 Repairs candle light, inside the street, focused-on collision, and The-which fragment'
  );

  const abbrevSplit = splitDetailEntriesPreservingAbbreviations(
    'D.B. Cooper: Dark suit. St. Louis Marathon Course: Dirt road.'
  );
  assert(
    abbrevSplit.length === 2 &&
      abbrevSplit[0] === 'D.B. Cooper: Dark suit' &&
      abbrevSplit[1] === 'St. Louis Marathon Course: Dirt road',
    structSuite,
    '43.3 Shared splitDetailEntriesPreservingAbbreviations preserves D.B. and St. entries intact'
  );

  const realActionBeat = compileBeatFromSlots(
    {
      beatIndex: 2,
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'study',
      lighting: 'warm directional light',
      castIds: ['res'],
      visibleIds: ['res', 'ms'],
      subjectPlacement: 'midground left',
      physicalAction:
        'The Researcher leans quietly over the parchment, studying the circular astronomical diagrams beside the candle.',
      beatCue: 'Warm golden light catches the brass handle of the lens.',
    },
    {
      beatIndex: 2,
      textSpan: 'a lost language,',
      estimatedSeconds: 1.8,
    },
    {
      storyGist: 'Voynich mystery.',
      archetype: 'historical_documentary',
      styleFamily: 'stylized_3d',
      worldStyle: 'low-poly retro 3D',
      colorPalette: 'sepia, parchment beige, oak brown',
      lighting: 'warm directional light',
      cast: [
        {
          id: 'res',
          name: 'The Researcher',
          role: 'Historian',
          visualLock: '35-year-old male, tweed jacket, wire-rimmed glasses',
          shortLock: '35-year-old male, tweed jacket',
        },
      ],
      props: [
        {
          id: 'ms',
          name: 'Voynich Manuscript',
          shortLock: 'aged parchment codex with ink script',
        },
      ],
      locations: [
        {
          id: 'study',
          name: 'Medieval Study Library',
          visualLock: 'stone walls, wooden bookshelves, heavy oak desk',
          shortLock: 'stone walls, oak desk',
          type: 'interior',
        },
      ],
      events: [],
      withheld: [],
      forbidden: [],
    } as any,
    {
      sceneIndex: 3,
      beatIndex: 2,
      locationId: 'study',
      view: 'interior',
      lighting: 'warm directional light',
      castIds: ['res'],
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
    },
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );
  assert(
    !/steadies both extended hands firmly upon/i.test(realActionBeat.imagePrompt) &&
      /circular astronomical diagrams/i.test(realActionBeat.imagePrompt),
    structSuite,
    '43.4 Never overwrites a real model-written action beat with the canned "steadies both extended hands" fallback'
  );

  // ============================================================================
  // SUITE 44: STRUCTURED DETAILS, CROWD SCALE, PROP SYNC & CONCISE PROMPT
  // ============================================================================
  const preVideoSuite = '44. Pre-Video Hardening (Details, Scale, Props)';
  const taigaCrowdBeat = compileBeatFromSlots(
    {
      beatIndex: 2,
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'taiga',
      lighting: 'cool daylight',
      castIds: [],
      visibleIds: [],
      subjectPlacement: 'foreground left',
      physicalAction:
        'A sprawling crowd fills the entire square while a researcher inspects bare soil near tripod legs beside fallen pine trunks.',
      beatCue: 'Cool pale daylight crosses the wide cobblestone clearing.',
    },
    {
      beatIndex: 2,
      textSpan: 'the entire square filled with searchers near the tripod',
      estimatedSeconds: 2.0,
    },
    {
      storyGist: 'Tunguska search.',
      archetype: 'historical_documentary',
      styleFamily: 'stylized_3d',
      worldStyle: 'low-poly retro 3D',
      colorPalette: 'pine green, slate grey, brown',
      lighting: 'cool daylight',
      cast: [],
      props: [
        {
          id: 'transit',
          name: 'Surveyors Transit',
          shortLock: 'brass tripod, angular metal lens casing, thin adjustable legs',
        },
      ],
      locations: [
        {
          id: 'taiga',
          name: 'Siberian Taiga',
          visualLock: 'vast forest, rocky ground, fallen pine trees',
          shortLock: 'vast forest, rocky ground',
          type: 'exterior',
        },
      ],
      events: [],
      withheld: [],
      forbidden: [],
    } as any,
    {
      sceneIndex: 3,
      beatIndex: 2,
      locationId: 'taiga',
      view: 'exterior',
      lighting: 'cool daylight',
      castIds: [],
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
    },
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );
  assert(
    Array.isArray(taigaCrowdBeat.detailsEntries) &&
      taigaCrowdBeat.detailsEntries.length >= 1 &&
      taigaCrowdBeat.shotType === 'Wide Shot' &&
      /^Wide Shot,/i.test(taigaCrowdBeat.imagePrompt) &&
      taigaCrowdBeat.detailsEntries.some((d) => d.label === 'Surveyors Transit'),
    preVideoSuite,
    '44.1 Populates structured beat.detailsEntries, promotes Close-Up to Wide Shot on sprawling crowd beats, and auto-syncs mentioned props (tripod -> Surveyors Transit)'
  );

  assert(
    batchWordBudgetInfo.prompt.includes('RAPID-CUT VARIETY') &&
      batchWordBudgetInfo.prompt.length < 18000,
    preVideoSuite,
    '44.2 Step 3 writer prompt stays concise and keeps rapid-cut variety guidance intact'
  );

  // ============================================================================
  // SUITE 45: MARKDOWN FILENAME NAMING & OFFLINE AUDIT HELPER
  // ============================================================================
  const exportHelperSuite = '45. Markdown Filename & Offline Audit Helper';
  const wordSafeFilename = buildMarkdownExportFilename({
    title: 'A baker kneads nightmares into sourdough loaves at midnight',
    format: 'short',
    platform: 'TikTok',
    generationMode: 'image',
  });
  assert(
    wordSafeFilename === 'a-baker-kneads-nightmares-into-sourdough-loaves-tiktok-image-storyboard.md',
    exportHelperSuite,
    '45.1 buildMarkdownExportFilename truncates cleanly at word boundary without chopping words or leaving dangling connectors'
  );

  const generalFilename = buildMarkdownExportFilename({
    fallbackText: 'In this town every time you buy something the price glows above your head',
    format: 'long',
    platform: 'General/Any (16:9)',
    generationMode: 'video',
  });
  assert(
    !generalFilename.includes('general-any') &&
      generalFilename.endsWith('-16x9-video-storyboard.md') &&
      !generalFilename.includes('-some-'),
    exportHelperSuite,
    '45.2 buildMarkdownExportFilename normalizes General/Any platform slugs and tags video vs image mode'
  );

  const sanitizedCustom = sanitizeMarkdownFilename('  My/Cool:Story?.md.md  ');
  assert(
    sanitizedCustom === 'My-Cool-Story.md',
    exportHelperSuite,
    '45.3 sanitizeMarkdownFilename strips reserved OS characters and prevents duplicate .md.md extensions'
  );

  const stamped = stampFlaggedIssuesOnScenes(
    [
      {
        index: 1,
        narratorLine: 'Test.',
        estimatedSeconds: 2,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Test.',
            imagePrompt: 'Medium Shot, eye-level, neutral light.',
            estimatedSeconds: 2,
            flaggedIssue: 'Existing note',
          },
        ],
      },
    ],
    [
      {
        sceneIndex: 1,
        beatIndex: 1,
        severity: 'error',
        code: 'missing_location',
        message: 'Location lock missing',
      },
      {
        sceneIndex: 1,
        beatIndex: 1,
        severity: 'error',
        code: 'missing_location',
        message: 'Location lock missing',
      },
    ]
  );
  assert(
    stamped[0].beats[0].flaggedIssue === 'Existing note; Location lock missing' &&
      typeof collectCombinedErrorIssues === 'function',
    exportHelperSuite,
    '45.4 stampFlaggedIssuesOnScenes deduplicates messages and preserves existing beat notes offline'
  );

  // ============================================================================
  // SUITE 46: DEEP-AUDIT STORYBOARD CONTINUITY, FALLBACK & STYLE FIXES
  // ============================================================================
  const deepAuditSuite = '46. Deep-Audit Storyboard Fixes';

  // 46.1 Telegraph Operator must not falsely match "Telegraph Key" / "Telegraph Office"
  const carringtonCastStub = [
    { id: 'carrington', name: 'Richard Carrington' },
    { id: 'operator', name: 'Telegraph Operator' },
  ];
  assert(
    !isCastMemberMentionedInText(
      carringtonCastStub[1],
      'Richard Carrington shifts weight near Telegraph Key inside Telegraph Office.',
      carringtonCastStub,
      ['Telegraph Key', 'Telegraph Office']
    ) &&
      !isCastMemberMentionedInText(
        carringtonCastStub[1],
        'Sparks arc across the telegraph key on the desk.',
        carringtonCastStub
      ) &&
      isCastMemberMentionedInText(
        carringtonCastStub[1],
        'The Telegraph Operator recoils from the sparking brass lever.',
        carringtonCastStub
      ),
    deepAuditSuite,
    '46.1 isCastMemberMentionedInText prevents Telegraph Key / Telegraph Office from falsely matching Telegraph Operator'
  );

  // 46.2 clampStyleTag preserves PlayStation 1 & retro low-poly descriptors
  const ps1Tag = clampStyleTag(
    'Low poly retro PlayStation 1 aesthetic, flat vertex coloring, jagged geometry',
    'Low poly retro PlayStation 1 aesthetic'
  );
  assert(
    /PlayStation\s*1/i.test(ps1Tag) && !/\bPlayStation\s+aesthetic\b/i.test(ps1Tag),
    deepAuditSuite,
    '46.2 clampStyleTag preserves PlayStation 1 version token instead of dropping "1"'
  );

  // 46.3 Verbless fallback never teleports cast[0] / props[0] into unrelated unpeopled beats
  const carringtonBibleStub: StoryBible = {
    cast: [
      {
        id: 'carrington',
        name: 'Richard Carrington',
        role: 'Astronomer',
        visualLock: '33-year-old male, fair skin, neatly combed brown hair, sideburns, black frock coat, crisp white vest',
        exteriorLock: '33-year-old male, brown hair, mustache, black frock coat, dark trousers',
        interiorLock: '33-year-old male, brown hair, mustache, black frock coat, dark trousers',
        firstSceneIndex: 2,
      },
      {
        id: 'operator',
        name: 'Telegraph Operator',
        role: 'Worker',
        visualLock: '25-year-old male, pale skin, short dark hair, drab brown vest, white rolled-sleeve shirt',
        firstSceneIndex: 8,
      },
    ],
    props: [
      {
        id: 'telegraph_key',
        name: 'Telegraph Key',
        shortLock: 'brass base, hinged metal lever, wooden knob',
        firstSceneIndex: 7,
      },
      {
        id: 'wooden_stage',
        name: 'Wooden Stage',
        shortLock: 'rough hewn wooden planks, sturdy posts',
        firstSceneIndex: 11,
      },
    ],
    locations: [
      {
        id: 'orbital_vista',
        name: 'Orbital Vista',
        locationType: 'exterior',
        visualLock: 'spherical planet Earth, deep void, distant sun',
        fixedElements: ['planetary sphere'],
      },
      {
        id: 'wooden_stage_loc',
        name: 'Wooden Stage',
        locationType: 'exterior',
        visualLock: 'raised wooden platform, rough timber planks',
        fixedElements: ['wooden platform'],
      },
      {
        id: 'solar_observatory',
        name: 'Solar Observatory',
        locationType: 'interior',
        visualLock: 'wooden room, brass telescope, white projection screen',
        exteriorLock: 'brick building, wooden roof structure',
        interiorLock: 'wooden room, brass telescope, projection screen',
        fixedElements: ['telescope', 'projection screen'],
      },
    ],
    whereabouts: [
      {
        sceneIndex: 2,
        castId: 'carrington',
        castName: 'Richard Carrington',
        locationId: 'solar_observatory',
        place: 'Solar Observatory',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
      {
        sceneIndex: 8,
        castId: 'operator',
        castName: 'Telegraph Operator',
        locationId: 'solar_observatory',
        place: 'Solar Observatory',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
      {
        sceneIndex: 1,
        castId: 'none',
        castName: 'none',
        locationId: 'orbital_vista',
        place: 'Orbital Vista',
        insideOutside: 'outside',
        suited: 'unsuited',
      },
    ],
    events: ['solar flare erupts'],
    withheld: [],
    forbidden: [],
    worldStyle: 'Low poly retro PlayStation 1 aesthetic',
    colorPalette: 'sepia, blue, white',
    lighting: 'warm geometric sunlight',
    styleFamily: 'stylized_3d',
    assumptions: [],
  };
  const orbitalFallbackBeat = validateAndSanitizeBeat(
    {
      beatIndex: 7,
      textSpan: 'a solar flare erupted.',
      imagePrompt: 'Close-Up, over-the-shoulder, At Orbital Vista under bright yellow glare, foreground right.',
      shotType: 'Close-Up',
      cameraAngle: 'over-the-shoulder',
      view: 'exterior',
      locationId: 'orbital_vista',
      castIds: [],
      estimatedSeconds: 1.7,
    },
    {
      beatIndex: 7,
      textSpan: 'a solar flare erupted.',
      estimatedSeconds: 1.7,
    },
    carringtonBibleStub,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  assert(
    !/Richard Carrington/i.test(orbitalFallbackBeat.imagePrompt) &&
      !/Telegraph Key/i.test(orbitalFallbackBeat.imagePrompt) &&
      /planetary sphere|Orbital Vista/i.test(orbitalFallbackBeat.imagePrompt),
    deepAuditSuite,
    '46.3 Verbless fallback uses location-only atmospheric detail instead of teleporting cast[0]/props[0]'
  );

  // 46.4 Indoor close-up never leaks exteriorLock ("brick building, wooden roof structure")
  const indoorObsLock = selectLocationLockForView(
    carringtonBibleStub.locations[2],
    'interior',
    'warm sepia light',
    2,
    5,
    'A cluster of dark sunspots is projected clearly onto the projection screen.'
  );
  assert(
    !/brick building|wooden roof structure/i.test(indoorObsLock) &&
      /telescope|projection screen|wooden room/i.test(indoorObsLock),
    deepAuditSuite,
    '46.4 selectLocationLockForView prevents exterior facade lock from leaking onto indoor projection screen beat'
  );

  // 46.5 Duplicate sentence, consecutive phrase & indefinite article cleanup + lowercase opening place
  const cleanedDupBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'They constructed a wooden stage',
      imagePrompt:
        'Wide Establishing, high-angle, At Wooden Stage under natural daylight, midground center, facing void, facing void. Workers secure the planks to a irregular frame. Workers secure the planks to a irregular frame.',
      shotType: 'Wide Establishing',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'wooden_stage_loc',
      castIds: [],
      estimatedSeconds: 2.1,
    },
    {
      beatIndex: 1,
      textSpan: 'They constructed a wooden stage',
      estimatedSeconds: 2.1,
    },
    carringtonBibleStub,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 11 }
  );
  const dupWorkerMatches = cleanedDupBeat.imagePrompt.match(/Workers secure the planks/gi) || [];
  assert(
    !/facing void,\s*facing void/i.test(cleanedDupBeat.imagePrompt) &&
      /\ban irregular frame\b/i.test(cleanedDupBeat.imagePrompt) &&
      dupWorkerMatches.length <= 1,
    deepAuditSuite,
    '46.5 validateAndSanitizeBeat removes consecutive duplicate phrases, duplicate sentences, and fixes "a irregular" -> "an irregular"'
  );

  // 46.6 compileStoryBeatLedger reconciles sideburns vs mustache & cross-dedupes Wooden Stage prop vs location
  const reconciledBible = compileStoryBeatLedger(
    carringtonBibleStub,
    [
      {
        index: 1,
        narratorLine: 'In 1859, the storm hit.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'In 1859, the storm hit.', estimatedSeconds: 3 }],
      },
    ],
    false
  );
  const reconciledCarrington = reconciledBible.cast.find((c) => c.id === 'carrington');
  assert(
    Boolean(reconciledCarrington) &&
      !/mustache/i.test(reconciledCarrington?.exteriorLock || '') &&
      !/mustache/i.test(reconciledCarrington?.interiorLock || '') &&
      !(reconciledBible.props || []).some((p) => p.name === 'Wooden Stage'),
    deepAuditSuite,
    '46.6 compileStoryBeatLedger reconciles sideburns vs mustache across sub-locks and dedupes Wooden Stage between Locations and Props'
  );

  // 46.7 Markdown export omits "none" whereabouts rows and cross-dedupes Prop vs Location sheets
  const mdExportSample = generateProductionMarkdown(
    {
      title: 'Mary Celeste',
      totalDurationSeconds: 10,
      generationMode: 'image',
      storyBible: carringtonBibleStub,
      styleProfile: {
        artStyle: 'Low poly retro PlayStation 1 aesthetic',
        colorPalette: 'deep blue, dark brown',
        lighting: 'cool white',
        eraAndSetting: '1872 Atlantic',
      },
      characterSheet: {},
      locationSheet: {
        'Wooden Stage': 'raised wooden platform, rough timber planks',
      },
      scenes: [
        {
          index: 1,
          narratorLine: 'Completely abandoned, not a single soul was ever found.',
          estimatedSeconds: 5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'Completely abandoned,',
              imagePrompt: 'Wide Shot, eye-level, At Wooden Stage under cool white light. Low poly retro PlayStation 1 aesthetic.',
              estimatedSeconds: 5,
            },
          ],
        },
      ],
    } as any,
    'short',
    'TikTok'
  );
  const propSheetSection = mdExportSample.split('## Prop Continuity Sheet')[1]?.split('## ')[0] || '';
  assert(
    !/Scene 1 · none:/i.test(mdExportSample) &&
      !/\*\*Wooden Stage:\*\*/i.test(propSheetSection),
    deepAuditSuite,
    '46.7 generateProductionMarkdown omits "none" whereabouts rows and cross-dedupes Wooden Stage from Prop Continuity Sheet'
  );

  // 46.8 Auditor skips keyActors on absence_mystery, places, and placeholders; no false Telegraph Operator arrival
  const auditIssues46 = validateContinuityAndLedger(
    [
      {
        index: 2,
        narratorLine: 'Her cargo of industrial alcohol was largely intact, and not a single soul was ever found.',
        estimatedSeconds: 4,
        keyAction: 'alcohol was largely intact',
        keyActors: ['the crew'],
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Her cargo of industrial alcohol',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            view: 'interior',
            locationId: 'solar_observatory',
            castIds: [],
            showsKeyAction: true,
            imagePrompt:
              'Medium Shot, low-angle, Inside Solar Observatory under warm light, foreground center, Wooden casks stand tightly stacked in neat rows with reinforced metal hoops gleaming under the steady light. Low poly retro PlayStation 1 aesthetic.',
            estimatedSeconds: 4,
          },
        ],
      },
      {
        index: 3,
        narratorLine: 'The aurora borealis was visible as far south as the Caribbean, Mexico, and Hawaii.',
        estimatedSeconds: 4,
        keyAction: 'aurora borealis was visible',
        keyActors: ['Caribbean', 'Mexico', 'Hawaii', 'actors', 'human'],
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The aurora borealis was visible',
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            view: 'exterior',
            locationId: 'orbital_vista',
            castIds: [],
            showsKeyAction: true,
            imagePrompt:
              'Wide Shot, low-angle, At Orbital Vista under glowing aurora light, background center, Shimmering red and neon green aurora ribbons sweep brightly across the night sky above the planet sphere while Richard Carrington notes the Telegraph Key reading. Low poly retro PlayStation 1 aesthetic.',
            estimatedSeconds: 4,
          },
        ],
      },
    ],
    carringtonBibleStub,
    'image',
    { yearStampEnabled: false }
  );
  assert(
    !auditIssues46.some((i) => i.code === 'missing_verb_payoff') &&
      !auditIssues46.some(
        (i) => i.code === 'whereabouts_mismatch' && /Telegraph Operator/i.test(i.message)
      ),
    deepAuditSuite,
    '46.8 Auditor skips ghost-ship/place/placeholder keyActors and avoids false Telegraph Operator premature-arrival flags'
  );

  // ============================================================================
  // SUITE 47: ARCHITECTURAL UPGRADES (SCHEMA ENUMS, TRAITS, DRIFT & REWRITER)
  // ============================================================================
  const archSuite = '47. Architectural Upgrades & Golden Regressions';

  // 47.1 buildScopedSceneBatchSchema locks locationId, castIds, visibleIds, and minLength on physicalAction
  const contractBible: StoryBible = {
    ...carringtonBibleStub,
    locations: [
      ...carringtonBibleStub.locations,
      {
        id: 'modern_lab',
        name: 'Modern Lab',
        locationType: 'interior',
        visualLock: 'steel desks, glass monitors, computer cables',
        fixedElements: ['monitors', 'steel desk'],
      },
      {
        id: 'mountain_ridge',
        name: 'Mountain Ridge',
        locationType: 'exterior',
        visualLock: 'jagged granite rocks, exposed cliff',
        fixedElements: ['granite boulders'],
      },
    ],
    cast: [
      {
        ...carringtonBibleStub.cast[0],
        traits: {
          age: '33-year-old',
          gender: 'male',
          skin: 'fair skin',
          hair: 'neatly combed brown hair',
          facialHair: 'sideburns',
          outfit: ['black frock coat', 'crisp white vest', 'dark trousers'],
        },
      },
      {
        id: 'modern_researcher',
        name: 'Modern Researcher',
        role: 'Scientist',
        traits: {
          age: '30-year-old',
          gender: 'female',
          skin: 'olive skin',
          hair: 'dark bob-cut hair',
          outfit: ['blue lab coat', 'charcoal grey shirt'],
          accessories: ['rectangular glasses'],
        },
        visualLock: '30-year-old female, olive skin, dark bob-cut hair, rectangular glasses, blue lab coat, charcoal grey shirt',
        firstSceneIndex: 15,
      },
    ],
    props: [
      {
        id: 'lute',
        name: 'Lute',
        shortLock: 'curved hollow wooden body, long neck, thin metal strings',
        actionVerbs: ['pluck', 'strum'],
        forbiddenVerbs: ['bow'],
        firstSceneIndex: 11,
      },
      {
        id: 'telegraph_key',
        name: 'Telegraph Key',
        shortLock: 'brass base, hinged metal lever, wooden knob',
        firstSceneIndex: 7,
      },
    ],
    sceneContracts: [
      {
        sceneIndex: 15,
        eraGroup: 'modern_day',
        locationId: 'modern_lab',
        allowedCastIds: ['modern_researcher'],
        allowedPropIds: [],
        sceneMode: 'inhabited',
      },
      {
        sceneIndex: 16,
        eraGroup: '1872',
        locationId: 'mountain_ridge',
        allowedCastIds: [],
        allowedPropIds: [],
        sceneMode: 'absence_mystery',
      },
    ],
  };

  const modernSchema = buildScopedSceneBatchSchema(contractBible, [{ index: 15 }]) as any;
  const modernBeatProps = modernSchema.properties.scenes.items.properties.beats.items.properties;
  const ghostSchema = buildScopedSceneBatchSchema(contractBible, [{ index: 16 }]) as any;
  const ghostBeatProps = ghostSchema.properties.scenes.items.properties.beats.items.properties;
  assert(
    JSON.stringify(modernBeatProps.locationId.enum) === JSON.stringify(['modern_lab']) &&
      JSON.stringify(modernBeatProps.castIds.items.enum) === JSON.stringify(['modern_researcher']) &&
      modernBeatProps.physicalAction.minLength === 40 &&
      ghostBeatProps.castIds.maxItems === 0,
    archSuite,
    '47.1 buildScopedSceneBatchSchema enforces dynamic per-scene enum locks, minLength gate, and maxItems=0 on absence_mystery scenes'
  );

  // 47.2 synthesizeLocksFromTraits generates consistent sideburns across every view with zero mustache drift
  const synth = synthesizeLocksFromTraits(contractBible.cast[0]);
  assert(
    Boolean(synth) &&
      /sideburns/i.test(synth!.visualLock) &&
      /sideburns/i.test(synth!.exteriorLock) &&
      /sideburns/i.test(synth!.interiorLock) &&
      /sideburns/i.test(synth!.detailLock) &&
      !/mustache/i.test(`${synth!.visualLock} ${synth!.exteriorLock} ${synth!.interiorLock}`),
    archSuite,
    '47.2 synthesizeLocksFromTraits builds identical facial hair and outfit traits across all views'
  );

  // 47.3 enforceGarmentColorConsistency fixes Modern Researcher "clean white lab coat" -> "blue lab coat"
  const fixedCoat = enforceGarmentColorConsistency(
    'Modern Researcher wears a clean white lab coat while inspecting the cyan monitor.',
    [contractBible.cast[1]]
  );
  assert(
    /\bblue lab coat\b/i.test(fixedCoat) && !/\bwhite lab coat\b/i.test(fixedCoat),
    archSuite,
    '47.3 enforceGarmentColorConsistency repairs outfit color drift against locked character traits'
  );

  // 47.4 enforceInstrumentVerbAccuracy fixes bowing a lute -> plucking/strumming
  const fixedLute = enforceInstrumentVerbAccuracy(
    'The musician pulls his bow aggressively across the strings of the lute. Violent movement of bow.',
    contractBible.props
  );
  assert(
    !/pulls his bow|Violent movement of bow/i.test(fixedLute) &&
      /plucks the strings aggressively/i.test(fixedLute),
    archSuite,
    '47.4 enforceInstrumentVerbAccuracy prevents bowing a plucked lute'
  );

  // 47.5 rewriteNegativeEvidenceToPositive cleans Mary Celeste & Dancing Plague negative echoes cleanly
  const cleanedMary = rewriteNegativeEvidenceToPositive(
    'The barrels are tightly packed, showing no signs of shift or previous movement. No splatters, tears, or frantic scribbles disturb the final sentence, revealing no mention of trouble. No dancers remain.'
  );
  assert(
    !/no signs of shift|no splatters|no mention of trouble|No dancers remain/i.test(cleanedMary) &&
      /tightly wedged and evenly aligned/i.test(cleanedMary) &&
      /clean margins and smooth, uncreased paper frame/i.test(cleanedMary) &&
      /weathered stage stands empty and quiet/i.test(cleanedMary),
    archSuite,
    '47.5 rewriteNegativeEvidenceToPositive translates negative narration echoes into positive visual evidence'
  );

  // 47.6 Runtime sceneContract overrides drifted locationId & strips off-era cast from Modern Lab beat
  const contractedBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      textSpan: 'If an event of the same magnitude were to occur today,',
      imagePrompt:
        'Medium Shot, eye-level, At Solar Observatory under cool fluorescent light, midground center, Modern Researcher wears a clean white lab coat beside glass monitors.',
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'solar_observatory',
      castIds: ['carrington', 'modern_researcher'],
      estimatedSeconds: 2.1,
    },
    {
      beatIndex: 2,
      textSpan: 'If an event of the same magnitude were to occur today,',
      estimatedSeconds: 2.1,
    },
    contractBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 15 }
  );
  assert(
    contractedBeat.locationId === 'modern_lab' &&
      !(contractedBeat.castIds || []).includes('carrington') &&
      /blue lab coat/i.test(contractedBeat.imagePrompt),
    archSuite,
    '47.6 Runtime sceneContract enforces modern_lab location, strips off-era Richard Carrington, and fixes coat color drift'
  );

  // ============================================================================
  // TEST SUITE 48: BIG EAR / WOW! SIGNAL SYSTEMIC FIXES
  // ============================================================================
  const bigEarSuite = '48. Big Ear Systemic Fixes';

  // 48.1 splitTextIntoSentences keeps inline exclamation followed by lowercase in one sentence
  const wowSplit = splitTextIntoSentences(
    'Astronomer Jerry Ehman circled 6EQUJ5 on the paper and scrawled Wow! in red ink. The signal never repeated.'
  );
  assert(
    wowSplit.length === 2 && /scrawled Wow! in red ink\.$/i.test(wowSplit[0]),
    bigEarSuite,
    '48.1 splitTextIntoSentences merges "Wow! in red ink." into one sentence instead of creating a standalone fragment scene'
  );

  const bigEarBible: StoryBible = {
    worldStyle: 'Low poly retro PS1-style, angular geometry, pixelated textures, vertex-heavy models.',
    styleTag: 'Low poly PS1-style stylized 3d render.',
    colorPalette: 'Earth tones, beige, white, space black, deep purple, red accent.',
    lighting: 'Hard directional light, sharp shadow edges',
    styleFamily: 'stylized_3d',
    era: '1977 and modern day',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'jerry',
        name: 'Jerry Ehman',
        role: 'Astronomer',
        visualLock: '38-year-old male, fair skin, brown side-parted hair, thick black glasses, brown corduroy jacket',
        shortLock: 'thick black glasses, brown corduroy jacket',
        firstSceneIndex: 3,
      },
      {
        id: 'researchers',
        name: 'Modern Researchers',
        role: 'Scientists',
        visualLock: '30-year-old group, diverse skin tones, short neat hair, white lab coat, blue shirt',
        shortLock: 'white lab coat, blue shirt',
        firstSceneIndex: 7,
      },
    ],
    props: [
      {
        id: 'big_ear_telescope',
        name: 'Big Ear Telescope',
        shortLock: 'massive metallic parabolic dish, steel truss frame',
      },
      {
        id: 'data_printout',
        name: 'Data Printout',
        shortLock: 'continuous perforated white paper roll, black grid lines',
      },
    ],
    locations: [
      {
        id: 'ohio_field',
        name: 'Ohio State Field',
        locationType: 'exterior',
        visualLock: 'flat grassy clearing, large metal structure, gravel maintenance road',
      },
      {
        id: 'control_station',
        name: 'Big Ear Control Station',
        locationType: 'interior',
        visualLock: 'Small cramped room, beige walls, glowing oscilloscopes, large data printers, tangled cables',
      },
      {
        id: 'jerry_desk',
        name: "Jerry's Desk",
        locationType: 'interior',
        visualLock: 'Wooden desk, green shaded lamp, stacks of paper, rotary phone',
      },
      {
        id: 'sagittarius_cluster',
        name: 'Sagittarius Star Cluster',
        locationType: 'exterior',
        environmentType: 'outer_space',
        visualLock: 'Deep void filled with distant point-lights, dense nebulous clouds',
      },
      {
        id: 'modern_center',
        name: 'Modern Analysis Center',
        locationType: 'interior',
        visualLock: 'Clean white walls, modern computer arrays, server racks, swivel chairs',
      },
    ],
    whereabouts: [
      { sceneIndex: 3, castId: 'jerry', castName: 'Jerry Ehman', locationId: 'jerry_desk', place: "Jerry's Desk", insideOutside: 'inside', suited: 'unsuited' },
    ],
    sceneContracts: [
      {
        sceneIndex: 11,
        locationId: 'sagittarius_cluster',
        allowedCastIds: [],
        allowedPropIds: [],
        sceneMode: 'abstract_concept',
      },
    ],
  };

  // 48.2 Subject-preserving occupies cleanup keeps opening subjects in Scene 11 style lines
  const preservedSpaceLine = enforceCanonicalFieldOrder(
    'A faint signal beacon occupies midground left, flickers intensely at the jagged edge of a dense purple nebula. The luminous tail of the signal occupies foreground left, slowly fades into space.',
    bigEarBible.locations[3],
    'exterior',
    'natural light',
    bigEarBible
  );
  assert(
    /A faint signal beacon\s+flickers intensely/i.test(preservedSpaceLine) &&
      /The luminous tail of the signal\s+slowly fades/i.test(preservedSpaceLine) &&
      !/under natural light/i.test(preservedSpaceLine) &&
      /under dim starlight/i.test(preservedSpaceLine),
    bigEarSuite,
    '48.2 enforceCanonicalFieldOrder preserves grammatical subjects around "occupies" and replaces natural light with dim starlight in outer_space'
  );

  // 48.3 Bidirectional exterior/interior lock guard blocks cramped room lock on outdoor siding shot
  const exteriorStationLock = selectLocationLockForView(
    bigEarBible.locations[1],
    'exterior',
    'dim ambient light',
    14,
    1,
    'The angular beige control room building sits alone on the flat Ohio field, its exterior walls catching hard shadow edges.'
  );
  assert(
    !/small cramped room|oscilloscopes|data printers|tangled cables/i.test(exteriorStationLock),
    bigEarSuite,
    '48.3 selectLocationLockForView blocks interior room lock on exterior siding/field beats'
  );

  // 48.4 Outer-space guard reroutes unsuited researchers to Modern Analysis Center, and space contract strips telescope prop
  const reroutedResearchers = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      textSpan: 'the same coordinates',
      imagePrompt:
        'Wide Shot, eye-level, At Sagittarius Star Cluster under natural light, midground center, Three researchers stand pointing at a paper printout while scanning the coordinates.',
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'sagittarius_cluster',
      castIds: ['researchers'],
      visibleIds: ['researchers'],
      estimatedSeconds: 1.5,
    },
    { beatIndex: 2, textSpan: 'the same coordinates', estimatedSeconds: 1.5 },
    bigEarBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 8 }
  );
  const spaceContractedBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'Or was it',
      imagePrompt:
        'Wide Establishing, high-angle, At Sagittarius Star Cluster under dim ambient light, midground left, A bright radio wave pulse radiates outward into the cosmic void.',
      shotType: 'Wide Establishing',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'sagittarius_cluster',
      castIds: [],
      visibleIds: ['big_ear_telescope'],
      estimatedSeconds: 1.3,
    },
    { beatIndex: 1, textSpan: 'Or was it', estimatedSeconds: 1.3 },
    bigEarBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 11 }
  );
  assert(
    reroutedResearchers.locationId === 'modern_center' &&
      !(spaceContractedBeat.visibleIds || []).includes('big_ear_telescope') &&
      !/Big Ear Telescope:/i.test(spaceContractedBeat.imagePrompt),
    bigEarSuite,
    '48.4 Outer-space guard reroutes unsuited researchers to Modern Analysis Center and filters off-contract Big Ear Telescope from visibleIds'
  );

  // 48.5 Generalized negative-to-positive rewriter clears unseen Big Ear negative phrasing
  const cleanedWow = rewriteNegativeEvidenceToPositive(
    'The grid lines appear rigid, showing no evidence of a repeating pattern or secondary signal sequence. The void offers no answering radio signal. The building sits still while no people or light move within. The glow hovers without any physical body attached to its core. The observer stares at darkness that offers no return signal.'
  );
  assert(
    !/no evidence of|offers no answering|no people or light move|without any physical body|offers no return signal/i.test(
      cleanedWow
    ),
    bigEarSuite,
    '48.5 rewriteNegativeEvidenceToPositive generalizes across unseen Big Ear negative phrasing'
  );

  // 48.6 Auditor reports wrong indoor room instead of "placed outdoors", flags daylight+black sky, and catches truncated adjective tails
  const auditIssues48 = validateContinuityAndLedger(
    [
      {
        index: 3,
        estimatedSeconds: 2,
        narratorLine: 'Jerry reviewed the printout.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Jerry reviewed the printout.',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'control_station',
            castIds: ['jerry'],
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, eye-level, At Big Ear Control Station under soft white light, midground center, Jerry Ehman leans over the printout. Low poly PS1-style stylized 3d render. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 1,
        estimatedSeconds: 1.7,
        narratorLine: 'The constellation Sagittarius.',
        beats: [
          {
            beatIndex: 6,
            textSpan: 'of the constellation Sagittarius.',
            shotType: 'Wide Establishing',
            cameraAngle: 'low-angle',
            view: 'exterior',
            locationId: 'ohio_field',
            castIds: [],
            estimatedSeconds: 1.7,
            imagePrompt:
              'Wide Establishing, low-angle, At Ohio State Field under sunny afternoon light, background center, Bright stars form the constellation in the deep black sky. Sharp starlight points glimmer. Low poly PS1-style stylized 3d render. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    bigEarBible,
    'image'
  );
  const wrongRoomMsg = auditIssues48.find(
    (x) => x.sceneIndex === 3 && x.code === 'whereabouts_mismatch'
  )?.message;
  const skyConflictMsg = auditIssues48.find(
    (x) => x.sceneIndex === 1 && /Daylight lighting header conflicts/i.test(x.message)
  );
  assert(
    Boolean(wrongRoomMsg) &&
      !/placed outdoors/i.test(wrongRoomMsg || '') &&
      /Big Ear Control Station/i.test(wrongRoomMsg || '') &&
      Boolean(skyConflictMsg) &&
      isSentenceBrokenOrCutoff('They wait for an unheard.') &&
      isSentenceBrokenOrCutoff('Leaving behind only the scattered, unchanging.'),
    bigEarSuite,
    '48.6 Auditor labels indoor room mismatch accurately, flags sunny+night-sky conflict, and catches truncated adjective tails'
  );

  // ============================================================================
  // TEST SUITE 49: YEAR STAMP DEFAULT-ON & EMU WAR SYSTEMIC FIXES
  // ============================================================================
  const emuSuite = '49. Year Stamp & Emu War Fixes';

  // 49.1 extractYearStampFromText detects "In late 1932," and "On August 15, 1977,"
  const stamp1932 = extractYearStampFromText('In late 1932, the Australian government faced a crisis.');
  const stamp1977 = extractYearStampFromText('On August 15, 1977, the Big Ear radio telescope detected a signal.');
  assert(
    stamp1932?.display === '1932' && stamp1977?.display === 'AUG 15, 1977',
    emuSuite,
    '49.1 extractYearStampFromText extracts "1932" from "In late 1932," and "AUG 15, 1977" from "On August 15, 1977,"'
  );

  // 49.2 extractQuantityCuesAndAgents preserves comma-separated quantities like "20,000 emus"
  const qtyRes = extractQuantityCuesAndAgents('Around 20,000 emus migrated across the wheat belt.');
  assert(
    qtyRes.quantityCues.some((q) => /20,000\s+emus/i.test(q)) &&
      !qtyRes.quantityCues.some((q) => /^000\s+emus/i.test(q)),
    emuSuite,
    '49.2 extractQuantityCuesAndAgents keeps "20,000 emus" intact instead of clipping to "000 emus"'
  );

  // 49.3 isCastMemberMentionedInText masks depicted/meta cast references and place/folklore phrases
  const emuCast: StoryBible['cast'][number] = {
    id: 'emu_flock',
    name: 'Emu',
    role: 'Wild birds',
    visualLock: 'tall flightless bird, shaggy brown feathers, long neck',
    shortLock: 'shaggy brown feathers, long neck',
    firstSceneIndex: 1,
  };
  const aussieCast: StoryBible['cast'][number] = {
    id: 'australian_soldiers',
    name: 'Australian Soldiers',
    role: 'Military',
    visualLock: '28-year-old male, khaki uniform, slouch hat',
    shortLock: 'khaki uniform, slouch hat',
    firstSceneIndex: 3,
  };
  const emuCastList = [emuCast, aussieCast];
  assert(
    !isCastMemberMentionedInText(emuCast, 'A book cover displays the title The Great Emu War.', emuCastList) &&
      !isCastMemberMentionedInText(emuCast, 'Satirical caricatures of emus appear on aged newsprint.', emuCastList) &&
      !isCastMemberMentionedInText(emuCast, 'Ink sketches of emus march across a parchment map.', emuCastList) &&
      !isCastMemberMentionedInText(emuCast, 'Commemorative text about the emu conflict adorns a plaque.', emuCastList) &&
      !isCastMemberMentionedInText(aussieCast, 'Wide dust plains stretch across the Australian Outback.', emuCastList) &&
      !isCastMemberMentionedInText(aussieCast, 'The story entered Australian folklore.', emuCastList),
    emuSuite,
    '49.3 isCastMemberMentionedInText masks depicted/meta cast mentions and geographic/folklore compound nouns'
  );

  // 49.4 selectLocationLockForView blocks interior room/tent locks on outdoor field and camp beats
  const shedLoc: StoryBible['locations'][number] = {
    id: 'farm_base',
    name: 'Campion Farm',
    locationType: 'interior',
    visualLock: 'small wooden shed, simple desk, wooden chair, dusty window',
  };
  const campLoc: StoryBible['locations'][number] = {
    id: 'military_camp',
    name: 'Outback Camp',
    locationType: 'interior',
    visualLock: 'canvas tent interior, metal storage trunk, folding cot',
  };
  const outdoorFieldLock = selectLocationLockForView(
    shedLoc,
    'exterior',
    'harsh sunlight',
    4,
    1,
    'Soldiers drive a flatbed truck across a dry golden wheat field bordered by a broken wooden fence.'
  );
  const outdoorCampLock = selectLocationLockForView(
    campLoc,
    'exterior',
    'harsh sunlight',
    6,
    1,
    'A dusty military camp sits beneath open arid scrubland sky.'
  );
  assert(
    !/small wooden shed|simple desk|wooden chair/i.test(outdoorFieldLock) &&
      !/canvas tent interior|metal storage trunk/i.test(outdoorCampLock),
    emuSuite,
    '49.4 selectLocationLockForView blocks interior shed and canvas tent locks on outdoor wheat-field and military-camp beats'
  );

  // 49.5 PLACEHOLDER_WORDING_RE flags vague object phrasing without false-positiving "to represent the vast quantity"
  assert(
    PLACEHOLDER_WORDING_RE.test('He tightens his grip on a heavy object.') &&
      PLACEHOLDER_WORDING_RE.test('A glowing ember representing hope.') &&
      PLACEHOLDER_WORDING_RE.test('The frame represents an abandoned object.') &&
      !PLACEHOLDER_WORDING_RE.test('Shell casings pile up to represent the vast quantity of rounds expended.'),
    emuSuite,
    '49.5 PLACEHOLDER_WORDING_RE flags vague physical objects and preserves abstract-symbol rules without false-positiving "represent the vast quantity"'
  );

  // 49.6 Auditor palette grounding, aftermath rounds, depicted-artifact pose exemption, and inline style echo cleanup
  const emuBible: StoryBible = {
    worldStyle: 'Low-poly retro graphics, sharp geometric edges, flat shading.',
    styleTag: 'Low-poly retro stylized 3d render.',
    colorPalette: 'Dry golden yellow, dusty khaki, weathered brown, bright sky blue.',
    lighting: 'Hard directional daylight',
    styleFamily: 'stylized_3d',
    era: '1932',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [emuCast, aussieCast],
    props: [],
    locations: [
      {
        id: 'wheat_belt',
        name: 'Western Australia Wheat Belt',
        locationType: 'exterior',
        exteriorLock: 'flat arid plain with dry red earth, sparse scrubland, dry golden wheat rows',
        fixedElements: ['dry red earth', 'broken wooden fence'],
        visualLock: 'flat arid plain, dry golden wheat rows, sparse scrubland',
      },
    ],
    whereabouts: [],
  };
  const emuAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 2,
        estimatedSeconds: 2,
        narratorLine: 'The birds marched across the red earth.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The birds marched across the red earth.',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'wheat_belt',
            castIds: [],
            estimatedSeconds: 2,
            imagePrompt:
              'Wide Shot, eye-level, At Western Australia Wheat Belt under hard directional daylight, foreground center, An aged ink sketch shows emus marching across dry red earth. Low-poly retro stylized 3d render. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 12,
        estimatedSeconds: 2,
        narratorLine: 'After weeks, thousands of rounds of ammunition had been expended.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'thousands of rounds of ammunition expended.',
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'wheat_belt',
            castIds: [],
            estimatedSeconds: 2,
            imagePrompt:
              'Close-Up, high-angle, At Western Australia Wheat Belt under hard directional daylight, foreground center, Spent brass casings lie scattered across dry red earth. Low-poly retro stylized 3d render. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    emuBible,
    'image'
  );
  const redEarthFlag = emuAuditIssues.find((x) => /hue "red"/i.test(x.message) && x.code === 'palette_out_of_bounds');
  const muzzleFlag = emuAuditIssues.find((x) => /muzzle flash|gunfire/i.test(x.message));
  const poseFlag = emuAuditIssues.find((x) => x.sceneIndex === 2 && /pose|action/i.test(x.message) && /body|hand/i.test(x.message));
  const cleanedInlineEcho = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'a broken fence post',
      imagePrompt:
        'Medium Shot, eye-level, At Western Australia Wheat Belt under hard directional daylight, foreground center, A rusted wooden fence post leans beside dry wheat. Low-poly retro graphics style. Sharp geometric edges, flat shading.',
      shotType: 'Medium Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'wheat_belt',
      castIds: [],
      estimatedSeconds: 2,
    },
    { beatIndex: 1, textSpan: 'a broken fence post', estimatedSeconds: 2 },
    emuBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 19 }
  );
  assert(
    !redEarthFlag &&
      !muzzleFlag &&
      !poseFlag &&
      !/rusted wooden fence post/i.test(cleanedInlineEcho.imagePrompt) &&
      /weathered wooden fence post/i.test(cleanedInlineEcho.imagePrompt) &&
      !/Low-poly retro graphics style\.|Sharp geometric edges, flat shading\./i.test(
        cleanedInlineEcho.imagePrompt.replace(/Low-poly retro stylized 3d render\.[^$]*$/i, '')
      ),
    emuSuite,
    '49.6 Auditor honors exteriorLock/fixedElements "red earth", skips muzzle-flash demand on expended rounds, exempts ink sketches from body pose checks, and cleans inline style echoes / rusted wood'
  );

  // ============================================================================
  // TEST SUITE 50: KESSLER SYNDROME (1978) SYSTEMIC FIXES
  // ============================================================================
  const kesslerSuite = '50. Kessler Syndrome Fixes';

  // 50.1 Sound sanitizer preserves noun "ring" (orbital ring / ring of debris)
  const keptOrbitalRing = sanitizeSoundWordsForImagePrompt(
    'A silent, dense orbital ring of metallic debris encircles Earth against the star field.'
  );
  const rewrittenBell = sanitizeSoundWordsForImagePrompt('The brass chime rings once inside the quiet room.');
  assert(
    /\borbital ring\b/i.test(keptOrbitalRing) &&
      !/frozen mid-swing/i.test(keptOrbitalRing) &&
      /frozen mid-swing/i.test(rewrittenBell),
    kesslerSuite,
    '50.1 sanitizeSoundWordsForImagePrompt keeps "orbital ring" intact while still rewriting audio chime rings'
  );

  // 50.2 Earth Orbit auto-classified as outer_space, reroutes unsuited Kessler desk work indoors, and forces starlight
  const kesslerBible: StoryBible = {
    worldStyle: 'Low-poly retro PS1-style 3D graphics, blocky geometry, dithering.',
    styleTag: 'low-poly 3D retro PS1 style.',
    colorPalette: 'Grey, brown, navy blue, metallic silver, white, gold.',
    lighting: 'Low contrast flat desk lighting',
    styleFamily: 'stylized_3d',
    era: '1978',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'kessler',
        name: 'Donald Kessler',
        role: 'Scientist',
        visualLock: '48-year-old male, pale skin, salt-and-pepper brown hair, black rectangular glasses, green vest, white shirt',
        shortLock: '48-year-old male, pale skin, salt-and-pepper hair, glasses, green vest, white shirt',
        firstSceneIndex: 1,
      },
    ],
    props: [
      { id: 'research_chart', name: 'Research Chart', shortLock: 'rectangular paper, black ink coordinate graph' },
      { id: 'debris_fragment', name: 'Debris Fragment', shortLock: 'jagged metal shard, gray scorched surface' },
    ],
    locations: [
      {
        id: 'nasa_office',
        name: 'NASA Research Office',
        locationType: 'interior',
        visualLock: 'wooden desk, green cabinets, wall maps, paper, telephone',
      },
      {
        id: 'earth_orbit',
        name: 'Earth Orbit',
        locationType: 'exterior',
        visualLock: 'curved planet horizon, star field, satellite machinery, thin atmosphere line',
      },
    ],
    whereabouts: [],
  };
  const deskBeatRerouted = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'The debris field grows exponentially.',
      imagePrompt:
        'Close-Up, eye-level, At Earth Orbit under warm desk lamp, foreground center, Donald Kessler holds a pencil marking a sharp rise on the research chart.',
      shotType: 'Close-Up',
      cameraAngle: 'eye-level',
      view: 'interior',
      locationId: 'earth_orbit',
      castIds: ['kessler'],
      visibleIds: ['kessler', 'research_chart'],
      estimatedSeconds: 2.1,
    },
    { beatIndex: 1, textSpan: 'The debris field grows exponentially.', estimatedSeconds: 2.1 },
    kesslerBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 12 }
  );
  const unmannedSpaceBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'unusable for generations.',
      imagePrompt:
        'Wide Shot, eye-level, At Earth Orbit under natural light, foreground center, A single jagged gray debris fragment drifts slowly through the dark orbital path. No satellites remain in this section of the orbit.',
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'earth_orbit',
      castIds: [],
      visibleIds: ['debris_fragment'],
      estimatedSeconds: 1.7,
    },
    { beatIndex: 1, textSpan: 'unusable for generations.', estimatedSeconds: 1.7 },
    kesslerBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 7 }
  );
  assert(
    inferLocationEnvironmentType(kesslerBible.locations[1]) === 'outer_space' &&
      deskBeatRerouted.locationId === 'nasa_office' &&
      /under dim starlight/i.test(unmannedSpaceBeat.imagePrompt) &&
      !/natural light/i.test(unmannedSpaceBeat.imagePrompt) &&
      !/No satellites remain/i.test(unmannedSpaceBeat.imagePrompt),
    kesslerSuite,
    '50.2 Earth Orbit auto-classifies as outer_space, reroutes desk/chart beats to NASA Research Office, forces dim starlight, and rewrites "No satellites remain"'
  );

  // 50.3 isSentenceBrokenOrCutoff catches all Kessler truncated, spliced, and bare-lock fragments
  assert(
    isSentenceBrokenOrCutoff('The irregular metallic surfaces catch the dim light, creating a solid.') &&
      isSentenceBrokenOrCutoff('The dense swarm of hardware occupies the of space.') &&
      isSentenceBrokenOrCutoff('Donald Kessler drifts suspended in the vast He stares down toward the planet.') &&
      isSentenceBrokenOrCutoff('facing the satellite model positioned in the Donald Kessler maneuvers a net.') &&
      isSentenceBrokenOrCutoff('gazing at The rocket is cold, grounded, and surrounded by structural stillness.') &&
      isSentenceBrokenOrCutoff('pale skin, salt-and-pepper hair, glasses, green vest, white shirt.'),
    kesslerSuite,
    '50.3 isSentenceBrokenOrCutoff catches bare-lock fragments, missing nouns, and broken splices'
  );

  // 50.4 Non-combat "military communication" does not inject Soldiers; "Kessler Syndrome" stays intact
  const kesslerBibleNoSoldiers = ensureImpliedAgentsInBible(
    {
      ...kesslerBible,
      cast: [...kesslerBible.cast],
    },
    [
      {
        index: 10,
        estimatedSeconds: 4,
        narratorLine: 'GPS, weather forecasting, and military communication depend on satellites.',
        beats: [],
      },
    ]
  );
  const theoryBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'It is known as the Kessler Syndrome.',
      imagePrompt:
        'Medium Shot, low-angle, At NASA Research Office under dim desk lamp, foreground left, Donald Kessler analyzes diagrams explaining the Kessler Syndrome. Blocky PS1-style geometry glints on the page. Low-poly retro PS1 aesthetic.',
      shotType: 'Medium Shot',
      cameraAngle: 'low-angle',
      view: 'interior',
      locationId: 'nasa_office',
      castIds: ['kessler'],
      visibleIds: ['kessler'],
      estimatedSeconds: 2.0,
    },
    { beatIndex: 1, textSpan: 'It is known as the Kessler Syndrome.', estimatedSeconds: 2.0 },
    kesslerBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  const grenadeSceneLevel = inferMaxSceneEffectLevel(
    {
      index: 17,
      estimatedSeconds: 4,
      narratorLine: 'Even a small screw carries the destructive force of a grenade.',
      beats: [],
    },
    kesslerBible
  );
  assert(
    !kesslerBibleNoSoldiers.cast.some((c) => /soldier/i.test(c.name)) &&
      /the Kessler Syndrome/i.test(theoryBeat.imagePrompt) &&
      !/Donald Kessler Syndrome/i.test(theoryBeat.imagePrompt) &&
      !/PS1-style geometry/i.test(theoryBeat.imagePrompt) &&
      !/Low-poly retro PS1 aesthetic\./i.test(theoryBeat.imagePrompt.replace(/low-poly 3D retro PS1 style\.[^$]*$/i, '')) &&
      grenadeSceneLevel === 4,
    kesslerSuite,
    '50.4 Blocks hallucinated Soldiers from "military communication", protects "Kessler Syndrome", cleans inline PS1 echoes, and lifts grenade effect ceiling'
  );

  // 50.5 Speed units skipped in quantity cues; wardrobe_drift checks Details block; observing/back-to-camera count as gaze
  const speedQty = extractQuantityCuesAndAgents('a screw traveling at 17 thousand miles per hour');
  const kesslerGraph = buildSceneStateGraph({
    totalDurationSeconds: 5,
    generationMode: 'image',
    styleProfile: { artStyle: 'Low-poly', colorPalette: 'Grey', lighting: 'Flat', eraAndSetting: '1978' },
    characterSheet: {},
    locationSheet: {},
    storyBible: kesslerBible,
    scenes: [
      {
        index: 10,
        estimatedSeconds: 5,
        narratorLine: 'We rely on satellites.',
        beats: [
          {
            beatIndex: 2,
            textSpan: 'weather forecasting',
            shotType: 'Wide Shot',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'nasa_office',
            castIds: ['kessler'],
            visibleIds: ['kessler'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Wide Shot, high-angle, Inside NASA Research Office under dim desk lamp, midground center, Donald Kessler wears his green vest and reaches across the wooden desk. Details: Donald Kessler: 48-year-old male, pale skin, salt-and-pepper hair, black rectangular glasses, green vest, white shirt. low-poly 3D retro PS1 style.',
          },
          {
            beatIndex: 3,
            textSpan: 'on the thin layer',
            shotType: 'Medium Shot',
            cameraAngle: 'over-the-shoulder',
            view: 'interior',
            locationId: 'nasa_office',
            castIds: ['kessler'],
            visibleIds: ['kessler'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Medium Shot, over-the-shoulder, Inside NASA Research Office under dim desk lamp, foreground left, Donald Kessler stands with his back to the camera, observing the orbital map pinned beside his wooden desk as warm lamp light grazes his shoulder, and gesturing toward the upper chart margin for clarity and perspective. Details: Donald Kessler: 48-year-old male, pale skin, salt-and-pepper hair, black rectangular glasses, green vest, white shirt. low-poly 3D retro PS1 style.',
          },
        ],
      },
    ],
  });
  const falseWardrobeDrift = kesslerGraph.anomalies.filter((a) => a.code === 'wardrobe_drift');
  const kesslerAudit = validateContinuityAndLedger(
    [
      {
        index: 4,
        estimatedSeconds: 2.5,
        narratorLine: 'Even a small screw hits at 17 thousand miles per hour.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'As we launch',
            shotType: 'Wide Shot',
            cameraAngle: 'over-the-shoulder',
            view: 'interior',
            locationId: 'nasa_office',
            castIds: ['kessler'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Wide Shot, over-the-shoulder, Inside NASA Research Office under dim desk lamp, midground left, Donald Kessler stands with his back to the camera, observing the launch telemetry display on his desk screen under soft amber desk lamp light as he sketches notes with a pencil on gridded paper. Details: Donald Kessler: 48-year-old male, pale skin, salt-and-pepper hair, black rectangular glasses, green vest, white shirt. low-poly 3D retro PS1 style. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    kesslerBible,
    'image'
  );
  const falseSpeedFlag = kesslerAudit.find((x) => x.code === 'missing_quantity_proxy');
  const falseGazeFlag = kesslerAudit.find((x) => /gaze\/facing direction/i.test(x.message));
  assert(
    speedQty.quantityCues.length === 0 &&
      falseWardrobeDrift.length === 0 &&
      !falseSpeedFlag &&
      !falseGazeFlag,
    kesslerSuite,
    '50.5 Excludes speed units from quantity cues, scans Details blocks for wardrobe_drift, and accepts back-to-camera/observing as gaze direction'
  );

  // ============================================================================
  // TEST SUITE 51: FICTIONAL CHARACTER NARRATIVE FIXES (DIGITAL WATCH & LIE WEIGHTS)
  // ============================================================================
  const fictionSuite = '51. Fictional Narrative Fixes';

  const lieWeightsBible: StoryBible = {
    worldStyle: 'Low poly, angular, retro PS1 aesthetic with flat textures.',
    styleTag: 'low poly retro 3d models.',
    colorPalette: 'Grey, olive green, red, brown, white.',
    lighting: 'Harsh overhead fluorescent',
    styleFamily: 'stylized_3d',
    era: 'modern',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'narrator',
        name: 'Narrator',
        role: 'Protagonist',
        visualLock: '16-year-old male, short brown hair, fair skin, green hoodie, blue jeans',
        shortLock: '16-year-old male, short brown hair, fair skin, green hoodie, blue jeans',
        firstSceneIndex: 1,
      },
      {
        id: 'marcus',
        name: 'Marcus',
        role: 'Antagonist',
        visualLock: '16-year-old male, spiky blonde hair, tan skin, grey hoodie, black pants',
        shortLock: '16-year-old male, spiky blonde hair, tan skin, grey hoodie, black pants',
        firstSceneIndex: 2,
      },
    ],
    props: [
      { id: 'iron_weight', name: 'Iron Weight', shortLock: 'heavy black spherical iron weight, rusted edges' },
      { id: 'trophy_cake', name: 'Trophy Cake', shortLock: 'small chocolate cake, white gold trophy topper' },
      { id: 'bricks', name: 'Bricks', shortLock: 'rectangular red clay brick, rough porous surface', firstSceneIndex: 10 },
    ],
    locations: [
      {
        id: 'town_square',
        name: 'Town Square',
        locationType: 'exterior',
        fixedElements: ['cobblestone path', 'wooden benches', 'stone fountain'],
        visualLock: 'cobblestone ground surface, brick building facades, simple wooden benches, central town fountain',
      },
      {
        id: 'school_hallway',
        name: 'School Hallway',
        locationType: 'interior',
        fixedElements: ['metal lockers', 'classroom doors', 'tiled flooring'],
        visualLock: 'long corridor, grey metal lockers, linoleum tile floor',
      },
      {
        id: 'principals_office',
        name: "Principal's Office",
        locationType: 'interior',
        fixedElements: ['wooden desk', 'filing cabinets', 'office window'],
        visualLock: 'wooden desk, leather chair, trophy cabinet',
      },
    ],
    whereabouts: [],
  };

  // 51.1 resolveBeatLocationId overrides stale Town Square on hallway/locker/office scenes while keeping exterior window views outside
  const hallwayRes = resolveBeatLocationId('town_square', lieWeightsBible, 'Marcus crawls down the corridor.', 'By Friday afternoon, he was practically crawling down the school hallway.');
  const lockerRes = resolveBeatLocationId('town_square', lieWeightsBible, 'Marcus leans beside a metal locker.', 'I cornered him by his locker.');
  const officeRes = resolveBeatLocationId('town_square', lieWeightsBible, 'Narrator enters the doorway.', 'I marched straight to the office.');
  const exteriorWindowRes = resolveBeatLocationId('town_square', lieWeightsBible, 'Marcus strides past the office window exterior.', 'Marcus walked calmly past the office window.');
  assert(
    hallwayRes === 'school_hallway' &&
      lockerRes === 'school_hallway' &&
      officeRes === 'principals_office' &&
      exteriorWindowRes === 'town_square',
    fictionSuite,
    '51.1 resolveBeatLocationId overrides stale exterior location on hallway/locker/office narration while keeping exterior window glances outside'
  );

  // 51.2 cleanCompleteLock strips orphan mid-lock prepositions like "with,"
  assert(
    cleanCompleteLock('Grey plastic rectangular with, rubber number buttons, monochrome display', 12) ===
      'Grey plastic rectangular, rubber number buttons, monochrome display',
    fictionSuite,
    '51.2 cleanCompleteLock removes orphan mid-lock "with," before commas'
  );

  // 51.3 isSentenceBrokenOrCutoff catches all new fictional-narrative splice/truncation bugs
  assert(
    isSentenceBrokenOrCutoff('teacher faces left towards The student in his blue hoodie sits stiffly.') &&
      isSentenceBrokenOrCutoff('background The wall-mounted analog clock second hand halts abruptly.') &&
      isSentenceBrokenOrCutoff('while he maintains a wide-legged.') &&
      isSentenceBrokenOrCutoff('the focusing on the rough red clay texture of the bricks.') &&
      isSentenceBrokenOrCutoff('marks the twenty-first calendar square with a black ballpoint pen, visually.') &&
      isSentenceBrokenOrCutoff('townspeople pass by behind him distance.'),
    fictionSuite,
    '51.3 isSentenceBrokenOrCutoff catches spliced capitals, cut-off compound adjectives, dangling ", visually.", and dropped prepositions'
  );

  // 51.4 Repairs glued words/broken fallback, omits vanished/eaten prop locks, and exempts diegetic watch text from verbatim copy flag
  const watchBible: StoryBible = {
    worldStyle: 'Low poly, retro, PlayStation 1 aesthetic.',
    styleTag: 'Low poly retro 3d model aesthetic.',
    colorPalette: 'Cool sterile greys, electric neon green, blue.',
    lighting: 'Cool fluorescent light',
    styleFamily: 'stylized_3d',
    era: 'modern',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'student',
        name: 'Student',
        role: 'Protagonist',
        visualLock: '19-year-old male, fair skin, messy dark-brown hair, heavy-rimmed glasses, blue hoodie',
        shortLock: '19-year-old male, fair skin, messy dark-brown hair, heavy-rimmed glasses, blue hoodie',
        firstSceneIndex: 1,
      },
    ],
    props: [
      { id: 'digital_watch', name: 'Digital Watch', shortLock: 'contoured black plastic case, silver side button, monochrome digital display' },
    ],
    locations: [
      {
        id: 'classroom',
        name: 'Chemistry Classroom',
        locationType: 'interior',
        fixedElements: ['student desks', 'chalkboard', 'wall clock'],
        visualLock: 'rows of student desks, front chalkboard, wall-mounted analog clock',
      },
    ],
    whereabouts: [],
  };
  const screenBeat = validateAndSanitizeBeat(
    {
      beatIndex: 5,
      textSpan: 'Time debt owed: 20 minutes.',
      imagePrompt:
        'Close-Up, overhead, Inside Chemistry Classroom under intense neon green light, foreground right, The digital watch face fills the deskdisplay numbers glow green. The watch screen clearly shows the legible green text: TIME DEBT OWED: 20 MINUTES. rendered with low-poly and capturing time.',
      shotType: 'Close-Up',
      cameraAngle: 'overhead',
      view: 'detail',
      locationId: 'classroom',
      castIds: [],
      visibleIds: ['digital_watch'],
      estimatedSeconds: 2.1,
    },
    { beatIndex: 5, textSpan: 'Time debt owed: 20 minutes.', estimatedSeconds: 2.1 },
    watchBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 9 }
  );
  const eatenCakeBeat = validateAndSanitizeBeat(
    {
      beatIndex: 5,
      textSpan: 'for the cake',
      imagePrompt:
        'Wide Shot, low-angle, At Town Square under natural daylight, midground right, On a weather-beaten wooden bench, a small porcelain plate sits empty except for chocolate smudges.',
      shotType: 'Wide Shot',
      cameraAngle: 'low-angle',
      view: 'exterior',
      locationId: 'town_square',
      castIds: [],
      visibleIds: ['trophy_cake'],
      estimatedSeconds: 1.5,
    },
    { beatIndex: 5, textSpan: 'for the cake', estimatedSeconds: 1.5 },
    lieWeightsBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 10 }
  );
  const vanishedWeightBeat = validateAndSanitizeBeat(
    {
      beatIndex: 7,
      textSpan: 'until you confess the truth.',
      imagePrompt:
        'Medium Shot, high-angle, At Town Square under soft white daylight, foreground left, Narrator stands upright with shoulders square, the iron weight completely gone from him.',
      shotType: 'Medium Shot',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'town_square',
      castIds: ['narrator'],
      visibleIds: ['narrator', 'iron_weight'],
      estimatedSeconds: 2.1,
    },
    { beatIndex: 7, textSpan: 'until you confess the truth.', estimatedSeconds: 2.1 },
    lieWeightsBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 1 }
  );
  assert(
    !/deskdisplay/i.test(screenBeat.imagePrompt) &&
      !/rendered with low-poly and/i.test(screenBeat.imagePrompt) &&
      !/copied verbatim/i.test(screenBeat.flaggedIssue || '') &&
      !/Trophy Cake:/i.test(eatenCakeBeat.imagePrompt) &&
      !/Iron Weight:/i.test(vanishedWeightBeat.imagePrompt),
    fictionSuite,
    '51.4 Repairs glued deskdisplay / inline low-poly text, exempts watch screen text from verbatim flag, and suppresses eaten/vanished prop Details locks'
  );

  // 51.5 ECU horizon gaze, Student-desk clock-only beat wardrobe_drift, bench<->benches, and cobblestone bricks vs prop Bricks
  const horizonOk = detectFramingContradiction(
    'Close-Up',
    "The narrator's pupils dilate as he prepares to speak, casting a strained look toward the horizon."
  );
  const watchGraph = buildSceneStateGraph({
    totalDurationSeconds: 3,
    generationMode: 'image',
    styleProfile: { artStyle: 'Low poly', colorPalette: 'Grey', lighting: 'Cool', eraAndSetting: 'Modern' },
    characterSheet: {},
    locationSheet: {},
    storyBible: watchBible,
    scenes: [
      {
        index: 6,
        estimatedSeconds: 3,
        narratorLine: 'Everything froze—the clock stopped.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Everything in the room',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'classroom',
            castIds: ['student'],
            estimatedSeconds: 1.7,
            imagePrompt:
              'Wide Shot, eye-level, Inside Chemistry Classroom under hard light, midground center, Student sits still wearing his blue hoodie. Details: Student: 19-year-old male, blue hoodie. Chemistry Classroom: Student desks, wall clock.',
          },
          {
            beatIndex: 2,
            textSpan: 'the clock',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'classroom',
            castIds: [],
            estimatedSeconds: 1.3,
            imagePrompt:
              'Medium Shot, high-angle, Inside Chemistry Classroom under hard light, midground left, The wall-mounted analog clock second hand halts abruptly. Details: Chemistry Classroom: Student desks, chalkboard, wall clock.',
          },
        ],
      },
    ],
  });
  const lieAudit = validateContinuityAndLedger(
    [
      {
        index: 3,
        estimatedSeconds: 2,
        narratorLine: 'Whenever someone asked why his backpack looked so heavy.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Whenever someone asked',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'town_square',
            castIds: ['marcus'],
            estimatedSeconds: 2,
            imagePrompt:
              'Wide Shot, eye-level, At Town Square under natural daylight, midground center, Marcus stands on the cobblestone bricks looking toward a bystander as warm sunlight hits the wooden bench beside him. Details: Marcus: 16-year-old male, spiky blonde hair, tan skin, grey hoodie, black pants. Town Square: cobblestone path, wooden benches. low poly retro 3d models. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    lieWeightsBible,
    'image'
  );
  assert(
    horizonOk === null &&
      watchGraph.anomalies.filter((a) => a.code === 'wardrobe_drift').length === 0 &&
      !lieAudit.some((x) => x.code === 'unlisted_fixed_element') &&
      !lieAudit.some((x) => x.code === 'premature_object_status' && /Bricks/i.test(x.message)),
    fictionSuite,
    '51.5 Allows Close-Up horizon gaze, skips Student-desk false wardrobe_drift, matches bench<->benches, and masks cobblestone bricks'
  );

  // ============================================================================
  // SUITE 52: Production Storyboard Audits (Squirrel & Sun/Physics Regressions)
  // ============================================================================
  const prodAuditSuite = '52. Production Storyboard Regressions';

  // 52.1 Word-boundary listener fix, animal/transitive shout fix, realization grammar fix
  const listenersFixed = sanitizeSoundWordsForImagePrompt('Nearby listeners turn toward the park bench.');
  const squirrelShoutFixed = sanitizeSoundWordsForImagePrompt('Two squirrels shout from the oak branch.');
  const demandShoutFixed = sanitizeSoundWordsForImagePrompt('The park ranger shouts a demand across the grass.');
  const mentalNounFixed = sanitizeMentalStatesToVisibleCues('The sudden realization that gravity failed hit him.');
  const mentalVerbFixed = sanitizeMentalStatesToVisibleCues('She realizes the rule about shadows.');
  assert(
    !/attentivelyers/i.test(listenersFixed) &&
      /listeners/i.test(listenersFixed) &&
      !/raised arms/i.test(squirrelShoutFixed) &&
      !/shouts\b/i.test(demandShoutFixed) &&
      !/lowered brow and fixed gaze that/i.test(mentalNounFixed) &&
      !/eyes fixed ahead with brow lowered the rule/i.test(mentalVerbFixed),
    prodAuditSuite,
    '52.1 Preserves listeners, omits arms on animal shouts, keeps transitive shout/realize grammar clean'
  );

  // 52.2 Single-word lock fragments (allow valid noun parts; reject dangling descriptors/meta labels)
  assert(
    !hasMalformedLockFragment('black felt, tall cylinder, white band, brim') &&
      !hasMalformedLockFragment('green grass, wooden fence, stone walkway, backyard') &&
      hasMalformedLockFragment('gaze') &&
      hasMalformedLockFragment('expression') &&
      hasMalformedLockFragment('pale sharp') &&
      hasMalformedLockFragment('wooden fence in'),
    prodAuditSuite,
    '52.2 Accepts valid single-word noun lock parts while flagging dangling meta/adjective/preposition fragments'
  );

  // 52.3 Strip LLM meta-commentary from location locks
  const strippedLoc = stripLightingFromLocationLock(
    'Green grass, wooden fence, stone walkway, as this is an exterior backyard.'
  );
  assert(
    !/as this is an exterior/i.test(strippedLoc) && /green grass/i.test(strippedLoc),
    prodAuditSuite,
    '52.3 Strips "as this is an exterior" meta-commentary from location locks'
  );

  // 52.4 Figurative "army of squirrels and crows" does not inject Soldiers cast member
  const squirrelBaseBible = ensureImpliedAgentsInBible(
    {
      storyGist: 'A comedic park story about squirrels and birds.',
      styleTag: 'Vibrant animated illustration.',
      worldStyle: 'Vibrant animated illustration',
      colorPalette: 'natural greens and warm sunlight',
      lighting: 'soft daylight',
      styleFamily: 'illustration_2d',
      assumptions: [],
      events: [],
      withheld: [],
      forbidden: [],
      cast: [
        { id: 'narrator', name: 'Narrator', role: 'protagonist', visualLock: 'Adult man in green jacket' },
        { id: 'squirrel', name: 'Squirrel', role: 'animal', visualLock: 'Grey fluffy squirrel' },
      ],
      props: [],
      locations: [
        { id: 'park', name: 'City Park', visualLock: 'Green grass, park benches, oak trees' },
      ],
      motifs: ['acorns'],
    },
    [
      {
        index: 1,
        estimatedSeconds: 3,
        narratorLine: 'By noon an army of squirrels and crows marched past the bench.',
        beats: [{ beatIndex: 1, textSpan: 'By noon an army of squirrels and crows marched past the bench.', estimatedSeconds: 3 }],
      },
    ]
  );
  assert(
    !squirrelBaseBible.cast.some((c) => /soldier/i.test(c.name) || /soldier/i.test(c.id)),
    prodAuditSuite,
    '52.4 Masks figurative "army of squirrels and crows" so phantom Soldiers are not injected'
  );

  // 52.5 Non-combat truce gating, figurative army quantity proxy, and container prop intro exemption
  const squirrelAuditBible: StoryBible = {
    ...squirrelBaseBible,
    props: [
      {
        id: 'briefcase',
        name: 'Briefcase',
        shortLock: 'Worn brown leather briefcase, brass clasps',
        firstSceneIndex: 12,
      },
      {
        id: 'bagel',
        name: 'Bagel',
        shortLock: 'Toasted sesame bagel, cream cheese spread inside',
        firstSceneIndex: 1,
      },
      {
        id: 'geese',
        name: 'The Geese',
        shortLock: 'Three white geese, orange beaks',
        firstSceneIndex: 1,
      },
    ],
  };
  const nonCombatAudit = validateContinuityAndLedger(
    [
      {
        index: 5,
        estimatedSeconds: 2.5,
        narratorLine: 'The squirrel offered me a truce beside an army of squirrels and crows.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The squirrel offered me a truce',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'park',
            castIds: ['narrator', 'squirrel'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Medium Shot, eye-level, At City Park under daylight, midground center, Narrator crouches beside Squirrel holding out an acorn. Details: Narrator: Adult man in green jacket. Squirrel: Grey fluffy squirrel. City Park: Green grass, park benches, oak trees.',
          },
        ],
      },
      {
        index: 12,
        estimatedSeconds: 2.5,
        narratorLine: 'He snapped open the briefcase on the bench.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'He snapped open the briefcase',
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'park',
            castIds: ['narrator'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Close-Up, high-angle, At City Park under daylight, foreground center, Narrator pops open Briefcase on the wooden bench. Details: Briefcase: Worn brown leather briefcase, brass clasps. City Park: Green grass, park benches, oak trees.',
          },
        ],
      },
    ],
    squirrelAuditBible,
    'image'
  );
  assert(
    !nonCombatAudit.some((i) => /lowered or propped weapons/i.test(i.message)) &&
      !nonCombatAudit.some((i) => i.code === 'missing_quantity_proxy') &&
      !nonCombatAudit.some((i) => i.sceneIndex === 12 && /briefcase/i.test(i.message)),
    prodAuditSuite,
    '52.5 Gates WWI truce weapons check to combat stories, masks figurative army proxy, and exempts container props on intro scene'
  );

  // 52.6 Negated entity omission ("devoid of geese"), contradictory filling stripping ("naked bagel"), and verbless noun fallback
  const devoidGeeseBeat = validateAndSanitizeBeat(
    {
      beatIndex: 1,
      textSpan: 'The pond was devoid of geese.',
      imagePrompt:
        'Wide Shot, eye-level, At City Park under daylight, midground center, Narrator stands beside a quiet pond completely devoid of geese.',
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'park',
      castIds: ['narrator'],
      visibleIds: ['narrator', 'geese'],
      estimatedSeconds: 2,
    },
    { beatIndex: 1, textSpan: 'The pond was devoid of geese.', estimatedSeconds: 2 },
    squirrelAuditBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 2 }
  );
  const nakedBagelBeat = validateAndSanitizeBeat(
    {
      beatIndex: 2,
      textSpan: 'holding a completely naked bagel.',
      imagePrompt:
        'Close-Up, high-angle, At City Park under daylight, foreground center, Narrator holds up a completely naked bagel.',
      shotType: 'Close-Up',
      cameraAngle: 'high-angle',
      view: 'exterior',
      locationId: 'park',
      castIds: ['narrator'],
      visibleIds: ['narrator', 'bagel'],
      estimatedSeconds: 2,
    },
    { beatIndex: 2, textSpan: 'holding a completely naked bagel.', estimatedSeconds: 2 },
    squirrelAuditBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 3 }
  );
  const verblessNounBeat = validateAndSanitizeBeat(
    {
      beatIndex: 3,
      textSpan: 'Back in the quiet yard.',
      imagePrompt:
        'Wide Shot, eye-level, At City Park under daylight, midground left, wooden fence, stone walkway, green grass, backyard.',
      shotType: 'Wide Shot',
      cameraAngle: 'eye-level',
      view: 'exterior',
      locationId: 'park',
      castIds: ['narrator'],
      visibleIds: ['narrator'],
      estimatedSeconds: 2,
    },
    { beatIndex: 3, textSpan: 'Back in the quiet yard.', estimatedSeconds: 2 },
    squirrelAuditBible,
    { format: 'short', generationMode: 'image', isI2V: false, sceneIndex: 4 }
  );
  assert(
    !/The Geese:/i.test(devoidGeeseBeat.imagePrompt) &&
      /Bagel:/i.test(nakedBagelBeat.imagePrompt) &&
      !/cream cheese spread inside/i.test(nakedBagelBeat.imagePrompt) &&
      !/midground left, wooden fence, stone walkway, green grass, backyard\./i.test(verblessNounBeat.imagePrompt),
    prodAuditSuite,
    '52.6 Suppresses "devoid of geese" lock, keeps Bagel lock while stripping "cream cheese spread inside", and recovers verbless noun-only beats'
  );

  // 52.7 Surreal physics ceiling lift, carried-forward whereabouts, and adaptive 4-scene/6-beat micro batching
  const surrealBible: StoryBible = {
    ...squirrelBaseBible,
    sceneEffectLevels: [{ sceneIndex: 1, maxLevel: 1 }],
    whereabouts: [
      {
        sceneIndex: 9,
        castId: 'narrator',
        castName: 'Narrator',
        place: 'City Park',
        insideOutside: 'outside',
        suited: 'suited',
      },
    ],
  };
  const liftedCeiling = inferMaxSceneEffectLevel(
    {
      index: 1,
      estimatedSeconds: 3,
      narratorLine: 'A glowing portal opened and gravity only worked on the vertical wall as a dodecahedron hovered.',
      beats: [
        {
          beatIndex: 1,
          textSpan: 'A glowing portal opened',
          shotType: 'Wide Shot',
          cameraAngle: 'low-angle',
          view: 'exterior',
          locationId: 'park',
          castIds: ['narrator'],
          estimatedSeconds: 3,
          imagePrompt: 'Wide Shot, low-angle, At City Park, midground center, Narrator stares at a glowing portal.',
        },
      ],
    },
    surrealBible
  );
  const { prompt: carriedPrompt } = buildSceneBatchPrompt({
    batchScenes: [
      {
        index: 12,
        estimatedSeconds: 2,
        narratorLine: 'Narrator hid behind the oak tree.',
        beats: [{ beatIndex: 1, textSpan: 'Narrator hid behind the oak tree.', estimatedSeconds: 2 }],
      },
    ],
    bible: surrealBible,
    previousBeatSummaries: [],
    req: {
      story: 'A narrator puts on a suit in the park and hides.',
      characterStyle: 'Vibrant animated illustration',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
    },
  });
  const packedFour = packMicroSceneBatches(
    [1, 2, 3, 4, 5].map((idx) => ({
      index: idx,
      estimatedSeconds: 1.5,
      narratorLine: `Short line ${idx}.`,
      beats: [{ beatIndex: 1, textSpan: `Short line ${idx}.`, estimatedSeconds: 1.5 }],
    })),
    4,
    6
  );
  assert(
    liftedCeiling >= 3 &&
      /Active Whereabouts & Outfit State:.*Narrator -> City Park \(outside, suited\)/i.test(carriedPrompt) &&
      packedFour.length === 2 &&
      packedFour[0].length === 4 &&
      packedFour[1].length === 1,
    prodAuditSuite,
    '52.7 Lifts surreal physics effect ceiling, carries forward scene-9 suited whereabouts into scene 12, and packs 4 short scenes per batch within 6-beat cap'
  );

  // ============================================================================
  // SUITE 53: Tuesday Reverse-Time & Office Chair Storyboard Regressions
  // ============================================================================
  const tuesdaySuite = '53. Tuesday & Office Chair Regressions';

  // 53.1 Grounded domestic What-If disables Zack D. multi-location cutaways and Subway Platform hallucinations
  const tuesdayScenes = [
    { index: 1, estimatedSeconds: 4, narratorLine: 'Imagine if every Tuesday, inanimate objects decided to exist in reverse while you stayed in the present.', beats: [{ beatIndex: 1, textSpan: 'Imagine if every Tuesday', estimatedSeconds: 4 }] },
    { index: 2, estimatedSeconds: 4, narratorLine: 'You wake up on Tuesday morning, and your alarm clock does not ring.', beats: [{ beatIndex: 1, textSpan: 'You wake up', estimatedSeconds: 4 }] },
    { index: 3, estimatedSeconds: 4, narratorLine: 'You walk into the kitchen, and your coffee un-brews from your mug.', beats: [{ beatIndex: 1, textSpan: 'You walk into the kitchen', estimatedSeconds: 4 }] },
    { index: 4, estimatedSeconds: 4, narratorLine: 'You try to eat a sandwich at lunch, then sit in a chair and stare at a wall.', beats: [{ beatIndex: 1, textSpan: 'You try to eat a sandwich', estimatedSeconds: 4 }] },
  ];
  const tuesdayAdapt = analyzeStoryAdaptation(tuesdayScenes);
  assert(
    tuesdayAdapt.archetype === 'what_if_speculative' &&
      !tuesdayAdapt.isMultiLocationDynamic &&
      !tuesdayAdapt.allowsBeatLocationCutaways &&
      !tuesdayAdapt.usesZackDPatterns &&
      !tuesdayAdapt.scenePlans.some((p) => /subway/i.test(p.suggestedSettingTheme)),
    tuesdaySuite,
    '53.1 Keeps grounded domestic What-If stories out of multi-location cutaway mode and avoids Subway Platform themes'
  );

  // 53.2 Protected declared prop accents keep "glowing red numbers" instead of turning into "glowing dark numbers"
  const protectedRedResult = neutralizeForbiddenSceneHues(
    'Digital square black plastic alarm clock with glowing red numbers on front',
    { sceneIndex: 2, palette: 'soft blue and beige', lightHue: 'cool dawn', forbiddenHues: ['red'] },
    ['red and black']
  );
  const unprotectedRedResult = neutralizeForbiddenSceneHues(
    'glowing red banner',
    { sceneIndex: 2, palette: 'soft blue and beige', lightHue: 'cool dawn', forbiddenHues: ['red'] }
  );
  assert(
    /glowing red numbers/i.test(protectedRedResult) && !/glowing red/i.test(unprotectedRedResult),
    tuesdaySuite,
    '53.2 Preserves declared element accent hues (Alarm Clock red) while still neutralizing undeclared forbidden hues'
  );

  // 53.3 Sound & mental sanitizer fixes: realization double-eyes/dawning, signaling->marking, sound of own voice, ring tone
  const doubleEyesFixed = sanitizeMentalStatesToVisibleCues('His eyes snapping open in realization.');
  const dawningFixed = sanitizeMentalStatesToVisibleCues('Protagonist stares ahead with realization dawning on his expression.');
  const signalingFixed = sanitizeMentalStatesToVisibleCues('Dark numbers vanish, signaling the start of the reversal.');
  const voiceSoundFixed = sanitizeSoundWordsForImagePrompt('He hears the faint sound of his own voice returning.');
  const ringToneFixed = sanitizeSoundWordsForImagePrompt('A speakerphone sits on the cushion, emitting a rhythmic digital ring tone.');
  assert(
    !/eyes\s+[^.]*\bwidened\s+eyes\b/i.test(doubleEyesFixed) &&
      !/widened\s+eyes\s+and\s+lowered\s+brow\s+dawning/i.test(dawningFixed) &&
      !/gesturing/i.test(signalingFixed) &&
      /marking/i.test(signalingFixed) &&
      !/visible movement\s+of\s+his\s+own\s+voice/i.test(voiceSoundFixed) &&
      !/ring\s+tone/i.test(ringToneFixed),
    tuesdaySuite,
    '53.3 Prevents double-eyes/dawning realization glitches, replaces signaling with marking, and translates voice/ring tone cleanly'
  );

  // 53.4 SceneStateGraph fixes: Inside Home Office Study with stale view='exterior' is interior; navy<->blue is not wardrobe_drift
  const chairBible: StoryBible = {
    storyGist: 'An office chair rebels in a home office study.',
    styleTag: 'Low poly retro 3D model.',
    worldStyle: 'Low poly retro PS1 aesthetic',
    colorPalette: 'navy blue, grey, tan, white, metallic silver',
    lighting: 'sharp directional desk lamp',
    styleFamily: 'stylized_3d',
    assumptions: [],
    events: [],
    withheld: [],
    forbidden: [],
    cast: [
      { id: 'narrator', name: 'The Narrator', role: 'protagonist', visualLock: '30-year-old male, navy blue sweater, rectangular glasses' },
    ],
    props: [
      { id: 'chair', name: 'Office Chair', shortLock: 'Low-poly black mesh office chair, silver casters' },
    ],
    locations: [
      { id: 'study', name: 'Home Office Study', visualLock: 'Small room with wooden desk, carpeted floor, window' },
    ],
    paletteAccents: [
      { element: 'Alarm Clock', colors: 'red and black' },
    ],
    colorScript: [
      { sceneIndex: 2, palette: 'grey and beige', lightHue: 'cool dawn', forbiddenHues: ['red'] },
    ],
  };
  const chairGraph = buildSceneStateGraph({
    totalDurationSeconds: 5,
    generationMode: 'image',
    styleProfile: { artStyle: 'Low poly', colorPalette: 'navy blue, grey', lighting: 'desk lamp', eraAndSetting: 'Modern' },
    characterSheet: {},
    locationSheet: {},
    storyBible: chairBible,
    scenes: [
      {
        index: 8,
        estimatedSeconds: 5,
        narratorLine: 'It was a fight about jurisdiction.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'I walked across the carpet',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'study',
            castIds: ['narrator'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Medium Shot, eye-level, Inside Home Office Study under desk lamp, midground center, The Narrator stands near the desk wearing his navy blue sweater beside Office Chair.',
          },
          {
            beatIndex: 2,
            textSpan: 'fight about jurisdiction',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'study',
            castIds: ['narrator'],
            estimatedSeconds: 2.5,
            imagePrompt:
              'Wide Shot, eye-level, Inside Home Office Study under desk lamp, midground right, facing center-left toward the desk, The Narrator wears his navy sweater beside Office Chair.',
          },
        ],
      },
    ],
  });
  assert(
    !chairGraph.nodes.some((n) => n.anomalies.some((a) => a.code === 'zone_conflict')) &&
      !chairGraph.nodes.some((n) => n.anomalies.some((a) => a.code === 'wardrobe_drift')),
    tuesdaySuite,
    '53.4 Resolves Inside Home Office Study as interior despite stale view=exterior and treats navy/blue sweaters as the same family'
  );

  // 53.5 Auditor fixes: center-left not flagged as duplicate side, "cold cuts" not cold sensory, "green lettuce" not palette violation
  const falseFlagAudit = validateContinuityAndLedger(
    [
      {
        index: 11,
        estimatedSeconds: 4,
        narratorLine: 'You eat a sandwich with fresh bread and cold cuts.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'and cold cuts.',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'study',
            castIds: ['narrator'],
            estimatedSeconds: 4,
            imagePrompt:
              'Medium Shot, eye-level, Inside Home Office Study under neutral light, foreground right, facing center-left, The Narrator holds a sandwich with green lettuce and cold cuts resting on a wooden desk. Details: The Narrator: 30-year-old male, navy blue sweater, rectangular glasses. Home Office Study: Small room with wooden desk, carpeted floor, window.',
          },
        ],
      },
    ],
    chairBible,
    'image'
  );
  assert(
    !falseFlagAudit.some((i) => i.code === 'broken_field_order') &&
      !falseFlagAudit.some((i) => i.code === 'missing_sensory_carrier') &&
      !falseFlagAudit.some((i) => i.code === 'palette_out_of_bounds' && /green/i.test(i.message)),
    tuesdaySuite,
    '53.5 Allows center-left gaze, exempts "cold cuts" from cold-weather sensory check, and exempts "green lettuce" from palette violations'
  );

  // ============================================================================
  // SUITE 54: Lawnmower & Shadow Regressions
  // ============================================================================
  const lsSuite = '54. Lawnmower & Shadow Regressions';

  // 54.1 Negative phrasing check ignores Details locks & rewrites "no facial features" / "no signs of life or movement" positively
  const shadowRewritten = rewriteNegativeEvidenceToPositive(
    'A solid black silhouette with no facial features sits on the lawn with no signs of life or movement from the engine.'
  );
  const shadowDetailsOnly =
    'Wide Establishing, eye-level, At Suburban Sidewalk under low sun sharp contrast light, foreground center, facing downward. A 30-year-old male stands while his flat black shadow pulls away from his shoes. Details: Shadow Silhouette: Solid black silhouette, flat black texture, no facial features.';
  assert(
    !/\bno\s+facial\s+features\b/i.test(shadowRewritten) &&
      /\bblank\s+featureless\s+face\b/i.test(shadowRewritten) &&
      !/\bno\s+signs?\s+of\s+life\b/i.test(shadowRewritten) &&
      !hasNegativeVisualPhrasing(shadowDetailsOnly.replace(/\bDetails:\s*[\s\S]*$/i, '').trim()) &&
      hasNegativeVisualPhrasing('The shadow remains flat, casting no natural shadow of its own.'),
    lsSuite,
    '54.1 Rewrites negative feature/stillness phrases positively and checks negative phrasing on action body without flagging Details locks'
  );

  // 54.2 "the owner" does not trigger Former Owner when Protagonist is the active actor
  const formerOwnerMember = { id: 'former_owner', name: 'Former Owner', role: 'Seller' };
  const protagonistOwnerMember = { id: 'protagonist', name: 'Protagonist', role: 'Owner' };
  assert(
    !isCastMemberMentionedInText(
      formerOwnerMember,
      'The lawnmower deck tilts as the owner tries to align it with the driveway edge.',
      [protagonistOwnerMember, formerOwnerMember]
    ) &&
      isCastMemberMentionedInText(
        formerOwnerMember,
        'The former owner gestures toward the neon purple lawnmower.',
        [protagonistOwnerMember, formerOwnerMember]
      ),
    lsSuite,
    '54.2 Prevents generic "the owner" from injecting Former Owner while preserving explicit "former owner" matches'
  );

  // 54.3 Truncated "recognizable, faceted." is caught by isSentenceBrokenOrCutoff
  assert(
    isSentenceBrokenOrCutoff(
      'The manicured green hedge has been expertly trimmed into a recognizable, faceted.'
    ),
    lsSuite,
    '54.3 Catches truncated adjective tail ending in "recognizable, faceted."'
  );

  // 54.4 white shirt <-> white button-up shirt does not trigger false wardrobe_drift in SceneStateGraph
  const shadowBible: StoryBible = {
    storyGist: 'A shadow detaches and lives its own life.',
    styleTag: 'Low poly retro 3D model.',
    worldStyle: 'Low poly retro 3D',
    colorPalette: 'Suburban gray, ocean blue, sandy yellow',
    lighting: 'Low sun sharp contrast',
    styleFamily: 'stylized_3d',
    assumptions: [],
    events: [],
    withheld: [],
    forbidden: [],
    cast: [
      {
        id: 'office_worker',
        name: 'Office Worker',
        role: 'Protagonist',
        visualLock: '30-year-old male, fair skin, short brown hair, black glasses, white button-up shirt',
        shortLock: '30-year-old male, white button-up shirt',
      },
    ],
    locations: [
      {
        id: 'home_office',
        name: 'Home Office',
        locationType: 'interior',
        visualLock: 'Small room with wooden desk and task chair',
        fixedElements: ['wooden desk', 'task chair'],
      },
      {
        id: 'sidewalk',
        name: 'Suburban Sidewalk',
        locationType: 'exterior',
        visualLock: 'Concrete slabs arranged in a grid',
        fixedElements: ['concrete pavement'],
      },
      {
        id: 'shoreline',
        name: 'Coastal Shoreline',
        locationType: 'exterior',
        visualLock: 'Sandy polygon beach and ocean tide line',
        fixedElements: ['ocean tide line'],
      },
    ],
    props: [
      {
        id: 'premium_sod',
        name: 'Premium Sod',
        shortLock: 'Square green grass tiles, thick soil base',
      },
    ],
  };
  const shadowGraph = buildSceneStateGraph({
    totalDurationSeconds: 4,
    generationMode: 'image',
    styleProfile: {
      artStyle: 'Low poly retro 3D',
      colorPalette: 'Suburban gray, ocean blue, sandy yellow',
      lighting: 'Low sun sharp contrast',
      eraAndSetting: 'Contemporary',
    },
    scenes: [
      {
        index: 3,
        estimatedSeconds: 4,
        narratorLine: 'You are dragged along behind it.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'you are dragged',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'sidewalk',
            castIds: ['office_worker'],
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, high-angle, At Suburban Sidewalk under bright sunlight, foreground left, facing down. The Office Worker slides in his white shirt. Details: Office Worker: 30-year-old male, white button-up shirt.',
          },
          {
            beatIndex: 2,
            textSpan: 'along behind it.',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'sidewalk',
            castIds: ['office_worker'],
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, high-angle, At Suburban Sidewalk under bright sunlight, foreground center, facing down. His glasses sit askew as he is pulled across the concrete. Details: Office Worker: 30-year-old male, fair skin, short brown hair, black glasses, white button-up shirt.',
          },
        ],
      },
    ],
    storyBible: shadowBible,
    characterSheet: {},
    locationSheet: {},
  });
  assert(
    !shadowGraph.nodes.some((n) => n.anomalies.some((a) => a.code === 'wardrobe_drift')),
    lsSuite,
    '54.4 Recognizes "white button-up shirt" in Details as matching "white shirt" without false wardrobe_drift'
  );

  // 54.5 pushes/sweeps satisfy pose & gaze checks and shelf-discovery debut exempts reaching for sod after scanning shelves
  const lawnmowerAudit = validateContinuityAndLedger(
    [
      {
        index: 2,
        estimatedSeconds: 4,
        narratorLine: 'I pushed it onto the lawn and swept the driveway.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'I pushed it',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            view: 'exterior',
            locationId: 'sidewalk',
            castIds: ['office_worker'],
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, high-angle, At Suburban Sidewalk under natural sunlight, foreground right, facing forward, With narrowed eyes and lowered brow, the Office Worker pushes the lawnmower forward across the front lawn, his white shirt stretches slightly with the effort under bright sunlight. Details: Office Worker: 30-year-old male, white button-up shirt.',
          },
          {
            beatIndex: 2,
            textSpan: 'and swept the driveway.',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            view: 'exterior',
            locationId: 'sidewalk',
            castIds: ['office_worker'],
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, low-angle, At Suburban Sidewalk under soft natural sunlight, foreground left, sweeping, the Office Worker sweeps the concrete driveway near the front lawn with a broom while sunbeams illuminate rising dust particles across the pavement. Details: Office Worker: 30-year-old male, white button-up shirt.',
          },
        ],
      },
      {
        index: 15,
        estimatedSeconds: 4,
        narratorLine: 'I went to the store and bought premium sod.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'I had to go',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'home_office',
            castIds: ['office_worker'],
            estimatedSeconds: 2,
            imagePrompt:
              'Wide Shot, eye-level, Inside Home Office under cool fluorescent light, midground left, facing forward, the Office Worker strides down the narrow aisle scanning the tall metal shelves for supplies under even indoor light. Details: Office Worker: 30-year-old male, white button-up shirt.',
          },
          {
            beatIndex: 2,
            textSpan: 'to the store',
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            view: 'interior',
            locationId: 'home_office',
            castIds: ['office_worker'],
            visibleIds: ['premium_sod'],
            estimatedSeconds: 2,
            imagePrompt:
              'Close-Up, high-angle, Inside Home Office under cool fluorescent light, foreground left, looking down, the Office Worker hand reaches toward neatly stacked rolls of Premium Sod to pull them from the metal shelf under cool indoor light. Details: Office Worker: 30-year-old male, white button-up shirt. Premium Sod: Square green grass tiles, thick soil base.',
          },
        ],
      },
    ],
    shadowBible,
    'image'
  );
  assert(
    !lawnmowerAudit.some((i) => i.code === 'body_too_short' && /(?:body\/hand pose|gaze\/facing direction)/i.test(i.message)) &&
      !lawnmowerAudit.some((i) => i.code === 'missing_prop_setup' && /Premium Sod/i.test(i.message)),
    lsSuite,
    '54.5 Accepts pushes/sweeps for pose and gaze checks and exempts shelf-discovery debut of Premium Sod after scanning shelves'
  );

  // 54.6 Ungrounded whereabouts room ("Modern Corporate Office") snaps to declared interior location ("Home Office")
  const snappedWhereaboutsBible: StoryBible = {
    ...shadowBible,
    whereabouts: [
      {
        sceneIndex: 7,
        castId: 'office_worker',
        castName: 'Office Worker',
        place: 'Modern Corporate Office',
        insideOutside: 'inside',
        suited: 'suited',
      },
    ],
  };
  const enrichedShadow = compileStoryBeatLedger(
    snappedWhereaboutsBible,
    [
      {
        index: 7,
        estimatedSeconds: 4,
        narratorLine: 'It is a social status symbol to have a shadow that behaves at the office.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'It is a social status symbol',
            estimatedSeconds: 4,
          },
        ],
      },
    ],
    true
  );
  assert(
    Boolean(
      enrichedShadow.whereabouts?.some(
        (w) => w.sceneIndex === 7 && w.locationId === 'home_office' && w.place === 'Home Office'
      )
    ),
    lsSuite,
    '54.6 Snaps ungrounded inside whereabouts entry "Modern Corporate Office" to declared interior location "Home Office"'
  );

  // ============================================================================
  // SUITE 55: Living Room Cloud & Memory Foam Regressions
  // ============================================================================
  const cloudSuite = '55. Living Room Cloud & Memory Foam Regressions';

  // 55.1 Multi-part prop lock ending in descriptive -ing adjective ("glowing") is valid & dangling hyphens are cleaned
  assert(
    !hasMalformedLockFragment('Fluffy, white, amorphous cumulus cloud shape, soft, glowing') &&
      !hasMalformedLockFragment('Clear glass beaker, shimmering') &&
      cleanCompleteLock('short tousled dark- hair, blue sweater') === 'short tousled dark hair, blue sweater',
    cloudSuite,
    '55.1 Accepts descriptive -ing lock adjectives like "glowing" and cleans dangling modifier hyphens like "dark- hair"'
  );

  // 55.2 "roll away." is valid phrasal verb ending while "rigid, of a dragon." / "cozy, with" / "into the glowing The" are caught
  assert(
    !isSentenceBrokenOrCutoff(
      'The blue foam sphere compresses slightly against the rough asphalt surface as it bounces, revealing the uniform soft texture of the material before it begins to roll away.'
    ) &&
      isSentenceBrokenOrCutoff('The cloud floats at eye level, its white and soft grey vapor sculpted into the rigid, of a dragon.') &&
      isSentenceBrokenOrCutoff('The surrounding room maintains a cozy, with warm beige tones.') &&
      isSentenceBrokenOrCutoff('The straw disappearing into the glowing The entire broom head disappears into the heart of the cloud.'),
    cloudSuite,
    '55.2 Accepts valid "roll away." ending and catches "rigid, of a", "cozy, with", and "into the glowing The" splices'
  );

  // 55.3 Negated hues ("without any trace of sunset orange", "devoid of any warm sunset color gradients") do not trigger palette_out_of_bounds, and "twilight light" is not flagged as duplicate light
  const cloudBible: StoryBible = {
    storyGist: 'Clouds are made of sentient memory foam.',
    styleTag: 'low poly retro ps1 medium.',
    worldStyle: 'low poly retro ps1 aesthetic',
    colorPalette: 'White, grey, charcoal, and soft muted blues',
    lighting: 'Even flat diffuse lighting',
    styleFamily: 'stylized_3d',
    assumptions: [],
    events: [],
    withheld: [],
    forbidden: [],
    paletteAccents: [
      { element: 'clouds', colors: 'pure white and soft grey' },
    ],
    cast: [],
    props: [],
    locations: [
      {
        id: 'rooftop',
        name: 'Elevated Rooftop',
        locationType: 'exterior',
        visualLock: 'Flat concrete roof, waist-high railing, panoramic city view',
        fixedElements: ['railing', 'concrete roof'],
      },
      {
        id: 'park',
        name: 'City Park',
        locationType: 'exterior',
        visualLock: 'grass, wooden benches, manicured trees, paved walkways',
        fixedElements: ['wooden benches', 'green grass'],
      },
      {
        id: 'cumulus',
        name: 'Cumulus Surface',
        locationType: 'exterior',
        visualLock: 'Dense white memory foam surface, soft contours, porous texture, edges',
        fixedElements: ['foam plateau'],
      },
      {
        id: 'intersection',
        name: 'City Intersection',
        locationType: 'exterior',
        visualLock: 'Asphalt streets, concrete sidewalks, storm drains',
        fixedElements: ['asphalt street', 'sidewalks'],
      },
    ],
  };
  const cloudAudit = validateContinuityAndLedger(
    [
      {
        index: 9,
        estimatedSeconds: 4,
        narratorLine: 'By sunset, the sky is not a pretty orange gradient.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'By sunset, the sky',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'rooftop',
            estimatedSeconds: 2,
            imagePrompt:
              'Wide Shot, eye-level, At Elevated Rooftop under cold blue twilight light, midground center, The city skyline stretches out under a cold blue twilight while stark white clouds fill the sky without any trace of sunset orange over dark charcoal buildings. Details: Elevated Rooftop: Flat concrete roof, panoramic city view.',
          },
          {
            beatIndex: 2,
            textSpan: 'gallery of your personal anxieties,',
            shotType: 'Medium Shot',
            cameraAngle: 'over-the-shoulder',
            view: 'exterior',
            locationId: 'rooftop',
            estimatedSeconds: 2,
            imagePrompt:
              'Medium Shot, over-the-shoulder, At Elevated Rooftop under cold blue twilight light, foreground right, facing city, Several rigid floating anxiety shapes loom in the cool darkening air, completely devoid of any warm sunset color gradients above the railing. Details: Elevated Rooftop: Flat concrete roof, panoramic city view.',
          },
        ],
      },
    ],
    cloudBible,
    'image'
  );
  assert(
    !cloudAudit.some((i) => i.code === 'palette_out_of_bounds') &&
      !cloudAudit.some((i) => i.code === 'duplicate_light_word') &&
      !cloudAudit.some((i) => i.code === 'repeated_lighting_phrase'),
    cloudSuite,
    '55.3 Exempts negated sunset/orange hues from palette_out_of_bounds and allows "twilight light" in duplicate_light_word and repeated_lighting_phrase'
  );

  // 55.4 Plural stemming matches "sitting in parks" to City Park and down-weights generic "surface" so asphalt beats do not jump to Cumulus Surface
  const parkScore = scoreLocationForText(cloudBible.locations[1], 'Everyone in town sits in parks trying to empty their minds.');
  const rooftopScore = scoreLocationForText(cloudBible.locations[0], 'Everyone in town sits in parks trying to empty their minds.');
  const cumulusAsphaltScore = scoreLocationForText(cloudBible.locations[2], 'The sphere compresses against the rough asphalt surface.');
  const intersectionAsphaltScore = scoreLocationForText(cloudBible.locations[3], 'The sphere compresses against the rough asphalt surface.');
  assert(
    parkScore > rooftopScore && intersectionAsphaltScore > cumulusAsphaltScore,
    cloudSuite,
    '55.4 Matches plural "parks" to City Park and keeps "rough asphalt surface" scoring higher for City Intersection than Cumulus Surface'
  );

  // ============================================================================
  // SUITE 56: Mirror Alternate-Life & Neon Orange Sneakers Regressions
  // ============================================================================
  const mirrorSneakersSuite = '56. Mirror Alternate-Life & Neon Orange Sneakers Regressions';

  // 56.1 Bare modifier tokens ("track") must not match compound cast name "Track Coach"
  const trackCoachMember: StoryBible['cast'][number] = {
    id: 'track_coach',
    name: 'Track Coach',
    role: 'Supporting',
    visualLock: '50-year-old male, fair skin, grey crew-cut, navy windbreaker',
    shortLock: '50-year-old male, grey crew-cut, navy windbreaker',
    signature: ['grey crew-cut', 'navy windbreaker'],
  };
  const narratorSneakerMember: StoryBible['cast'][number] = {
    id: 'narrator',
    name: 'Narrator',
    role: 'Protagonist',
    visualLock: '30-year-old male, olive skin, brown hair, grey t-shirt',
    shortLock: '30-year-old male, olive skin, brown hair, grey t-shirt',
    bootsLock: 'Brown leather sandals',
    signature: ['brown hair', 'grey t-shirt'],
  };
  assert(
    !isCastMemberMentionedInText(
      trackCoachMember,
      'The narrator runs forward across the red surface of the track, holding a newspaper reading Local Track Stars.',
      [narratorSneakerMember, trackCoachMember],
      ['High School Track']
    ) &&
      isCastMemberMentionedInText(
        trackCoachMember,
        'The track coach kneels beside the lane lines.',
        [narratorSneakerMember, trackCoachMember],
        ['High School Track']
      ) &&
      isCastMemberMentionedInText(
        trackCoachMember,
        'The coach lowers the sneakers into the shoebox.',
        [narratorSneakerMember, trackCoachMember],
        ['High School Track']
      ),
    mirrorSneakersSuite,
    '56.1 Prevents bare "track" from triggering phantom Track Coach matches while still matching "track coach" and "coach"'
  );

  // 56.2 deduplicatePromptSentences preserves real action sentences echoing canonical framing header
  const headerPlusAction =
    'Extreme Close-Up, eye-level, Inside Bathroom under neon cyan pulse, foreground center, mirror glass filling frame. The glass surface of the bathroom mirror ripples with neon cyan pulses, distorting Imaqtpyke\'s gaze into an uncanny glowing stare that frames the jagged geometry of his face and the cold metallic edges.';
  const headerDeduped = deduplicatePromptSentences(headerPlusAction);
  assert(
    /ripples with neon cyan pulses/i.test(headerDeduped) && headerDeduped.length === headerPlusAction.length,
    mirrorSneakersSuite,
    '56.2 Keeps distinct action sentences that echo location/lighting/prop nouns from the canonical framing header'
  );

  // 56.3 pickBodyPartDetailLock skips conflicting static bootsLock ("Brown leather sandals") on sneaker beats
  const sneakerBeatLock = pickBodyPartDetailLock(
    narratorSneakerMember,
    'Extreme Close-Up, foreground left, the neon orange sneakers pounding against the tile floor, laces blurred by speed.',
    'Extreme Close-Up'
  );
  const sandalBeatLock = pickBodyPartDetailLock(
    narratorSneakerMember,
    'Close-Up, foreground center, the brown leather sandals strapped securely around the feet.',
    'Close-Up'
  );
  assert(
    !/sandals/i.test(sneakerBeatLock) && /sandals/i.test(sandalBeatLock),
    mirrorSneakersSuite,
    '56.3 Prevents static Brown leather sandals bootsLock from bleeding onto neon orange sneaker beats while keeping it on sandal beats'
  );

  // 56.4 Auditor accepts reaching directions, bent/retreats/stares poses, year-stamp cards, and distance marker signs
  const msBible: StoryBible = {
    worldStyle: 'Low poly 3d retro digital art.',
    colorPalette: 'Grey, dark blue, neon cyan, electric purple, beige, opaque white, neon orange',
    lighting: 'Flat uniform overhead light',
    styleFamily: 'stylized_3d',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [narratorSneakerMember],
    props: [],
    locations: [
      {
        id: 'bathroom',
        name: 'Bathroom',
        locationType: 'interior',
        visualLock: 'White ceramic tiled walls, rectangular sink basin, wall-mounted mirror',
        fixedElements: ['sink', 'wall mirror'],
      },
      {
        id: 'studio',
        name: 'Modern Studio Apartment',
        locationType: 'interior',
        visualLock: 'Minimalist studio with square sofa, desk, large square window',
        fixedElements: ['sofa', 'desk', 'window'],
      },
      {
        id: 'retail',
        name: 'Retail Store',
        locationType: 'interior',
        visualLock: 'Clean tile floor with rows of metal shelves',
        fixedElements: ['shelves', 'tile floor'],
      },
      {
        id: 'street',
        name: 'Public Street',
        locationType: 'exterior',
        visualLock: 'Straight concrete road flanked by apartment blocks',
        fixedElements: ['street lamps', 'crosswalk'],
      },
    ],
  };
  const msAudit = validateContinuityAndLedger(
    [
      {
        index: 3,
        estimatedSeconds: 5,
        narratorLine: 'You chose that internship ten years ago.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'You chose that internship',
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            view: 'interior',
            locationId: 'studio',
            estimatedSeconds: 2.5,
            imagePrompt:
              'Wide Shot, low-angle, Inside Modern Studio Apartment under neutral white light, background center, reaching upward, Two workers in plain grey uniforms mount a white translucent panel across the studio wall in soft overhead light while the narrator stares intently at the blank wall. Details: Modern Studio Apartment: Minimalist studio with square sofa. Low poly 3d retro digital art. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'ten years ago.',
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            view: 'exterior',
            locationId: 'street',
            yearStamp: '10 YEARS AGO',
            estimatedSeconds: 2.5,
            imagePrompt:
              'Wide Establishing, eye-level, At Public Street under cool blue twilight light, background left, facing the concrete corridor under cool blue twilight light with zero figures present. An upper-third title card reads "10 YEARS AGO" in blocky pixel lettering. Details: Public Street: Straight concrete road. Low poly 3d retro digital art. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 5,
        estimatedSeconds: 4,
        narratorLine: 'I ended up at a bus stop five miles away.',
        beats: [
          {
            beatIndex: 1,
            textSpan: 'ended up at a bus stop five miles away.',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            view: 'interior',
            locationId: 'retail',
            estimatedSeconds: 4,
            imagePrompt:
              'Wide Shot, eye-level, Inside Retail Store under bright retail light, background center, facing forward, The narrator retreats slightly in silence beside a floor-standing distance sign clearly displaying \'5 Miles\' across the wide clean tile floor beneath bright overhead light. Details: Narrator: 30-year-old male, olive skin, brown hair, grey t-shirt. Retail Store: Clean tile floor with rows of metal shelves. Low poly 3d retro digital art. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    msBible,
    'image'
  );
  assert(
    !msAudit.some((i) => i.code === 'missing_quantity_proxy') &&
      !msAudit.some((i) => i.code === 'body_too_short'),
    mirrorSneakersSuite,
    '56.4 Accepts reaching directions, retreats/stares poses, "10 YEARS AGO" stamp cards, and "5 Miles" distance sign proxies'
  );

  // 56.5 Interior window/sofa beats stay anchored inside Modern Studio Apartment instead of jumping to Public Street
  const studioWhereaboutsBible: StoryBible = {
    ...msBible,
    whereabouts: [
      {
        sceneIndex: 1,
        castId: 'narrator',
        castName: 'Narrator',
        locationId: 'studio',
        place: 'Modern Studio Apartment',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
    ],
  };
  const windowLedger = compileStoryBeatLedger(studioWhereaboutsBible, [
    {
      index: 1,
      estimatedSeconds: 3,
      narratorLine: 'You sit on the square sofa inside the studio.',
      beats: [{ beatIndex: 1, textSpan: 'You sit on the square sofa inside the studio.', shotType: 'Wide Shot', estimatedSeconds: 3 }],
    },
    {
      index: 2,
      estimatedSeconds: 6,
      narratorLine: 'You stand up from the sofa and look out the large square window toward Public Street.',
      beats: [
        {
          beatIndex: 1,
          textSpan: 'You stand up from the sofa',
          shotType: 'Wide Shot',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'and look out the large square window toward Public Street.',
          shotType: 'Close-Up',
          estimatedSeconds: 3,
        },
      ],
    },
  ]);
  const windowBeatEntry = (windowLedger.beatLedger || []).find((e) => e.sceneIndex === 2 && e.beatIndex === 2);
  const exitLedger = compileStoryBeatLedger(studioWhereaboutsBible, [
    {
      index: 1,
      estimatedSeconds: 3,
      narratorLine: 'You sit on the square sofa inside the studio.',
      beats: [{ beatIndex: 1, textSpan: 'You sit on the square sofa inside the studio.', shotType: 'Wide Shot', estimatedSeconds: 3 }],
    },
    {
      index: 2,
      estimatedSeconds: 3,
      narratorLine: 'You step outside onto Public Street.',
      beats: [
        {
          beatIndex: 1,
          textSpan: 'You step outside onto Public Street.',
          shotType: 'Wide Shot',
          estimatedSeconds: 3,
        },
      ],
    },
  ]);
  const exitBeatEntry = (exitLedger.beatLedger || []).find((e) => e.sceneIndex === 2 && e.beatIndex === 1);
  assert(
    windowBeatEntry?.locationId === 'studio' && exitBeatEntry?.locationId === 'street',
    mirrorSneakersSuite,
    '56.5 Keeps interior window/sofa beats anchored inside Modern Studio Apartment while allowing explicit outdoor exits to Public Street'
  );

  // ============================================================================
  // TEST SUITE 57: PHASE A & B — SCENE-GRAPH IR, STATE LEDGER & INVARIANTS
  // ============================================================================
  const irSuite = '57. Phase A & B Scene-Graph IR';
  const irBible: StoryBible = {
    worldStyle: 'low poly retro ps1 3d rendering',
    styleTag: 'low poly retro ps1 3d rendering',
    colorPalette: 'Deep bark brown, neon green, golden haze',
    lighting: 'Low ambient light shafts',
    era: 'fictional high fantasy',
    events: [],
    withheld: [],
    forbidden: [],
    styleFamily: 'stylized_3d',
    assumptions: [],
    cast: [
      {
        id: 'root_dweller',
        name: 'Root Dweller',
        role: 'protagonist',
        visualLock: '22-year-old male, olive skin, shaggy black hair, grey burlap tunic',
        shortLock: '22-year-old male, olive skin, shaggy black hair, grey burlap tunic',
        exteriorLock: '22-year-old male, olive skin, shaggy black hair, grey burlap tunic',
        interiorLock: '22-year-old male, olive skin, shaggy black hair, grey burlap tunic',
      },
    ],
    locations: [
      {
        id: 'root_district',
        name: 'Root District',
        locationType: 'interior',
        visualLock: 'Massive hollowed-out tree interior, wooden platforms, rope ladders',
        interiorLock: 'Wooden platforms, rope ladders, hollowed trunk interior',
        exteriorLock: 'Vertical tree bark walls',
        detailLock: 'Rough',
      },
      {
        id: 'canopy_level',
        name: 'Canopy Level',
        locationType: 'exterior',
        visualLock: 'Lush canopy, thin airy branches, woven nests',
        exteriorLock: 'Lush canopy, thin airy branches',
      },
    ],
    props: [
      {
        id: 'glider_suit',
        name: 'Glider Suit',
        shortLock: 'Stitched canvas and iridescent insect wing membrane, triangular, dark brown',
      },
    ],
    whereabouts: [
      {
        sceneIndex: 7,
        castId: 'root_dweller',
        place: 'Canopy Level',
        locationId: 'canopy_level',
        insideOutside: 'outside',
        suited: 'suited',
      },
    ],
  };

  // 57.1 Invariants catch inanimate OTS, exterior indoor light, missing suited prop, full-body ECU, and truncated env action
  const badIR: BeatSceneGraphIR = {
    sceneIndex: 7,
    beatIndex: 1,
    setting: { locationId: 'canopy_level', zone: 'exterior', lightMood: 'indoor light' },
    camera: { shotType: 'Extreme Close-Up', cameraAngle: 'over-the-shoulder' },
    subjects: [],
    props: [{ propId: 'missing_prop', placement: 'on branch' }],
    environmentAction: 'Saturates the visible space in a rich.',
  };
  const badViolations = assertSceneGraphIRInvariants(badIR, irBible);
  const badCodes = new Set(badViolations.map((v) => v.code));
  assert(
    badCodes.has('inanimate_ots_angle') &&
      badCodes.has('exterior_indoor_light') &&
      badCodes.has('invalid_prop_id') &&
      badCodes.has('fragment_environment_action'),
    irSuite,
    '57.1 assertSceneGraphIRInvariants flags inanimate OTS, exterior indoor light, invalid propId, and truncated adjective tail'
  );

  // 57.2 Auto-repair + front-loaded verbatim identity compiler enforce suited Glider Suit & full-body ECU upgrade
  const ledgerWithSuit = buildCumulativeStateLedger(
    [
      {
        index: 7,
        narratorLine: 'One night, you finally ascend past the checkpoints.',
        estimatedSeconds: 4.5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'One night, you finally ascend',
            estimatedSeconds: 2.0,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'canopy_level',
            view: 'exterior',
            lighting: 'moonlight',
            castIds: ['root_dweller'],
            imagePrompt: 'Medium Shot, eye-level, At Canopy Level under moonlight, Root Dweller climbs past checkpoint.',
          },
        ],
      },
    ],
    irBible
  );
  const ledgerText = formatStateLedgerForPrompt(ledgerWithSuit, irBible);
  const suitIR: BeatSceneGraphIR = {
    sceneIndex: 8,
    beatIndex: 1,
    setting: { locationId: 'canopy_level', zone: 'exterior', lightMood: 'moonlight' },
    camera: { shotType: 'Extreme Close-Up', cameraAngle: 'eye-level' },
    subjects: [
      {
        castId: 'root_dweller',
        pose: 'standing on narrow branch overlooking the aisle floor',
        gaze: 'gazing upward past his chest and shoulders',
      },
    ],
    props: [],
    environmentAction: 'Golden light filters through upper branches',
  };
  const suitViolations = assertSceneGraphIRInvariants(suitIR, irBible, ledgerWithSuit);
  const repairedSuitIR = applyIRInvariantAutoRepair(suitIR, irBible, ledgerWithSuit);
  const compiledIRPrompt = compileBeatFromIR(repairedSuitIR, irBible, { stateLedger: ledgerWithSuit });
  assert(
    ledgerText.includes('Glider Suit') &&
      suitViolations.some((v) => v.code === 'missing_suited_prop') &&
      suitViolations.some((v) => v.code === 'impossible_ecu_framing') &&
      repairedSuitIR.camera.shotType === 'Medium Shot' &&
      Boolean(repairedSuitIR.subjects[0].wearingPropIds?.includes('glider_suit')) &&
      compiledIRPrompt.includes('Root Dweller (22-year-old male, olive skin, shaggy black hair, grey burlap tunic)') &&
      compiledIRPrompt.includes('wearing Glider Suit') &&
      compiledIRPrompt.includes('low poly retro ps1 3d rendering.'),
    irSuite,
    '57.2 State Ledger carries Glider Suit, auto-repair enforces wearingPropIds & upgrades ECU, and compileBeatFromIR front-loads verbatim identity'
  );

  // 57.3 Zero-call applySceneGraphIRPass repairs inanimate OTS + single-word location detail fallback cleanly
  const passResult = applySceneGraphIRPass(
    [
      {
        index: 1,
        narratorLine: 'The camera pans across the canopy.',
        estimatedSeconds: 3.0,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'across the canopy.',
            estimatedSeconds: 3.0,
            shotType: 'Wide Shot',
            cameraAngle: 'over-the-shoulder',
            locationId: 'canopy_level',
            view: 'exterior',
            lighting: 'indoor light',
            castIds: [],
            imagePrompt: 'Wide Shot, over-the-shoulder, At Canopy Level under indoor light, Lush branches sway gently. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    irBible
  );
  const healedPassBeat = passResult.scenes[0].beats[0];
  assert(
    passResult.totalViolationsFound >= 2 &&
      passResult.totalViolationsRepaired >= 2 &&
      healedPassBeat.cameraAngle === 'eye-level' &&
      !/indoor\s+light/i.test(healedPassBeat.imagePrompt) &&
      /outdoor\s+daylight/i.test(healedPassBeat.imagePrompt),
    irSuite,
    '57.3 applySceneGraphIRPass deterministically heals inanimate OTS and exterior indoor light with zero API calls'
  );

  // ============================================================================
  // TEST SUITE 58: PHASE C — LIVE UNSEEN-SCRIPT EVAL HARNESS (OFFLINE CHECKS)
  // ============================================================================
  const evalSuite = '58. Phase C Live Eval Harness';
  const uniqueIds = new Set(UNSEEN_EVAL_CORPUS.map((s) => s.id));
  const uniqueGenres = new Set(UNSEEN_EVAL_CORPUS.map((s) => s.genre));
  const sampleOnReq = buildEvalRequestForScript(UNSEEN_EVAL_CORPUS[0], 'on');
  const sampleOffReq = buildEvalRequestForScript(UNSEEN_EVAL_CORPUS[0], 'off');
  assert(
    UNSEEN_EVAL_CORPUS.length === 10 &&
      uniqueIds.size === 10 &&
      uniqueGenres.size === 10 &&
      UNSEEN_EVAL_CORPUS.every((s) => s.story.split(/\s+/).length >= 45 && s.stressTags.length >= 2) &&
      sampleOnReq.generationMode === 'image' &&
      sampleOnReq.quotaSaverMode === true &&
      sampleOffReq.quotaSaverMode === false,
    evalSuite,
    '58.1 UNSEEN_EVAL_CORPUS contains 10 unique cross-genre scripts with valid Low-Call ON/OFF request builders'
  );

  const mockEvalResult = {
    title: 'Eval Fixture',
    totalDurationSeconds: 6,
    styleProfile: {
      artStyle: 'low poly retro ps1 3d rendering',
      styleTag: 'low poly retro ps1 3d rendering',
      colorPalette: 'Deep bark brown, neon green',
      lighting: 'Low ambient light shafts',
      era: 'fictional high fantasy',
      eraAndSetting: 'fictional high fantasy',
      styleFamily: 'stylized_3d' as const,
    },
    characterSheet: {},
    locationSheet: {},
    storyBible: irBible,
    yearStamp: false,
    scenes: [
      {
        index: 1,
        narratorLine: 'The camera pans across the canopy.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The camera pans across',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'over-the-shoulder',
            locationId: 'canopy_level',
            view: 'exterior' as const,
            lighting: 'indoor light',
            castIds: [],
            imagePrompt:
              'Wide Shot, over-the-shoulder, At Canopy Level under indoor light, Lush branches sway gently in a rich. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'the canopy.',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'canopy_level',
            view: 'exterior' as const,
            lighting: 'outdoor daylight',
            castIds: [],
            imagePrompt: 'Short stub.',
          },
        ],
      },
    ],
  };
  const hardScore = scoreStoryboardHardChecks(mockEvalResult);
  assert(
    hardScore.totalBeats === 2 &&
      hardScore.stubBeatCount === 1 &&
      hardScore.irViolationCount >= 2 &&
      hardScore.brokenSentenceCount >= 1 &&
      hardScore.cleanBeatRate === 0 &&
      hardScore.avgBeatSeconds === 2,
    evalSuite,
    '58.2 scoreStoryboardHardChecks detects stub beats, IR invariant violations, and truncated sentences with zero API calls'
  );

  const blendedWithJudge = computeBlendedAccuracy(
    { ...hardScore, cleanBeatRate: 80 },
    {
      overallScore: 95,
      subscores: {
        locationAccuracy: 19,
        identityAndOutfit: 19,
        propContinuity: 19,
        framingAndLighting: 19,
        visualClarity: 19,
      },
      defects: [],
    }
  );
  const blendedNoJudge = computeBlendedAccuracy({ ...hardScore, cleanBeatRate: 80 });
  const sampleReport: LiveEvalReport = {
    timestamp: '2026-12-19T00:00:00.000Z',
    modelQuality: 'standard',
    modeSelection: 'both',
    judgeEnabled: true,
    scripts: [
      {
        scriptId: 'scifi_orbital_station',
        genre: 'Sci-Fi',
        title: 'Loose Tether at Station Nine',
        mode: 'on',
        durationMs: 1200,
        hard: { ...hardScore, cleanBeatRate: 80 },
        combinedAccuracy: 86,
      },
    ],
    summaries: {
      on: {
        mode: 'on',
        scriptsAttempted: 1,
        scriptsSucceeded: 1,
        totalBeats: 10,
        avgCleanBeatRate: 80,
        avgErrorFreeBeatRate: 90,
        avgBlindJudgeScore: 95,
        avgCombinedAccuracy: 86,
        avgBeatSeconds: 2,
        totalIrViolations: 1,
        totalAuditorErrors: 0,
        totalAuditorWarnings: 1,
        totalStubs: 0,
        totalBrokenSentences: 0,
        topIssueCodes: [{ code: 'exterior_indoor_light', count: 1, source: 'ir' }],
      },
      off: {
        mode: 'off',
        scriptsAttempted: 1,
        scriptsSucceeded: 1,
        totalBeats: 10,
        avgCleanBeatRate: 90,
        avgErrorFreeBeatRate: 100,
        avgBlindJudgeScore: 96,
        avgCombinedAccuracy: 92.4,
        avgBeatSeconds: 2,
        totalIrViolations: 0,
        totalAuditorErrors: 0,
        totalAuditorWarnings: 1,
        totalStubs: 0,
        totalBrokenSentences: 0,
        topIssueCodes: [],
      },
    },
    offMinusOnAccuracyDelta: 6.4,
  };
  const reportMd = formatEvalReportMarkdown(sampleReport);
  assert(
    blendedWithJudge === 86 &&
      blendedNoJudge === 80 &&
      reportMd.includes('Low-Call OFF vs ON Delta:** +6.4%') &&
      reportMd.includes('`[ir] exterior_indoor_light`: 1'),
    evalSuite,
    '58.3 Blended accuracy weighting (60/40) and Markdown scorecard formatting match contract'
  );

  // ============================================================================
  // TEST SUITE 59: YAWNS (OFF) & SOUND-IS-PHYSICAL (ON) REGRESSIONS
  // ============================================================================
  const yawnSoundSuite = '59. Yawns & Sound-Is-Physical Regressions';

  // 59.1 Materialized sound stories preserve sound/whisper/noise while still sanitizing hiss; noun-slot whisper stays intact even without flag
  const soundPremiseLine = sanitizeSoundWordsForImagePrompt(
    'Translucent violet sound filaments coil around a loom while a frozen scream emits a faint geometric hiss.',
    false,
    true
  );
  const whisperNounLine = sanitizeSoundWordsForImagePrompt(
    'The carving mimics the shape of a frozen whisper carved into the brick.',
    false,
    false
  );
  assert(
    soundPremiseLine.includes('sound filaments') &&
      !soundPremiseLine.includes('stillness filaments') &&
      !soundPremiseLine.includes('visible movement') &&
      !/\bhiss\b/i.test(soundPremiseLine) &&
      whisperNounLine.includes('frozen whisper') &&
      !whisperNounLine.includes('leans close with parted lips'),
    yawnSoundSuite,
    '59.1 Materialized-sound premises preserve literal sound nouns, protect noun-slot whisper, and sanitize geometric hiss'
  );

  // 59.2 False-positive elimination: geometric "intersection" zone_conflict, off-frame ECU pocket state marker, stale b.lighting flip
  const yawnBible: StoryBible = {
    worldStyle: 'low poly retro ps1 3d rendering',
    styleTag: 'low poly retro ps1 3d rendering',
    colorPalette: 'muted blue, clinical white, cool blue, hot red',
    lighting: 'constant studio flat lighting',
    era: 'modern scientific era',
    events: [],
    withheld: [],
    forbidden: [],
    styleFamily: 'stylized_3d',
    assumptions: [],
    cast: [
      {
        id: 'scavenger',
        name: 'Scavenger',
        role: 'protagonist',
        visualLock: '24-year-old male, tan skin, short brown hair, goggles, worn grey tunic',
        shortLock: '24-year-old male, tan skin, short brown hair, goggles, worn grey tunic',
      },
    ],
    locations: [
      {
        id: 'meeting_room',
        name: 'Meeting Room',
        locationType: 'interior',
        visualLock: 'grey walls, rectangular table',
        interiorLock: 'grey walls, rectangular table',
      },
    ],
    props: [],
    stateTimeline: [
      {
        castId: 'scavenger',
        fromSceneIndex: 1,
        condition: 'gathering noise',
        visibleMarkers: ['glowing filaments in pockets'],
      },
    ],
  };
  const yawnGraphIssues = collectStateGraphErrorIssues(
    [
      {
        index: 1,
        narratorLine: 'Synaptic lines meet at a table point.',
        estimatedSeconds: 3.4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Synaptic lines meet',
            estimatedSeconds: 1.7,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'meeting_room',
            view: 'interior',
            lighting: 'cool fluorescent lighting reflecting off surfaces',
            castIds: ['scavenger'],
            imagePrompt:
              'Close-Up, eye-level, Inside Meeting Room under cool fluorescent ceiling lights, angled to capture the intersection of two primary synaptic lines on the grey table. Details: Meeting Room: grey walls, rectangular table. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'at a table point.',
            estimatedSeconds: 1.7,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'overhead',
            locationId: 'meeting_room',
            view: 'interior',
            lighting: 'cool fluorescent lighting casting soft glow',
            castIds: ['scavenger'],
            imagePrompt:
              'Extreme Close-Up, overhead, Inside Meeting Room under cool fluorescent ceiling lights, Scavenger examines two crossing glowing nodes on the table. Details: Meeting Room: grey walls, rectangular table. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    yawnBible,
    'image'
  );
  const yawnAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'Synaptic lines meet at a table point.',
        estimatedSeconds: 3.4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Synaptic lines meet',
            estimatedSeconds: 1.7,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'meeting_room',
            view: 'interior',
            lighting: 'cool fluorescent lighting reflecting off surfaces',
            castIds: ['scavenger'],
            imagePrompt:
              'Close-Up, eye-level, Inside Meeting Room under cool fluorescent ceiling lights, Scavenger inspects the intersection of two primary synaptic lines. Details: Meeting Room: grey walls, rectangular table. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'at a table point.',
            estimatedSeconds: 1.7,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'overhead',
            locationId: 'meeting_room',
            view: 'interior',
            lighting: 'cool fluorescent lighting casting soft glow',
            castIds: ['scavenger'],
            imagePrompt:
              'Extreme Close-Up, overhead, Inside Meeting Room under cool fluorescent ceiling lights, Scavenger holds a glowing filament beside the table edge. Details: Meeting Room: grey walls, rectangular table. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    yawnBible,
    'image'
  );
  assert(
    !yawnGraphIssues.some((i) => i.code === 'wrong_view_lock' || /Exterior framing described/i.test(i.message)) &&
      !yawnAuditIssues.some((i) => i.code === 'missing_persistent_state') &&
      !yawnAuditIssues.some((i) => i.code === 'scene_lighting_flip'),
    yawnSoundSuite,
    '59.2 Eliminates false zone_conflict on geometric intersection, skips off-frame ECU pocket markers, and checks compiled prompt lighting first'
  );

  // 59.3 Negative rewrites, surreal slicing effect ceiling, and step-10 micro-prose/Details polish
  const negA = rewriteNegativeEvidenceToPositive('displaying no exhaustion');
  const negB = rewriteNegativeEvidenceToPositive('without any sign of decay or cessation');
  const slicedLevel = inferMaxSceneEffectLevel(
    {
      index: 10,
      narratorLine: 'It is dense enough to cut through any existing structure.',
      estimatedSeconds: 4.3,
      beats: [],
    },
    yawnBible
  );
  const polished = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'He presses the crystal against the steel surface.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'He presses the crystal',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'meeting_room',
            view: 'interior',
            lighting: 'cool fluorescent ceiling lights',
            castIds: ['scavenger'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Meeting Room under cool fluorescent ceiling lights, midground center, on the grey walls brain model centered while he presses it directly, iron-wrought surface.. Details: Scavenger: blue jacket, navy blue suit. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    yawnBible
  )[0].beats[0].imagePrompt;
  assert(
    negA === 'appearing alert and focused' &&
      negB === 'maintaining constant bright intensity' &&
      slicedLevel >= 4 &&
      !polished.includes('..') &&
      !polished.includes('on the grey walls brain model') &&
      polished.includes('directly against the iron-wrought surface') &&
      !polished.includes('blue jacket, navy blue suit'),
    yawnSoundSuite,
    '59.3 Rewrites negative phrasing, lifts slicing climax effect ceiling, and polishes double periods, wall leaks, missing prepositions, and jacket/suit dupes'
  );

  // ============================================================================
  // TEST SUITE 60: SLEEPWALKING (OFF) & SHADOW (ON) REGRESSIONS
  // ============================================================================
  const sleepShadowSuite = '60. Sleepwalking & Shadow Regressions';

  // 60.1 Reflection/pupil horizon stays clean in Close-Up/ECU, and metaphorical "internal alarm clock" skips prior-beat setup flag
  const reflectionOk1 = detectFramingContradiction(
    'Extreme Close-Up',
    'Eye pupil reflection captures the blinding golden horizon, skin edges blurring slightly.'
  );
  const reflectionOk2 = detectFramingContradiction(
    'Extreme Close-Up',
    'His eyes remain heavy and glazed where his pupils track a non-existent coastal horizon.'
  );
  const metaphorClockBible: StoryBible = {
    worldStyle: 'low poly retro ps1 3d',
    styleTag: 'low poly retro ps1 3d',
    colorPalette: 'navy blue, grey, golden',
    lighting: 'dim moonlight',
    era: 'contemporary',
    events: [],
    withheld: [],
    forbidden: [],
    styleFamily: 'stylized_3d',
    assumptions: [],
    cast: [],
    locations: [
      {
        id: 'plaza',
        name: 'Urban City Plaza',
        locationType: 'exterior',
        visualLock: 'Wide concrete ground, tall granite buildings',
        exteriorLock: 'Wide concrete ground, tall granite buildings, metal lampposts',
        interiorLock: 'Small enclosed booth with glass windows and a metal desk',
      },
      {
        id: 'brain',
        name: 'Brain Cross Section',
        locationType: 'interior',
        visualLock: 'Geometric lobes, neural pathways',
        interiorLock: 'Geometric lobes, neural pathways',
      },
    ],
    props: [
      {
        id: 'alarm_clock',
        name: 'Alarm Clock',
        shortLock: 'Retro square plastic clock, green digital display',
      },
    ],
  };
  const metaphorClockIssues = validateContinuityAndLedger(
    [
      {
        index: 8,
        narratorLine: "It is not a purposeful action, but rather a glitch in the brain's internal alarm clock.",
        estimatedSeconds: 4.3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'but rather a glitch',
            estimatedSeconds: 1.7,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'brain',
            view: 'interior',
            lighting: 'dim ambient light',
            castIds: [],
            imagePrompt:
              'Close-Up, eye-level, Inside Brain Cross Section under dim ambient light, foreground left, a central gear cluster stops mid-rotation. Details: Brain Cross Section: Geometric lobes, neural pathways. low poly retro ps1 3d. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: "in the brain's internal alarm clock.",
            estimatedSeconds: 2.6,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'low-angle',
            locationId: 'brain',
            view: 'interior',
            lighting: 'dim ambient light',
            castIds: [],
            visibleIds: ['alarm_clock'],
            focusId: 'alarm_clock',
            imagePrompt:
              'Extreme Close-Up, low-angle, Inside Brain Cross Section under dim ambient light, foreground center, the retro square plastic alarm clock sits nestled within the segmented grey lobes. Details: Alarm Clock: Retro square plastic clock, green digital display. low poly retro ps1 3d. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    metaphorClockBible,
    'image'
  );
  assert(
    reflectionOk1 === null &&
      reflectionOk2 === null &&
      !metaphorClockIssues.some((i) => i.code === 'missing_prop_setup'),
    sleepShadowSuite,
    '60.1 Exempts pupil/window reflection horizons from Close-Up conflict and skips prior-beat setup flag on metaphorical internal alarm clock'
  );

  // 60.2 Step 11 heals header/lighting-verb collision, duplicate sentences, exterior interiorLock booth leak, "with no ceiling", night drift, and prose dupes
  const healedShadowScenes = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Sleepwalking happens during the night under moonlight.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Amber light glints off the clasp',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'brain',
            view: 'interior',
            lighting: 'amber light',
            castIds: [],
            imagePrompt:
              'Extreme Close-Up, eye-level, foreground left, Inside Brain Cross Section under amber light glints off the brass notebook clasp and detailed skin. Amber light glints off the brass notebook clasp and detailed skin. low poly retro ps1 3d. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'Out on the plaza',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'plaza',
            view: 'exterior',
            lighting: 'natural morning light',
            castIds: [],
            imagePrompt:
              'Medium Shot, high-angle, At Urban City Plaza under natural morning light, midground right, facing forward toward the viewer, facing forward, air remains still and perfectly still under pale blue yellow light, gesturing the narrow brick passage with no ceiling. Details: Urban City Plaza: Small enclosed booth with glass windows and a metal desk. low poly retro ps1 3d. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    metaphorClockBible
  );
  const s60b1 = healedShadowScenes[0].beats[0].imagePrompt;
  const s60b2 = healedShadowScenes[0].beats[1].imagePrompt;
  assert(
    s60b1.startsWith('Extreme Close-Up, eye-level, Inside Brain Cross Section under amber light, foreground left, Amber light glints') &&
      s60b1.match(/Amber light glints off the brass notebook clasp and detailed skin\./g)?.length === 1 &&
      s60b2.includes('At Urban City Plaza under dim moonlight') &&
      s60b2.includes('Urban City Plaza: Wide concrete ground, tall granite buildings, metal lampposts') &&
      !s60b2.includes('Small enclosed booth') &&
      !s60b2.includes('with no ceiling') &&
      !s60b2.includes('still and perfectly still') &&
      !s60b2.includes('facing forward toward the viewer, facing forward') &&
      s60b2.includes('pale blue and yellow light') &&
      s60b2.includes('indicating the'),
    sleepShadowSuite,
    '60.2 Step 11 heals header/verb collision, dedupes sentences, swaps outdoor interiorLock booth leak, strips no-ceiling, enforces night light, and polishes prose'
  );

  // ============================================================================
  // SUITE 61: Deep Ocean (OFF) & Memory Jars (ON) Audit Fixes
  // ============================================================================
  const oceanMemorySuite = 'Suite 61: Ocean & Memory Audit';
  const oceanMemoryBible: StoryBible = {
    worldStyle: 'low poly retro ps1 3d rendering',
    styleFamily: 'stylized_3d',
    styleTag: 'low poly retro ps1 3d rendering',
    colorPalette: 'Deep black, midnight blue, electric cyan',
    lighting: 'Pulsing rhythmic bioluminescent blue light',
    era: 'Present Day',
    locations: [
      {
        id: 'deep_ocean',
        name: 'Deep Ocean Void',
        visualLock: 'limitless dark abyssal ocean basin with jagged basalt rocks',
        exteriorLock: 'vast dark abyssal ocean basin',
        interiorLock: 'limitless dark underwater environment',
      },
      {
        id: 'earth_vista',
        name: 'Earth Global Vista',
        visualLock: 'curved planetary sphere from orbit',
        exteriorLock: 'curved planetary sphere from orbit',
        interiorLock: 'space void area',
      },
      {
        id: 'market_plaza',
        name: 'Memory Market Plaza',
        visualLock: 'Stone-tiled ground, angular market stalls, neon lamps',
        exteriorLock: 'Stone ground, angular stalls, neon signs, iron gate',
        interiorLock: 'Stone ground, angular stalls, neon signs, iron gate',
      },
    ],
    cast: [
      {
        id: 'auditor',
        name: 'Memory Auditor',
        role: 'protagonist',
        visualLock: '32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest',
        shortLock: '32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest',
        exteriorLock: '32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest',
        interiorLock: '32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest',
        signature: ['thick rectangular glasses', 'navy blue vest', 'serious expression'],
        firstSceneIndex: 4,
      },
    ],
    props: [
      {
        id: 'memory_jar',
        name: 'Memory Jar',
        shortLock: 'Clear glass cylindrical jar, cork stopper, internal neon light',
        firstSceneIndex: 1,
      },
    ],
    colorScript: [
      {
        sceneIndex: 4,
        palette: 'Soft mahogany and warm brass',
        lightHue: 'warm yellow',
        forbiddenHues: ['blue'],
      },
      {
        sceneIndex: 7,
        palette: 'Bright ethereal glow',
        lightHue: 'pure white',
      },
    ],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 61.1 Step 12 re-anchors hijacked orbital/space beats back to Deep Ocean Void, fixes natural light, duped style, gesturing a, and prose slips
  const healedOceanScenes = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Deep in the ocean, where sunlight fails to reach, the water glows with bioluminescence.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'plankton and jellyfish glow',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'earth_vista',
            view: 'exterior',
            lighting: 'natural light',
            castIds: [],
            imagePrompt:
              'Extreme Close-Up, eye-level, At Earth Global Vista under natural light, foreground left. A complex, low-poly plankton structure drifts past a jellyfish, rhythmic. A faint blue light dot illuminates the contrasting sharply, gesturing a functional pulse. Low poly, retro PlayStation 1 aesthetic, angular geometry, pixelated textures, deep black and electric cyan palette, 3d rendering. Details: Earth Global Vista: space void area. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'orbital planet view',
            estimatedSeconds: 2,
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            locationId: 'earth_vista',
            view: 'exterior',
            lighting: 'pulsing cyan light',
            castIds: [],
            imagePrompt:
              'Wide Establishing, eye-level, At Earth Global Vista under pulsing cyan light, background center, planetary sphere seen from space against infinite void. Details: Earth Global Vista: curved planetary sphere from orbit. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'without shifting temperature',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'deep_ocean',
            view: 'exterior',
            lighting: 'pulsing cyan light',
            castIds: [],
            imagePrompt:
              'Medium Shot, eye-level, At Deep Ocean Void under pulsing cyan light, midground left, Background wide, filling the abyss. Bioluminescent particles drift slowly past the cold. The reaction pulses without shifting temperature. Details: Deep Ocean Void: vast dark abyssal ocean basin. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    oceanMemoryBible
  );
  const s61b1 = healedOceanScenes[0].beats[0];
  const s61b2 = healedOceanScenes[0].beats[1];
  const s61b3 = healedOceanScenes[0].beats[2];
  assert(
    s61b1.locationId === 'deep_ocean' &&
      s61b1.imagePrompt.includes('At Deep Ocean Void under dim ambient deep sea light') &&
      s61b1.imagePrompt.includes('Deep Ocean Void: vast dark abyssal ocean basin.') &&
      !s61b1.imagePrompt.includes('space void area') &&
      !s61b1.imagePrompt.includes(', rhythmic.') &&
      s61b1.imagePrompt.includes('illuminates the space, contrasting') &&
      s61b1.imagePrompt.includes('indicating a functional pulse') &&
      !s61b1.imagePrompt.includes('PlayStation 1 aesthetic') &&
      s61b2.locationId === 'earth_vista' &&
      !s61b3.imagePrompt.includes('Background wide,') &&
      s61b3.imagePrompt.includes('drift slowly past the vent.') &&
      s61b3.imagePrompt.includes('remaining completely cool to the touch'),
    oceanMemorySuite,
    '61.1 Re-anchors hijacked orbital underwater beats to Deep Ocean Void, preserves genuine orbit shots, strips duped style sentence, and cleans prose/negative slips'
  );

  // 61.2 Shared multi-word cast modifier token ("memory") does not falsely trigger "Memory Auditor"
  const falseMemoryHit1 = isCastMemberMentionedInText(
    oceanMemoryBible.cast[0],
    'a golden childhood summer memory glows inside the glass container',
    oceanMemoryBible.cast,
    ['Memory Jar', 'Memory Market Plaza']
  );
  const falseMemoryHit2 = isCastMemberMentionedInText(
    oceanMemoryBible.cast[0],
    'a weathered brick wall displaying an advertisement for memory extraction services',
    oceanMemoryBible.cast,
    ['Memory Jar', 'Memory Market Plaza']
  );
  const trueAuditorHit = isCastMemberMentionedInText(
    oceanMemoryBible.cast[0],
    'the auditor inspects the glass seal closely',
    oceanMemoryBible.cast,
    ['Memory Jar', 'Memory Market Plaza']
  );
  assert(
    !falseMemoryHit1 && !falseMemoryHit2 && trueAuditorHit,
    oceanMemorySuite,
    '61.2 Masks shared modifier token "memory" so concept nouns do not trigger Memory Auditor signature checks while preserving role matches'
  );

  // 61.3 Color Script / lighting-header "ethereal glow" does not trigger ungrounded machine-part false positive
  const etherealIssues = validateContinuityAndLedger(
    [
      {
        index: 7,
        narratorLine: 'When you open it, you see a life completely different from the one you have.',
        estimatedSeconds: 2,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'When you open it',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'market_plaza',
            view: 'exterior',
            lighting: 'bright ethereal glow',
            castIds: ['auditor'],
            visibleIds: ['auditor', 'memory_jar'],
            imagePrompt:
              'Medium Shot, high-angle, At Memory Market Plaza under bright ethereal glow, foreground center, Memory Auditor opens the cork stopper on Memory Jar. Details: Memory Auditor: 32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest. Memory Jar: Clear glass cylindrical jar, cork stopper, internal neon light. low poly retro ps1 3d rendering. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    oceanMemoryBible,
    'image'
  );
  assert(
    !etherealIssues.some((i) => /translucent\/ethereal/i.test(i.message)),
    oceanMemorySuite,
    '61.3 Exempts Color Script and lighting-header "ethereal glow" from ungrounded machine-part warning'
  );

  // 61.4 Locked cast wardrobe color ("navy blue vest") survives scene hue neutralization + new negative rewrites
  const protectedVest = neutralizeForbiddenSceneHues(
    '32-year-old male, pale skin, short black hair, thick rectangular glasses, navy blue vest',
    oceanMemoryBible.colorScript?.[0],
    [oceanMemoryBible.cast[0].shortLock || '', ...(oceanMemoryBible.cast[0].signature || [])]
  );
  const rewrittenNeg = rewriteNegativeEvidenceToPositive(
    'Hands devoid of any tension or habitual fidgeting, iris without any pupil dilation or subtle micro-movement, illustrating a complete absence of internal processing.'
  );
  assert(
    protectedVest.includes('navy blue vest') &&
      !protectedVest.includes('navy muted vest') &&
      rewrittenNeg.includes('completely limp and motionless') &&
      rewrittenNeg.includes('fixed at a constant pinpoint size, blank and glassy'),
    oceanMemorySuite,
    '61.4 Preserves locked cast garment hue ("navy blue vest") under warm-yellow scene neutralization and rewrites new negative phrases positively'
  );

  // ============================================================================
  // SUITE 62: Living Library (ON) & Voynich Manuscript (OFF) Polish Pass
  // ============================================================================
  const polishSuite = 'Suite 62: Library & Voynich Polish';
  const polishBible: StoryBible = {
    worldStyle: 'low poly retro ps1 aesthetic',
    styleFamily: 'stylized_3d',
    styleTag: 'low poly retro ps1 aesthetic',
    colorPalette: 'earth tones, mossy green, sepia',
    lighting: 'soft warm light',
    era: 'Present Day',
    locations: [
      {
        id: 'restricted_room',
        name: 'Restricted Collection Room',
        visualLock: 'Small stone-walled room, iron window bars, heavy windows, single window, stone pedestal',
        exteriorLock: 'Small stone-walled room, iron window bars, stone pedestal',
        interiorLock: 'Small stone-walled room, iron window bars, stone pedestal',
        fixedElements: ['iron bars', 'stone pedestal', 'windows', 'window'],
      },
    ],
    cast: [
      {
        id: 'librarian',
        name: 'Botanist Librarian',
        role: 'caretaker',
        visualLock: '65-year-old male, white hair, brown canvas apron',
        shortLock: '65-year-old male, white hair, brown canvas apron',
        exteriorLock: '65-year-old male, white hair, brown canvas apron',
        interiorLock: '65-year-old male, white hair, brown canvas apron',
        signature: ['brown canvas apron'],
      },
      {
        id: 'apprentice',
        name: 'Apprentice Gardener',
        role: 'protagonist',
        visualLock: '22-year-old male, tan skin, round glasses, olive green jumpsuit',
        shortLock: '22-year-old male, tan skin, round glasses, olive green jumpsuit',
        exteriorLock: '22-year-old male, tan skin, round glasses, olive green jumpsuit',
        interiorLock: '22-year-old male, tan skin, round glasses, olive green jumpsuit',
        signature: ['round glasses', 'olive green jumpsuit'],
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 62.1 Sound sanitizer inflection for "creating a soft click" and base verb "creak"
  const clickFixed = sanitizeSoundWordsForImagePrompt('Leather cover meets parchment, creating a soft click.');
  const creakFixed = sanitizeSoundWordsForImagePrompt('Iron gate hinges creak and bend outward.');
  assert(
    clickFixed.includes('pressing shut quietly') &&
      !clickFixed.includes('snap visibly') &&
      creakFixed.includes('sag visibly and bend') &&
      !creakFixed.includes('sagging visibly and bend'),
    polishSuite,
    '62.1 Sanitizes "creating a soft click" to "pressing shut quietly" and inflects base verb "creak" to "sag visibly"'
  );

  // 62.2 Step 13 cleans duplicate depth tags, "snap visibly", negative taxonomy phrase, verb slips, and fused "librarian apprentice" cast leak
  const healedPolish = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The apprentice examines the manuscript and secures the gate.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'strange illustrations',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            locationId: 'restricted_room',
            view: 'interior',
            lighting: 'warm yellow light',
            castIds: [],
            imagePrompt:
              'Medium Shot, low-angle, Inside Restricted Collection Room under warm yellow light, midground left, Foreground extreme, parchment filling frame. Surreal plants belong to no known earthly taxonomy. Leather textures catches the lamp, creating a soft snap visibly. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'securing the gate',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            locationId: 'restricted_room',
            view: 'interior',
            lighting: 'cool blue light',
            castIds: ['apprentice', 'librarian'],
            imagePrompt:
              'Wide Shot, eye-level, Inside Restricted Collection Room under cool blue light, midground left, background midground, The librarian apprentice watches the iron hinges sagging visibly and bend outward. Details: Apprentice Gardener: 22-year-old male, olive green jumpsuit. Botanist Librarian: 65-year-old male, brown canvas apron. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    polishBible
  );
  const s62b1 = healedPolish[0].beats[0].imagePrompt;
  const s62b2 = healedPolish[0].beats[1];
  assert(
    s62b1.includes('foreground center, parchment filling frame') &&
      !s62b1.includes('Foreground extreme') &&
      s62b1.includes('show a wholly unfamiliar, alien taxonomy') &&
      s62b1.includes('textures catch the lamp') &&
      s62b1.includes('pressing shut quietly') &&
      !s62b2.imagePrompt.includes('background midground') &&
      !s62b2.imagePrompt.includes('librarian apprentice') &&
      s62b2.imagePrompt.includes('sag visibly and bend') &&
      !s62b2.imagePrompt.includes('Botanist Librarian:') &&
      !(s62b2.castIds || []).includes('librarian'),
    polishSuite,
    '62.2 Step 13 cleans duplicate depth tags, negative taxonomy, verb slips, "snap visibly", and fused "librarian apprentice" cast leak'
  );

  // 62.3 Fixed elements dedupe singular/plural ("windows", "window") in ensureImpliedPropsAndLocationElements
  const enrichedPolishBible = ensureImpliedPropsAndLocationElements(polishBible, [
    {
      index: 1,
      narratorLine: 'Small stone room with windows and a window.',
      estimatedSeconds: 3,
      beats: [],
    },
  ]);
  const fixedRes = enrichedPolishBible.locations[0].fixedElements || [];
  assert(
    fixedRes.includes('windows') && !fixedRes.includes('window'),
    polishSuite,
    '62.3 Deduplicates singular/plural fixedElements ("window" removed when "windows" is already listed)'
  );

  // ============================================================================
  // SUITE 63: Skeletal City (ON) & Toba Catastrophe (OFF) Fixes
  // ============================================================================
  const skeletalTobaSuite = 'Suite 63: Skeletal City & Toba';
  const tobaBible: StoryBible = {
    worldStyle: 'low-poly retro polygonal stylized 3d',
    styleFamily: 'stylized_3d',
    styleTag: 'low-poly retro polygonal stylized 3d',
    colorPalette: 'muted earth tones, grey, icy white',
    lighting: 'cold diffuse atmospheric haze',
    era: 'Prehistoric',
    locations: [
      {
        id: 'caldera',
        name: 'Toba Caldera',
        visualLock: 'jagged volcanic crater, dark stone, ash deposits',
        exteriorLock: 'jagged volcanic crater, dark stone, ash deposits',
      },
    ],
    cast: [
      {
        id: 'early_ancestors',
        name: 'Early Ancestors',
        role: 'Primitive human survivors',
        visualLock: '30-year-old lean humans, dark skin, hide loincloths, animal-hide loincloth',
        shortLock: '30-year-old humans, dark skin, hide loincloths, animal-hide loincloth',
        signature: ['animal-hide loincloth'],
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 63.1 Generic "human populations" must not inject phantom Emu Flock
  const enrichedTobaBible = ensureImpliedPropsAndLocationElements(tobaBible, [
    {
      index: 1,
      narratorLine: 'The supervolcanic eruption reduced human populations to a few thousand individuals.',
      estimatedSeconds: 4,
      beats: [],
    },
  ]);
  assert(
    !enrichedTobaBible.cast.some((c) => /emu/i.test(c.name) || c.id === 'emu_flock'),
    skeletalTobaSuite,
    '63.1 Prevents generic "human populations" from injecting Emu Flock into non-emu stories'
  );

  // 63.2 Sound sanitizer inflects groan/echo cleanly
  const strainFixed = sanitizeSoundWordsForImagePrompt('testing weight against the structural strain echoes through the iron bolts');
  const groanFixed = sanitizeSoundWordsForImagePrompt('as the bone arch groans under the stress');
  assert(
    strainFixed.includes('strain pulsing through') &&
      !strainFixed.includes('ripples subtly across suspended dust') &&
      groanFixed.includes('arch strains outward under'),
    skeletalTobaSuite,
    '63.2 Inflects "strain echoes" to "strain pulsing" and "arch groans" to "arch strains outward"'
  );

  // 63.3 Step 14 cleans dangling "emits a faint.", residual sound grammar, stray fragments, "aesthetics.", duped loincloth, and inline style dupe
  const healedSkeletalToba = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The eruption reshaped early human evolution.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'the creature wakes',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'caldera',
            view: 'exterior',
            lighting: 'muted sunlight',
            castIds: ['early_ancestors'],
            imagePrompt:
              'Medium Shot, high-angle, At Toba Caldera under muted sunlight, background center, of the frame, global view of The creature wakes as early ancestors watch. Massive eyelid retracts revealing a deep crimson iris that emits a faint. Testing strain ripples subtly across suspended dust through the iron bolts while the bone arch straining outward under stress. In this opening landscape. The floating interface occupies. Pressure of the eruption aesthetics. Stylized 3D low-poly retro aesthetic. Details: Early Ancestors: dark skin, hide loincloths, animal-hide loincloth. low-poly retro polygonal stylized 3d. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    tobaBible
  );
  const s63 = healedSkeletalToba[0].beats[0].imagePrompt;
  assert(
    !s63.includes('of the frame,') &&
      s63.includes('global view as the') &&
      s63.includes('emits a faint crimson glow.') &&
      s63.includes('strain pulsing through') &&
      s63.includes('arch strains outward under') &&
      !s63.includes('In this opening landscape.') &&
      s63.includes('The floating interface occupies the center.') &&
      s63.includes('of the eruption.') &&
      !s63.includes('eruption aesthetics.') &&
      !s63.includes('hide loincloths, animal-hide loincloth') &&
      s63.includes('animal-hide loincloths') &&
      !s63.includes('Stylized 3D low-poly retro aesthetic.'),
    skeletalTobaSuite,
    '63.3 Step 14 cleans Skeletal City & Toba residual fragments, dangling cutoff, aesthetics suffix, duped loincloth, and inline style dupe'
  );

  // ============================================================================
  // SUITE 64: Time Backward (ON) & Mandela Effect (OFF) Final Fixes
  // ============================================================================
  const timeMandelaSuite = 'Suite 64: Time Backward & Mandela';
  const timeMandelaBible: StoryBible = {
    worldStyle: 'low poly retro ps1 aesthetic',
    styleFamily: 'stylized_3d',
    styleTag: 'low poly retro ps1 aesthetic',
    colorPalette: 'grey, slate, brown, white, drab green',
    lighting: 'flat static ambient lighting',
    era: '20th Century Retro Digital',
    locations: [
      {
        id: 'library',
        name: 'Library Interior',
        visualLock: 'Tall wooden bookshelves and green study tables',
        interiorLock: 'Tall wooden bookshelves and green study tables',
      },
      {
        id: 'square',
        name: 'Public Square',
        visualLock: 'Large open plaza with paved stone ground',
        exteriorLock: 'Large open plaza with paved stone ground',
      },
      {
        id: 'plaza',
        name: 'Starting Line Plaza',
        visualLock: 'Expansive paved plaza with a single white line',
        exteriorLock: 'Expansive paved plaza with a single white line',
      },
      {
        id: 'park_bench',
        name: 'Park Bench',
        visualLock: 'Green wooden bench with gravel ground',
        exteriorLock: 'Green wooden bench with gravel ground',
      },
    ],
    cast: [],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 64.1 Sound sanitizer fixes "Visual echo", "echoed layers", "whispering words that sound like", "no breath or visible sound escapes", and "complete, and still stillness"
  const tmSound1 = sanitizeSoundWordsForImagePrompt('Visual echo of room layers across echoed layers.');
  const tmSound2 = sanitizeSoundWordsForImagePrompt(
    'whispering words that sound like reversed speech, no breath or visible sound escapes in complete, and still stillness.'
  );
  assert(
    !tmSound1.toLowerCase().includes('visual faint visual') &&
      tmSound1.toLowerCase().includes('faint visual imprint') &&
      tmSound1.includes('overlapping faint layers') &&
      tmSound2.includes('mouthing words that suggest') &&
      tmSound2.includes('nothing escapes') &&
      tmSound2.includes('complete stillness'),
    timeMandelaSuite,
    '64.1 Sound sanitizer eliminates double "Visual faint visual", "rippled softly layers", "words that stillness like", "visible stillness escapes", and "still stillness"'
  );

  // 64.2 Step 15 re-anchors outdoor rain puddles inside Library Interior, stabilizes bracketed mid-scene bounce-backs, and cleans prose/style dupes
  const healedTimeMandela = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Raindrops rise from puddles to fuse with grey clouds.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'raindrops rise from puddles',
            estimatedSeconds: 2,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'library',
            view: 'interior',
            lighting: 'cold blue light',
            castIds: [],
            imagePrompt:
              'Close-Up, high-angle, Inside Library Interior under cold blue light, foreground left, foreground bottom, The 28-year-old male The Traveler wearing a drab green and green vest watches silver raindrops lift from dark puddles into the sky. Sharp, flat lighting. Details: Library Interior: Tall wooden bookshelves and green study tables. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'You stand alone at the starting line waiting for the universe.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'at the starting line',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            locationId: 'plaza',
            view: 'exterior',
            lighting: 'neutral light',
            castIds: [],
            imagePrompt:
              'Wide Shot, eye-level, At Starting Line Plaza under neutral light, midground center, Traveler stands on the white line. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'waiting for the universe',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'park_bench',
            view: 'exterior',
            lighting: 'neutral light',
            castIds: [],
            imagePrompt:
              'Medium Shot, eye-level, At Park Bench under neutral light, midground center, focused on The researcher watching Visual faint visual imprint layers floating in the air Golden afternoon light catches dust. Low poly retro style. Details: Park Bench: Green wooden bench with gravel ground. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'still waiting',
            estimatedSeconds: 2,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'plaza',
            view: 'exterior',
            lighting: 'neutral light',
            castIds: [],
            imagePrompt:
              'Close-Up, eye-level, At Starting Line Plaza under neutral light, foreground center, Traveler stands still. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 4,
            textSpan: 'move forward again',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            locationId: 'plaza',
            view: 'exterior',
            lighting: 'neutral light',
            castIds: [],
            imagePrompt:
              'Wide Shot, low-angle, At Starting Line Plaza under neutral light, midground right, Traveler remains still. low poly retro ps1 aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    timeMandelaBible
  );
  const s64b1 = healedTimeMandela[0].beats[0];
  const s64b2 = healedTimeMandela[1].beats[1];
  assert(
    s64b1.locationId === 'square' &&
      s64b1.view === 'exterior' &&
      s64b1.imagePrompt.includes('At Public Square under cold blue light') &&
      !s64b1.imagePrompt.includes('foreground bottom') &&
      s64b1.imagePrompt.includes('28-year-old male Traveler') &&
      s64b1.imagePrompt.includes('drab green vest') &&
      !s64b1.imagePrompt.includes('drab green and green vest') &&
      !s64b1.imagePrompt.includes('Sharp, flat lighting.') &&
      s64b2.locationId === 'plaza' &&
      s64b2.imagePrompt.includes('At Starting Line Plaza under neutral light') &&
      s64b2.imagePrompt.includes('focused on the researcher') &&
      s64b2.imagePrompt.includes('Faint visual imprint') &&
      s64b2.imagePrompt.includes('floating in the air. Golden afternoon light') &&
      !s64b2.imagePrompt.includes('Low poly retro style.'),
    timeMandelaSuite,
    '64.2 Step 15 moves rain puddles outdoors, stabilizes bracketed mid-scene bounce-backs, and cleans prose/style dupes'
  );

  // ============================================================================
  // SUITE 65: Kintsugi (OFF) & You Live In A House (ON) Easy Cleanup Fixes
  // ============================================================================
  const kintsugiHouseSuite = 'Suite 65: Kintsugi & House Cleanup';

  // 65.1 Negative-evidence list rewrite consumes full comma-separated tail and rewrites "without trying to hide it"
  const rewrittenList = rewriteNegativeEvidenceToPositive(
    'The walls stay intact, showing no signs of cracks, shifting, or structural decay.'
  );
  const rewrittenHide = rewriteNegativeEvidenceToPositive(
    'He inspects the gold seam without trying to hide it.'
  );
  assert(
    rewrittenList.includes('remaining completely still, uniform, and unchanged.') &&
      !rewrittenList.includes('shifting, or structural decay') &&
      rewrittenHide.includes('leaving it openly visible'),
    kintsugiHouseSuite,
    '65.1 Negative-evidence rewriter consumes comma-separated lists and rewrites "without trying to hide it"'
  );

  // 65.2 Auditor ignores body "under the light" / "under low warm light" when headers stay "under warm interior glow"
  const houseBible: StoryBible = {
    worldStyle: 'low poly retro ps1 aesthetics',
    styleFamily: 'stylized_3d',
    styleTag: 'low poly retro ps1 aesthetics',
    colorPalette: 'mahogany brown, beige, slate grey, brass gold',
    lighting: 'warm interior glow',
    era: 'Contemporary Retro',
    locations: [
      {
        id: 'hallway',
        name: 'House Hallway',
        locationType: 'interior',
        visualLock: 'narrow residential corridor, dark mahogany doors, beige wallpaper',
        interiorLock: 'narrow residential corridor, dark mahogany doors, beige wallpaper',
      },
    ],
    cast: [
      {
        id: 'resident',
        name: 'The Resident',
        role: 'protagonist',
        visualLock: '30-year-old person, pale skin, short brown hair, grey wool sweater',
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const houseLightingScenes: Scene[] = [
    {
      index: 3,
      narratorLine: 'The pantry replaces the bed.',
      estimatedSeconds: 4,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'empty room',
          estimatedSeconds: 2,
          shotType: 'Wide Shot',
          cameraAngle: 'eye-level',
          locationId: 'hallway',
          view: 'interior',
          lighting: 'warm interior glow',
          castIds: ['resident'],
          imagePrompt:
            'Wide Shot, eye-level, Inside House Hallway under warm interior glow, midground left, The resident stands under low warm light looking forward. Details: The Resident: 30-year-old person, pale skin, short brown hair, grey wool sweater. House Hallway: narrow residential corridor, dark mahogany doors, beige wallpaper. low poly retro ps1 aesthetics. Vertical 9:16 portrait composition. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'pantry nail',
          estimatedSeconds: 2,
          shotType: 'Extreme Close-Up',
          cameraAngle: 'eye-level',
          locationId: 'hallway',
          view: 'interior',
          lighting: 'warm interior glow',
          castIds: [],
          imagePrompt:
            'Extreme Close-Up, eye-level, Inside House Hallway under warm interior glow, foreground center, A brass shelf nail glints under the light along weathered oak boards. Details: House Hallway: narrow residential corridor, dark mahogany doors, beige wallpaper. low poly retro ps1 aesthetics. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const houseLightIssues = validateContinuityAndLedger(houseLightingScenes, houseBible, 'image');
  assert(
    !houseLightIssues.some((i) => i.code === 'scene_lighting_flip'),
    kintsugiHouseSuite,
    '65.2 Lighting auditor reads prompt header only and avoids false-positive "the" / "low warm" flips'
  );

  // 65.3 Step 16 fixes At <Interior>, strips cast leak from empty hallway Details, and cleans prose/style blemishes
  const healedKintsugiHouse = healCompiledScenesDeterministically(
    [
      {
        index: 4,
        narratorLine: 'The hallway stretches cleanly ahead.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'knob and handle',
            estimatedSeconds: 2,
            shotType: 'Wide Establishing',
            cameraAngle: 'high-angle',
            locationId: 'hallway',
            view: 'exterior',
            lighting: 'warm interior glow',
            castIds: ['resident'],
            imagePrompt:
              'Wide Establishing, high-angle, At House Hallway under warm interior glow, midground center, looking down the corridor lined with uniform mahogany doors and brass knobs. Remaining completely still, uniform, and unchanged, shifting, or structural decay. A collection of coats hangs shadows. Details: The Resident: 30-year-old person, pale skin, short brown hair, grey wool sweater. House Hallway: narrow residential corridor, dark mahogany doors, beige wallpaper. low poly retro ps1 aesthetics. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'towel and face',
            estimatedSeconds: 2,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'hallway',
            view: 'interior',
            lighting: 'warm interior glow',
            castIds: ['resident'],
            imagePrompt:
              "Close-Up, high-angle, Inside House Hallway under warm interior glow, foreground center, Warm light illuminates the towel texture and The Resident's face where the bedroom should exist today. Details: The Resident: 30-year-old person, pale skin, short brown hair, grey wool sweater. low poly retro ps1 aesthetics. Vertical 9:16 portrait composition. --ar 9:16",
          },
          {
            beatIndex: 3,
            textSpan: 'kintsugi ceramic',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'hallway',
            view: 'interior',
            lighting: 'warm interior glow',
            castIds: [],
            imagePrompt:
              'Extreme Close-Up, high-angle, Inside House Hallway under warm interior glow, foreground left, position, Extreme focusing on the intersection of gold and matte Bright warm light catches the bowl, which sits stationary on the workbench, its surface rotating slightly, Shimmering gold fissure catching overhead light. Retro 3D, pixelated texture, jittery vertex geometry. Low poly 3D, pixelated texture, retro aesthetic. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    houseBible
  );
  const s65b1 = healedKintsugiHouse[0].beats[0];
  const s65b2 = healedKintsugiHouse[0].beats[1];
  const s65b3 = healedKintsugiHouse[0].beats[2];
  assert(
    s65b1.view === 'interior' &&
      s65b1.imagePrompt.includes('Inside House Hallway under warm interior glow') &&
      !s65b1.imagePrompt.includes('The Resident:') &&
      !(s65b1.castIds || []).includes('resident') &&
      !s65b1.imagePrompt.includes('shifting, or structural decay') &&
      s65b1.imagePrompt.includes('hangs in shadow') &&
      s65b2.imagePrompt.includes("and the Resident's face") &&
      s65b2.imagePrompt.includes('should exist.') &&
      !s65b3.imagePrompt.includes(', position,') &&
      s65b3.imagePrompt.includes('foreground left, extreme focus on') &&
      s65b3.imagePrompt.includes('gold and matte clay. Bright') &&
      s65b3.imagePrompt.includes('rests on the workbench, angled slightly. Shimmering') &&
      !s65b3.imagePrompt.includes('Retro 3D, pixelated texture, jittery vertex geometry.'),
    kintsugiHouseSuite,
    '65.3 Step 16 fixes At <Interior>, strips empty-shot cast leaks, and cleans residual prose/style blemishes'
  );

  // ============================================================================
  // SUITE 66: What-If Shadows (ON) & Fermi Paradox (OFF) Cleanup
  // ============================================================================
  const shadowsFermiSuite = 'Suite 66: Shadows & Fermi Cleanup';

  // 66.1 lockSanitizers replaces meta location lock "Thematic/Metaphorical" with detailLock / woodland fallback
  const rawFermiBible: StoryBible = {
    worldStyle: 'low-poly pixelated 3D retro rendering',
    styleFamily: 'stylized_3d',
    styleTag: 'low-poly pixelated 3D retro rendering',
    colorPalette: 'deep space purple, midnight blue, cyan neon, warm orange',
    lighting: 'sharp hard light source',
    era: 'Future cosmological inquiry era',
    locations: [
      {
        id: 'dark_forest',
        name: 'Dark Forest',
        locationType: 'exterior',
        visualLock: 'Thematic/Metaphorical',
        exteriorLock: 'Thematic/Metaphorical',
        detailLock: 'Dense shadowed woodland',
      },
      {
        id: 'cosmos_void',
        name: 'Cosmos Void',
        locationType: 'exterior',
        visualLock: 'Dark space with pixel stars',
        exteriorLock: 'Dark space with pixel stars',
      },
    ],
    cast: [],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const enrichedFermi = ensureImpliedPropsAndLocationElements(rawFermiBible, [
    {
      index: 1,
      narratorLine: 'The Fermi Paradox presents a stark incongruity.',
      estimatedSeconds: 4,
      beats: [],
    },
  ]);
  const sanitizedDarkForest = enrichedFermi.locations.find((l) => l.id === 'dark_forest');
  assert(
    Boolean(sanitizedDarkForest) &&
      !String(sanitizedDarkForest?.visualLock).toLowerCase().includes('thematic') &&
      !String(sanitizedDarkForest?.exteriorLock).toLowerCase().includes('thematic') &&
      String(sanitizedDarkForest?.visualLock).toLowerCase().includes('dense shadowed woodland'),
    shadowsFermiSuite,
    '66.1 Replaces meta location lock "Thematic/Metaphorical" with concrete detailLock'
  );

  // 66.2 continuityAuditor skips concept/theory keyActors ("Fermi", "Paradox", "Rare") when not declared cast
  const fermiKeyActorScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'The Fermi Paradox and the Rare Earth hypothesis confront the Great Silence.',
      estimatedSeconds: 4,
      keyActors: ['Fermi', 'Paradox', 'Rare'],
      beats: [
        {
          beatIndex: 1,
          textSpan: 'the fermi paradox',
          estimatedSeconds: 2,
          shotType: 'Wide Establishing',
          cameraAngle: 'eye-level',
          locationId: 'cosmos_void',
          view: 'exterior',
          lighting: 'cold blue light',
          castIds: [],
          imagePrompt:
            'Wide Establishing, eye-level, At Cosmos Void under cold blue light, midground center, A pixelated star map hangs suspended in deep space. Details: Cosmos Void: Dark space with pixel stars. low-poly pixelated 3D retro rendering. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    },
  ];
  const fermiKeyActorIssues = validateContinuityAndLedger(fermiKeyActorScenes, enrichedFermi, 'image');
  assert(
    !fermiKeyActorIssues.some((i) => i.code === 'missing_verb_payoff' && /keyActors/i.test(i.message)),
    shadowsFermiSuite,
    '66.2 Skips concept/theory keyActors ("Fermi", "Paradox", "Rare") that are not declared cast members'
  );

  // 66.3 Step 17 heals meta lock, curtain-at-crosswalk, calm state contradictions, boot-crop state leaks, and prose/style glitches
  const shadowsBible: StoryBible = {
    worldStyle: 'low-poly 3D retro stylized graphics',
    styleFamily: 'stylized_3d',
    styleTag: 'low-poly 3D retro stylized graphics',
    colorPalette: 'grey, brown, bright blue, deep black, golden yellow',
    lighting: 'hard sharp-edged sunlight shadows',
    era: 'Contemporary',
    locations: [
      {
        id: 'crosswalk',
        name: 'City Sunset Crosswalk',
        locationType: 'exterior',
        visualLock: 'Striped crosswalk on wide asphalt street',
        exteriorLock: 'Striped crosswalk on wide asphalt street',
      },
      {
        id: 'apartment',
        name: 'Cozy Apartment',
        locationType: 'interior',
        visualLock: 'Room with wooden floors and desk',
        interiorLock: 'Room with wooden floors and desk',
      },
      {
        id: 'dark_forest',
        name: 'Dark Forest',
        locationType: 'exterior',
        visualLock: 'Thematic/Metaphorical',
        detailLock: 'Dense shadowed woodland',
      },
    ],
    cast: [
      {
        id: 'observer',
        name: 'The Observer',
        role: 'protagonist',
        visualLock: '30-year-old male, pale skin, brown hair, blue sweater',
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const healedShadowsFermi = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'What if shadows had weight?',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'empty room',
            estimatedSeconds: 2,
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            locationId: 'apartment',
            view: 'interior',
            lighting: 'cool white light',
            castIds: [],
            imagePrompt:
              'Wide Establishing, eye-level, Inside Cozy Apartment under cool white light, background center. The camera sits, of the empty, sunlit room. A heavy dark presence anchors to the of the floorboards. The silhouette begins to elongated inside the City Public Plaza, Dense matte black shadow mass rests quietly. low-poly 3D retro stylized graphics. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'drawing curtains',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'crosswalk',
            view: 'exterior',
            lighting: 'golden light',
            castIds: ['observer'],
            imagePrompt:
              'Extreme Close-Up, eye-level, At City Sunset Crosswalk under golden light, foreground left, Pale fingers grip the heavy brown curtains, drawing them shut tightly as he seals his safe space. The Observer with strained face. Details: The Observer: Scuffed tan leather boots with worn rubber soles, forward posture, strained face. City Sunset Crosswalk: Striped crosswalk on wide asphalt street. low-poly 3D retro stylized graphics. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'He relaxes indoors while cosmic charts glow.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'calm inside',
            estimatedSeconds: 2,
            shotType: 'Wide Establishing',
            cameraAngle: 'low-angle',
            locationId: 'apartment',
            view: 'interior',
            lighting: 'dim grey light',
            castIds: ['observer'],
            imagePrompt:
              'Wide Establishing, low-angle, Inside Cozy Apartment under dim grey light, midground center, He looks toward the window with a calm expression and total relaxed shoulders, with forward posture and with strained face. Details: Cozy Apartment: Room with wooden floors and desk. low-poly 3D retro stylized graphics. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'dark forest chart',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'overhead',
            locationId: 'dark_forest',
            view: 'exterior',
            lighting: 'dim grey light',
            castIds: [],
            imagePrompt:
              'Medium Shot, overhead, At Dark Forest under dim grey light, midground center, of frame, chart displays dense technologic activity rather than a literal forest of physical trees. Stylized low poly retro graphics, deep space purple background, sharp, jagged geometric edges. Details: Dark Forest: Thematic/Metaphorical. low-poly 3D retro stylized graphics. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    shadowsBible
  );

  const s66b1 = healedShadowsFermi[0].beats[0];
  const s66b2 = healedShadowsFermi[0].beats[1];
  const s66b3 = healedShadowsFermi[1].beats[0];
  const s66b4 = healedShadowsFermi[1].beats[1];
  assert(
    s66b1.imagePrompt.includes('The camera sits inside the empty, sunlit room.') &&
      s66b1.imagePrompt.includes('anchors to the surface of the floorboards.') &&
      s66b1.imagePrompt.includes('begins to elongate') &&
      s66b1.imagePrompt.includes('at the City Public Plaza. Dense matte black shadow mass') &&
      s66b2.locationId === 'apartment' &&
      s66b2.view === 'interior' &&
      s66b2.imagePrompt.includes('Inside Cozy Apartment under golden light') &&
      !s66b2.imagePrompt.includes('The Observer with strained face.') &&
      !s66b2.imagePrompt.includes('forward posture, strained face') &&
      s66b3.imagePrompt.includes('totally relaxed shoulders') &&
      !s66b3.imagePrompt.includes('with forward posture and with strained face') &&
      !s66b4.imagePrompt.includes(', of frame,') &&
      s66b4.imagePrompt.includes('technological activity in dense abstract geometric lines') &&
      !s66b4.imagePrompt.includes('Stylized low poly retro graphics') &&
      s66b4.imagePrompt.includes('Dark Forest: Dense shadowed woodland.'),
    shadowsFermiSuite,
    '66.3 Step 17 heals curtain-at-crosswalk, calm state contradiction, boot-crop state leak, meta lock, and prose/style glitches'
  );

  // ============================================================================
  // SUITE 67: Copy Clean Prompts & Generalized Structural Repair Checks
  // ============================================================================
  const cleanPromptsAndGenRepairSuite = 'Suite 67: Clean Prompts & Generalized Repair';

  // 67.1 buildCopyCleanPromptsText outputs raw prompt text only, one per line, without metadata or separators
  const cleanPromptSample: StoryGenerationResult = {
    totalDurationSeconds: 5,
    generationMode: 'image',
    styleProfile: {
      artStyle: 'cinematic film grain',
      colorPalette: 'slate blue, warm amber',
      lighting: 'soft overcast daylight',
      eraAndSetting: 'Contemporary',
    },
    characterSheet: {},
    locationSheet: {},
    scenes: [
      {
        index: 1,
        narratorLine: 'Rain falls across the quiet harbor.',
        estimatedSeconds: 2.5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Rain falls',
            estimatedSeconds: 1.2,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            imagePrompt: 'Wide Shot, eye-level, At Harbor Dock.\nRain hits wet planks.',
          },
          {
            beatIndex: 2,
            textSpan: 'quiet harbor',
            estimatedSeconds: 1.3,
            shotType: 'Close-Up',
            cameraAngle: 'low-angle',
            imagePrompt: 'Close-Up, low-angle, At Harbor Dock, Lantern glowing.',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Empty beat skipped.',
        estimatedSeconds: 2.5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Empty beat',
            estimatedSeconds: 2.5,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            imagePrompt: '   ',
          },
        ],
      },
    ],
  };
  const cleanOutput = buildCopyCleanPromptsText(cleanPromptSample);
  const cleanLines = cleanOutput.split('\n');
  assert(
    cleanLines.length === 2 &&
      cleanLines[0] === 'Wide Shot, eye-level, At Harbor Dock. Rain hits wet planks.' &&
      cleanLines[1] === 'Close-Up, low-angle, At Harbor Dock, Lantern glowing.' &&
      !cleanOutput.includes('[Scene') &&
      !cleanOutput.includes('Voiceover:') &&
      !cleanOutput.includes('Prompt:') &&
      !cleanOutput.includes('---'),
    cleanPromptsAndGenRepairSuite,
    '67.1 buildCopyCleanPromptsText outputs raw single-line prompts with no headers, voiceover, or separators'
  );

  // 67.2 Generalized repairEngine helpers catch unseen wording variations across style dupes, depth dupes, meta locks, splices, and modifiers
  const unseenBible: StoryBible = {
    worldStyle: 'hand-painted watercolor aesthetic, soft shading',
    styleFamily: 'illustration_2d',
    styleTag: 'hand-painted watercolor aesthetic, soft shading',
    colorPalette: 'ochre, slate blue, muted cream',
    lighting: 'warm dusk light',
    era: 'Early 1900s',
    locations: [
      {
        id: 'pier',
        name: 'Foggy Pier',
        locationType: 'exterior',
        visualLock: 'Placeholder/Unspecified',
        detailLock: 'Weathered timber planks and coiled mooring ropes',
      },
    ],
    cast: [
      {
        id: 'keeper',
        name: 'Lighthouse Keeper',
        role: 'protagonist',
        visualLock: '45-year-old male, navy coat',
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const healedUnseen = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The keeper waits on the foggy pier at dusk.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'waits on the foggy pier',
            estimatedSeconds: 4,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'pier',
            view: 'exterior',
            lighting: 'warm dusk light',
            castIds: ['keeper'],
            imagePrompt:
              'Medium Shot, eye-level, At Foggy Pier under warm dusk light, midground center, background edges, 45-year-old male The Keeper holds a bright red and red lantern with dark gloves and with wool scarf, Warm amber rays sweep across the planks. Hand-painted watercolor style, soft shading and pastel textures. Details: Lighthouse Keeper: Worn black leather shoes with scuffed soles, strained face. Foggy Pier: Placeholder/Unspecified. hand-painted watercolor aesthetic, soft shading. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    unseenBible
  )[0].beats[0].imagePrompt;
  assert(
    !healedUnseen.includes('background edges') &&
      healedUnseen.includes('45-year-old male Keeper') &&
      healedUnseen.includes('bright red lantern') &&
      !healedUnseen.includes('red and red') &&
      healedUnseen.includes('with dark gloves and wool scarf') &&
      !healedUnseen.includes('and with wool scarf') &&
      healedUnseen.includes('. Warm amber rays sweep across the planks.') &&
      !healedUnseen.includes('Hand-painted watercolor style, soft shading and pastel textures.') &&
      !healedUnseen.includes('scuffed soles, strained face') &&
      healedUnseen.includes('Foggy Pier: Weathered timber planks and coiled mooring ropes.'),
    cleanPromptsAndGenRepairSuite,
    '67.2 Generalized repair helpers fix unseen style dupes, depth dupes, meta locks, comma splices, modifier dupes, and shoe-crop face tags'
  );

  // ============================================================================
  // SUITE 68: 99% Push — 0-Call Dedup, Color Script, Concept Filter, Pre-Repair Holdback, Real vs Soft Split
  // ============================================================================
  const suite68 = 'Suite 68: Quality Fixes & Real vs Soft Split';

  // 68.1 0-call overlapping-sentence & shot-label echo deduplication in healCompiledScenesDeterministically (preserves Details: and styleTag)
  const dedupBible: StoryBible = {
    worldStyle: 'cinematic stylized 3d render, matte shaders',
    styleFamily: 'stylized_3d',
    styleTag: 'cinematic stylized 3d render, matte shaders',
    colorPalette: 'slate blue, warm tungsten amber',
    lighting: 'warm rim lighting',
    era: 'Present day',
    locations: [
      {
        id: 'desk',
        name: 'Repair Bench',
        locationType: 'interior',
        visualLock: 'Worn oak workbench with neat brass calipers and overhead pendant lamp',
      },
    ],
    cast: [
      {
        id: 'mira',
        name: 'Mira',
        role: 'protagonist',
        visualLock: '30-year-old woman, denim apron, rolled sleeves',
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const dedupPromptRaw =
    'Medium Shot, eye-level, Inside Repair Bench under warm rim lighting, midground center, Close-Up, eye-level, 30-year-old woman Mira turns a brass gear carefully with both hands. Mira turns a brass gear carefully with both hands under the lamp. Details: Mira: 30-year-old woman, denim apron, rolled sleeves. Repair Bench: Worn oak workbench with neat brass calipers and overhead pendant lamp. cinematic stylized 3d render, matte shaders. Vertical 9:16 portrait composition. --ar 9:16';
  const healedDedup = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Mira turns the brass gear under the warm lamp.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'turns the brass gear',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'desk',
            view: 'interior',
            lighting: 'warm rim lighting',
            castIds: ['mira'],
            imagePrompt: dedupPromptRaw,
          },
        ],
      },
    ],
    dedupBible
  )[0].beats[0].imagePrompt;
  const dedupMatches = healedDedup.match(/turns a brass gear carefully/gi) || [];
  assert(
    dedupMatches.length === 1 &&
      healedDedup.includes('Details: Mira: 30-year-old woman, denim apron, rolled sleeves.') &&
      healedDedup.includes('cinematic stylized 3d render, matte shaders') &&
      !/Close-Up,\s*eye-level/i.test(healedDedup.split('Details:')[0]),
    suite68,
    '68.1 healCompiledScenesDeterministically deduplicates overlapping action sentences and strips shot-label echo without touching Details or styleTag'
  );

  // 68.2 fillMissingColorScriptEntries fills gaps 1..N with forward carry and base fallback for missing Scene 1
  const filledColorScript = fillMissingColorScriptEntries(
    [
      {
        sceneIndex: 2,
        palette: 'indigo shadows and amber lantern glow',
        lightHue: 'amber',
        forbiddenHues: ['neon pink'],
      },
      {
        sceneIndex: 4,
        palette: 'pale silver dawn mist',
        lightHue: 'cool silver',
        forbiddenHues: [],
      },
    ],
    5,
    'muted teal and warm parchment',
    'soft overcast daylight'
  );
  assert(
    filledColorScript.length === 5 &&
      filledColorScript[0].sceneIndex === 1 &&
      filledColorScript[0].palette === 'muted teal and warm parchment' &&
      filledColorScript[0].lightHue === 'soft overcast daylight' &&
      filledColorScript[2].sceneIndex === 3 &&
      filledColorScript[2].palette === 'indigo shadows and amber lantern glow' &&
      filledColorScript[2].lightHue === 'amber' &&
      Boolean(filledColorScript[2].forbiddenHues?.includes('neon pink')) &&
      filledColorScript[4].sceneIndex === 5 &&
      filledColorScript[4].palette === 'pale silver dawn mist' &&
      filledColorScript[4].lightHue === 'cool silver',
    suite68,
    '68.2 fillMissingColorScriptEntries falls back to Bible base on Scene 1 and carries forward previous scene palette/lightHue/forbiddenHues'
  );

  // 68.3 extractSceneKeyActionAndActors filters out concept/theory titles while keeping concrete actors
  const conceptTest1 = extractSceneKeyActionAndActors(
    'The Fermi Paradox and Rare Earth explain why Mira studies Kintsugi pottery.'
  );
  const conceptTest2 = extractSceneKeyActionAndActors(
    'Dark Forest and Great Silence surround the Explorer at dusk.'
  );
  const allExtractedActors = [...conceptTest1.keyActors, ...conceptTest2.keyActors].join(' | ');
  assert(
    !/Fermi Paradox|Rare Earth|Kintsugi|Dark Forest|Great Silence/i.test(allExtractedActors) &&
      /\bMira\b/i.test(conceptTest1.keyActors.join(' ')) &&
      /\bExplorer\b/i.test(conceptTest2.keyActors.join(' ')),
    suite68,
    '68.3 extractSceneKeyActionAndActors filters concept/theory titles while retaining real actors'
  );

  // 68.4 selectPropLockForView + Step 18 hold back post-repair prop state until repair narration cue appears
  const bowlProp = {
    id: 'bowl',
    name: 'Ceramic Bowl',
    shortLock: 'repaired ceramic bowl joined with glowing gold lacquer seams',
    exteriorLock: 'repaired ceramic bowl joined with glowing gold lacquer seams',
    stateVariants: [
      { state: 'cracked', lock: 'cracked stoneware ceramic bowl split into bare jagged shards' },
      { state: 'repaired', lock: 'repaired ceramic bowl joined with glowing gold lacquer seams' },
    ],
  };
  const preLock = selectPropLockForView(bowlProp, 'detail', ['repaired'], 'Ceramic Bowl resting on table', {
    narrationSoFar: 'The cracked bowl sat untouched in silence for months.',
  });
  const postLock = selectPropLockForView(bowlProp, 'detail', ['repaired'], 'Ceramic Bowl resting on table', {
    narrationSoFar: 'Finally, she began repairing the bowl with gold lacquer.',
  });
  assert(
    Boolean(preLock && /cracked|jagged shards/i.test(preLock) && !/gold lacquer/i.test(preLock)) &&
      Boolean(postLock && /gold lacquer/i.test(postLock)),
    suite68,
    '68.4 selectPropLockForView holds back post-repair variant until narration introduces repair/lacquer cue'
  );

  const repairHoldbackBible: StoryBible = {
    ...dedupBible,
    props: [bowlProp],
  };
  const healedHoldback = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The ceramic bowl broke into pieces on the oak bench.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'bowl broke into pieces',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'desk',
            view: 'detail',
            lighting: 'warm rim lighting',
            imagePrompt:
              'Close-Up, high-angle, At Repair Bench under warm rim lighting, Ceramic Bowl sits on oak planks. Details: Ceramic Bowl: repaired ceramic bowl joined with glowing gold lacquer seams. Repair Bench: Worn oak workbench. cinematic stylized 3d render, matte shaders. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'She carefully mends and restores every edge with resin and gold lacquer.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'mends and restores every edge',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'desk',
            view: 'detail',
            lighting: 'warm rim lighting',
            imagePrompt:
              'Close-Up, high-angle, At Repair Bench under warm rim lighting, Ceramic Bowl gleams on oak planks. Details: Ceramic Bowl: repaired ceramic bowl joined with glowing gold lacquer seams. Repair Bench: Worn oak workbench. cinematic stylized 3d render, matte shaders. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    repairHoldbackBible
  );
  assert(
    !/gold lacquer/i.test(healedHoldback[0].beats[0].imagePrompt) &&
      /cracked|jagged shards/i.test(healedHoldback[0].beats[0].imagePrompt) &&
      /gold lacquer/i.test(healedHoldback[1].beats[0].imagePrompt),
    suite68,
    '68.5 Step 18 in healCompiledScenesDeterministically replaces leaked post-repair prop lock in pre-repair scenes only'
  );

  // 68.6 generateProductionMarkdown header counts real vs soft and splits ### Real Issues vs ### Soft Notes
  const splitMdSample: StoryGenerationResult = {
    title: 'Split Note Test',
    totalDurationSeconds: 6,
    generationMode: 'image',
    styleProfile: {
      artStyle: 'clean comic lineart',
      colorPalette: 'ochre and teal',
      lighting: 'soft daylight',
      eraAndSetting: 'Modern workshop',
    },
    characterSheet: {},
    locationSheet: {},
    scenes: [
      {
        index: 1,
        narratorLine: 'A short test scene with two flagged beats.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'first beat',
            estimatedSeconds: 3,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            flaggedIssue: 'Character coat color conflicts with Story Bible',
            imagePrompt: 'Wide Shot, eye-level, Workshop interior.',
          },
          {
            beatIndex: 2,
            textSpan: 'second beat',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            flaggedIssue: 'Minor note: action body under 20 words; consider adding gaze/facing direction.',
            imagePrompt: 'Close-Up, eye-level, Hands turn knob.',
          },
        ],
      },
    ],
  };
  const splitMd = generateProductionMarkdown(splitMdSample, 'short', 'TikTok');
  assert(
    splitMd.includes('- **Flagged Beats:** 2 (1 real, 1 soft)') &&
      splitMd.includes('### Real Issues') &&
      splitMd.includes('### Soft Notes') &&
      splitMd.indexOf('### Real Issues') < splitMd.indexOf('Scene 1 · Beat 1') &&
      splitMd.indexOf('### Soft Notes') < splitMd.indexOf('Scene 1 · Beat 2'),
    suite68,
    '68.6 generateProductionMarkdown reports real vs soft counts and separates ### Real Issues and ### Soft Notes'
  );

  // ============================================================================
  // SUITE 69: Low-Call ON Zero-Call Edge-Case Polish
  // ============================================================================
  const suite69 = 'Suite 69: Low-Call ON Edge-Case Polish';

  const suite69Bible: StoryBible = {
    worldStyle: 'clean 2d illustration, crisp ink lines',
    styleFamily: 'illustration_2d',
    styleTag: 'clean 2d illustration, crisp ink lines',
    colorPalette: 'slate gray, muted blue, soft cream',
    lighting: 'overcast window light',
    era: 'Present day',
    locations: [
      {
        id: 'room',
        name: 'Small Study',
        locationType: 'interior',
        visualLock: 'Compact wood-paneled study with desk lamp and bookshelves',
      },
    ],
    cast: [
      {
        id: 'leo',
        name: 'Leo',
        role: 'protagonist',
        visualLock: '28-year-old man, gray sweater',
      },
    ],
    props: [],
    paletteAccents: [{ element: 'brass badge', colors: 'golden' }],
    colorScript: [
      {
        sceneIndex: 1,
        palette: 'slate gray, muted blue',
        lightHue: 'cool daylight',
        forbiddenHues: ['crimson', 'golden'],
      },
    ],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  // 69.1 short_tail_sentence folding + 69.2 effect_level_exceeded softening + 69.3 color_script_conflict neutralization (exempting paletteAccents)
  const healed69 = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Leo pauses beside the desk while the lamp sits quietly.',
        estimatedSeconds: 4,
        effectLevel: 1,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'pauses beside the desk',
            estimatedSeconds: 4,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'room',
            view: 'interior',
            lighting: 'overcast window light',
            castIds: ['leo'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Small Study under overcast window light, midground center, Leo adjusts his golden brass badge under a crimson glare as the screen starts glitching and the glass shatters across the frame. Air ripples. Details: Leo: 28-year-old man, gray sweater. Small Study: Compact wood-paneled study with desk lamp and bookshelves. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    suite69Bible
  )[0].beats[0].imagePrompt;
  assert(
    !healed69.includes('Air ripples.') &&
      healed69.includes(', as air ripples.') &&
      !/\bglitching\b/i.test(healed69) &&
      !/\bshatters\b/i.test(healed69) &&
      !/\bcrimson\b/i.test(healed69.split('Details:')[0]) &&
      /\bgolden\b/i.test(healed69.split('Details:')[0]),
    suite69,
    '69.1-69.3 folds short tail sentence, softens subtle-scene glitch/shatter words, and neutralizes forbidden crimson while preserving golden paletteAccent'
  );

  // 69.4 repeated_sentence dedup when first sentence contains Inside/At <Location> header
  const healed69Dup = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Leo opens the ledger at the desk.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'opens the ledger',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'room',
            view: 'interior',
            lighting: 'warm desk lamp light',
            castIds: ['leo'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Small Study under warm desk lamp light, Leo opens the heavy ledger carefully across the wooden desk surface. Inside Small Study under warm desk lamp light, Leo opens the heavy ledger carefully across the wooden desk surface. Details: Leo: 28-year-old man, gray sweater. Small Study: Compact wood-paneled study with desk lamp and bookshelves. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    suite69Bible
  )[0].beats[0].imagePrompt;
  assert(
    (healed69Dup.match(/opens the heavy ledger carefully/gi) || []).length === 1 &&
      /^Medium Shot, eye-level, Inside Small Study under warm desk lamp light,/.test(healed69Dup),
    suite69,
    '69.4 deduplicates repeated action sentence that repeats the Inside/At location header while preserving the canonical header'
  );

  // ============================================================================
  // SUITE 70: overcast_light_conflict & outfit_or_identity_drift Polish
  // ============================================================================
  const suite70 = 'Suite 70: Overcast & Outfit Drift Polish';

  // 70.1 Interior overcast beat + mismatched opening header lighting healed deterministically
  const overcastBible: StoryBible = {
    worldStyle: 'clean 2d illustration, crisp ink lines',
    styleFamily: 'illustration_2d',
    styleTag: 'clean 2d illustration, crisp ink lines',
    colorPalette: 'warm cream, slate blue, amber',
    lighting: 'warm bakery light',
    era: 'Present day',
    locations: [
      {
        id: 'bakery',
        name: 'Corner Bakery',
        locationType: 'interior',
        visualLock: 'Warm tiled bakery counter with wooden bread shelves',
      },
      {
        id: 'ridge',
        name: 'Alpine Ridge',
        locationType: 'exterior',
        visualLock: 'Snow-swept rocky ridge line under dense fog',
      },
    ],
    cast: [
      {
        id: 'hiker',
        name: 'Nora',
        role: 'protagonist',
        visualLock: '32-year-old woman, yellow waterproof parka, wool scarf, muted grey sweater',
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };
  const healedOvercast = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Nora checks the folded receipt inside the bakery.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'checks the folded receipt',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'bakery',
            view: 'interior',
            lighting: 'overcast',
            castIds: ['hiker'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Corner Bakery under overcast light, midground center, Nora holds a receipt wearing a red waterproof parka and blue wool sweater. Details: Nora: 32-year-old woman, yellow waterproof parka, wool scarf, muted grey sweater. Corner Bakery: Warm tiled bakery counter with wooden bread shelves. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    overcastBible
  )[0].beats[0];
  assert(
    healedOvercast.lighting === 'soft diffused natural light' &&
      !/\bovercast\b/i.test(healedOvercast.imagePrompt) &&
      healedOvercast.imagePrompt.includes('soft diffused natural light') &&
      healedOvercast.imagePrompt.includes('yellow waterproof parka') &&
      healedOvercast.imagePrompt.includes('muted grey wool sweater') &&
      !/\bred waterproof parka\b/i.test(healedOvercast.imagePrompt) &&
      !/\bblue wool sweater\b/i.test(healedOvercast.imagePrompt),
    suite70,
    '70.1 heals interior overcast lighting conflict and corrects drifted parka & material-modified sweater colors'
  );

  // 70.2 Mixed overcast + amber light on exterior beat aligns with beat.lighting
  const healedMixedLight = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Nora raises her lantern across the snowy ridge.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'raises her lantern',
            estimatedSeconds: 3,
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            locationId: 'ridge',
            view: 'exterior',
            lighting: 'amber lantern light',
            castIds: ['hiker'],
            imagePrompt:
              'Wide Shot, low-angle, At Alpine Ridge under overcast light, midground left, Nora lifts a bright lamp casting amber glow across the snow. Details: Nora: 32-year-old woman, yellow waterproof parka, wool scarf, muted grey sweater. Alpine Ridge: Snow-swept rocky ridge line under dense fog. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    overcastBible
  )[0].beats[0];
  assert(
    !/\bovercast light\b/i.test(healedMixedLight.imagePrompt) &&
      healedMixedLight.imagePrompt.includes('At Alpine Ridge under amber lantern light'),
    suite70,
    '70.2 replaces conflicting overcast light in exterior header with beat.lighting amber lantern light'
  );

  // 70.3 Expanded garment guard leaves matching color families & grey/gray spellings untouched
  const familyResult = enforceGarmentColorConsistency(
    'Nora wears her dark gray wool sweater and olive-drab raincoat.',
    [
      {
        id: 'nora',
        name: 'Nora',
        role: 'protagonist',
        visualLock: '32-year-old woman, muted grey sweater, olive raincoat',
      },
    ]
  );
  assert(
    familyResult.includes('dark gray wool sweater') &&
      familyResult.includes('olive-drab raincoat'),
    suite70,
    '70.3 enforceGarmentColorConsistency preserves matching grey/gray and olive color families'
  );

  // ============================================================================
  // SUITE 71: Real Export Polish — Krusty Krab & Electric Creature Fixes
  // ============================================================================
  const suite71 = 'Suite 71: Real Export Polish';

  // 71.1 Space-insensitive, clause-scoped cast outfit-color guarding
  const multiCastResult = enforceGarmentColorConsistency(
    'Handsome Squidward in his blue shirt steps forward, facing Handsome SpongeBob who wears his blue shirt and red tie.',
    [
      {
        id: 'squidward',
        name: 'Handsome Squidward',
        role: 'supporting',
        visualLock: 'tall turquoise octopus man wearing a blue shirt',
      },
      {
        id: 'spongebob',
        name: 'Handsome Sponge Bob',
        role: 'protagonist',
        visualLock: 'square yellow sea sponge wearing a white shirt and red tie',
      },
    ]
  );
  assert(
    multiCastResult.includes('Handsome Squidward in his blue shirt') &&
      multiCastResult.includes('Handsome SpongeBob who wears his white shirt'),
    suite71,
    '71.1 space-insensitive clause-scoped garment guard keeps Squidward blue shirt and fixes SpongeBob to white shirt'
  );

  // 71.2 Furniture/surface "Inside" -> "At" without flipping room containers
  const realExportBible = {
    ...overcastBible,
    locations: [
      {
        id: 'dining_table',
        name: 'Dining Table',
        locationType: 'interior' as const,
        visualLock: 'Long wooden dining table lit by warm kitchen pendant',
      },
      {
        id: 'krusty_kitchen',
        name: 'Krusty Krab Kitchen',
        locationType: 'interior' as const,
        visualLock: 'Industrial galley kitchen with stainless steel grill counter',
      },
    ],
    cast: [
      {
        id: 'squidward',
        name: 'Handsome Squidward',
        role: 'supporting',
        visualLock: 'tall turquoise octopus man wearing a blue shirt',
      },
      {
        id: 'spongebob',
        name: 'Handsome Sponge Bob',
        role: 'protagonist',
        visualLock: 'square yellow sea sponge wearing a white shirt and red tie',
      },
    ],
  };
  const healedSurfaceAndRoom = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'Dinner sits ready on the table while the kitchen hums.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Dinner sits ready on the table',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'dining_table',
            view: 'interior',
            lighting: 'warm overhead lamp',
            castIds: [],
            imagePrompt:
              'Medium Shot, eye-level, Inside Dining Table under warm overhead lamp, midground center, warm soup bowls sit in a gentle glow while, Constant orange flame flickers in the hearth, releasing steam wisps that vibration faintly and faintly steadily drift upward. Details: Dining Table: Long wooden dining table lit by warm kitchen pendant. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'while the kitchen hums',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            locationId: 'krusty_kitchen',
            view: 'interior',
            lighting: 'warm overhead lamp',
            castIds: ['squidward'],
            imagePrompt:
              'Medium Shot, eye-level, Inside Krusty Krab Kitchen under warm overhead lamp, midground left, Handsome Squidward strikes a pose that, chiseled frame in crisp focus, Handsome Squidward faces left, Handsome Squidward holds a gleaming spatula. Details: Handsome Squidward: tall turquoise octopus man wearing a blue shirt. Krusty Krab Kitchen: Industrial galley kitchen with stainless steel grill counter. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    realExportBible
  )[0];
  assert(
    healedSurfaceAndRoom.beats[0].imagePrompt.includes('At Dining Table') &&
      !healedSurfaceAndRoom.beats[0].imagePrompt.includes('Inside Dining Table') &&
      healedSurfaceAndRoom.beats[1].imagePrompt.includes('Inside Krusty Krab Kitchen'),
    suite71,
    '71.2 converts Inside Dining Table to At Dining Table while preserving Inside Krusty Krab Kitchen'
  );

  // 71.3 Prose/grammar cleanup & positive gaze phrasing
  const b0 = healedSurfaceAndRoom.beats[0].imagePrompt;
  const b1 = healedSurfaceAndRoom.beats[1].imagePrompt;
  const positiveGaze = rewriteNegativeEvidenceToPositive(
    'He turns slowly without breaking the intense gaze.'
  );
  assert(
    b0.includes('glow. Constant orange flame') &&
      b0.includes('that vibrate faintly') &&
      !b0.includes('faintly steadily') &&
      b1.includes('pose, chiseled frame') &&
      b1.includes('Handsome Squidward faces left, and holds') &&
      positiveGaze.includes('holding the intense gaze locked'),
    suite71,
    '71.3 cleans comma splices, pose that comma, vibration grammar, faint doubling, repeated subject, and gaze phrasing'
  );

  // 71.4 Exempt natural fire/flame orange hues from palette_out_of_bounds
  const flameAuditBible = {
    ...realExportBible,
    colorPalette: 'cool slate blue, pale cream, charcoal grey',
    paletteAccents: [],
    props: [],
  };
  const flameIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'The stove simmers low over a steady flame.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The stove simmers low',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'krusty_kitchen',
            view: 'interior',
            lighting: 'warm stove light',
            castIds: [],
            imagePrompt:
              'Close-Up, eye-level, Inside Krusty Krab Kitchen under warm stove light, Low orange flame licks beneath a cast-iron skillet resting on a stainless grate, while warm orange embers glow inside the hearth and orange fire dances quietly. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    flameAuditBible
  );
  const orangePaletteIssues = flameIssues.filter(
    (iss) => iss.code === 'palette_out_of_bounds' && /orange/i.test(iss.message)
  );
  assert(
    orangePaletteIssues.length === 0,
    suite71,
    '71.4 exempts natural orange flame/fire/embers/hearth phrases from palette_out_of_bounds'
  );

  // ============================================================================
  // SUITE 72: Preparing a Phoenix & Medieval Scriptorium Fixes
  // ============================================================================
  const suite72 = 'Suite 72: Phoenix & Medieval Polish';

  // 72.1 Phrasal verb "billows out." must NOT be flagged as broken/cut-off
  assert(
    !isSentenceBrokenOrCutoff(
      'Wide Shot, over-the-shoulder, At Nitrogen Freezer Bay under pale blue light, midground left, looking down into the open vat as white mist billows out.'
    ),
    suite72,
    '72.1 isSentenceBrokenOrCutoff accepts phrasal verbs ending in out like billows out'
  );

  // 72.2 Bare trailing ", light" stripped from location locks
  assert(
    stripLightingFromLocationLock('Black slate counter, light') === 'Black slate counter' ||
      stripLightingFromLocationLock('Black slate counter, light') === 'Black slate counter.',
    suite72,
    '72.2 stripLightingFromLocationLock removes bare trailing ", light" fragment'
  );

  // 72.3 Interior exteriorLock leak swap (Medieval Scriptorium) + false wardrobe_drift suppression
  const medievalBible = {
    ...overcastBible,
    locations: [
      {
        id: 'scriptorium',
        name: 'Medieval Scriptorium',
        locationType: 'interior' as const,
        visualLock: 'stone masonry walls, arched ceiling, wooden desks',
        exteriorLock: 'stone architecture, arched windows',
        interiorLock: 'stone walls, wooden desks',
      },
    ],
    cast: [
      {
        id: 'monk_a',
        name: 'Monk A',
        role: 'protagonist',
        visualLock: '40-year-old male, pale skin, short brown tonsure hair, coarse brown wool robe',
      },
    ],
  };
  const healedMedieval = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The scribe grinds oak galls inside the scriptorium.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The scribe sets down his quill',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'high-angle',
            locationId: 'scriptorium',
            view: 'interior',
            lighting: 'soft white daylight',
            castIds: ['monk_a'],
            imagePrompt:
              'Wide Shot, high-angle, Inside Medieval Scriptorium under soft white daylight, midground left, Monk A sits wearing his brown robe beside the open ink well. Details: Monk A: 40-year-old male, pale skin. Medieval Scriptorium: stone architecture, arched windows. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'grinds oak galls',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'scriptorium',
            view: 'interior',
            lighting: 'soft white daylight',
            castIds: ['monk_a'],
            imagePrompt:
              'Medium Shot, high-angle, Inside Medieval Scriptorium under soft white daylight, foreground center, Monk, a 40-year-old male with pale skin wearing a brown wool robe, grinds oak galls inside a ceramic mortar. Details: Monk A: 40-year-old male, pale skin. Medieval Scriptorium: stone walls, wooden desks. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    medievalBible
  );
  assert(
    healedMedieval[0].beats[0].imagePrompt.includes('Medieval Scriptorium: stone walls, wooden desks') &&
      !healedMedieval[0].beats[0].imagePrompt.includes('stone architecture, arched windows'),
    suite72,
    '72.3a swaps leaked exteriorLock back to interiorLock on Inside Medieval Scriptorium beats'
  );
  const medievalGraph = buildSceneStateGraph({
    bible: medievalBible,
    scenes: healedMedieval,
  } as any);
  const monkWardrobeWarns = medievalGraph.anomalies.filter(
    (a) => a.code === 'wardrobe_drift'
  );
  assert(
    monkWardrobeWarns.length === 0,
    suite72,
    '72.3b suppresses false wardrobe_drift when prompt uses bare stem "Monk," with "brown wool robe"'
  );

  // 72.4 Content-grounded whiplash re-anchor, bare light tail strip in Details, comma splices, double-color glow, and without disturbing rewrite
  const phoenixBible = {
    ...overcastBible,
    locations: [
      {
        id: 'surgical_counter',
        name: 'Surgical Kitchen Counter',
        locationType: 'interior' as const,
        visualLock: 'Deep black slate counter, bright white task light, metal instrument trays',
        interiorLock: 'Black slate counter, metal instrument trays',
      },
      {
        id: 'dining_room',
        name: 'Dining Room',
        locationType: 'interior' as const,
        visualLock: 'Mahogany table, velvet chairs, crystal glassware',
        interiorLock: 'Mahogany table, velvet chairs',
      },
    ],
    cast: [
      {
        id: 'chef',
        name: 'The Chef',
        role: 'protagonist',
        visualLock: '45-year-old male, fair skin, short grey hair, white chef coat',
      },
    ],
  };
  const healedPhoenix = healCompiledScenesDeterministically(
    [
      {
        index: 3,
        narratorLine: 'Working with obsidian blades, one carefully excises the primary feathers.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Working with obsidian blades',
            estimatedSeconds: 2,
            shotType: 'Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'dining_room',
            view: 'interior',
            lighting: 'stark white light',
            castIds: ['chef'],
            imagePrompt:
              'Close-Up, high-angle, Inside Dining Room under stark white light, foreground left, hands steady over the dark slate counter, The Chef grips the blade without disturbing the fragile marrow, the core emits a pale blue soft orange light. Details: The Chef: 45-year-old male, fair skin. Dining Room: Mahogany table, velvet chairs. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'carefully excise',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'low-angle',
            locationId: 'surgical_counter',
            view: 'interior',
            lighting: 'stark white light',
            castIds: ['chef'],
            imagePrompt:
              'Wide Shot, low-angle, Inside Surgical Kitchen Counter under stark white light, midground center, standing toward the phoenix carcass, He presses the blade into the wing while tools gleam, Inside the surgical station sparks rest quietly. Details: The Chef: 45-year-old male, fair skin. Surgical Kitchen Counter: Black slate counter, light. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'contains the spark',
            estimatedSeconds: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'dining_room',
            view: 'interior',
            lighting: 'stark white light',
            castIds: ['chef'],
            imagePrompt:
              'Medium Shot, high-angle, Inside Dining Room under stark white light, foreground left, holding a frosted feather, The Chef seals the glowing spark into a clear glass vial. Details: The Chef: 45-year-old male, fair skin. Dining Room: Mahogany table, velvet chairs. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 4,
            textSpan: 'incinerate the kitchen',
            estimatedSeconds: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            locationId: 'dining_room',
            view: 'interior',
            lighting: 'stark white light',
            castIds: ['chef'],
            imagePrompt:
              'Wide Shot, eye-level, Inside Dining Room under stark white light, foreground left, stepping back inside the darkened kitchen walls beside the surgical station. Details: The Chef: 45-year-old male, fair skin. Dining Room: Mahogany table, velvet chairs. clean 2d illustration, crisp ink lines. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    phoenixBible
  )[0];
  const ph0 = healedPhoenix.beats[0].imagePrompt;
  const ph1 = healedPhoenix.beats[1].imagePrompt;
  const ph2 = healedPhoenix.beats[2].imagePrompt;
  const ph3 = healedPhoenix.beats[3].imagePrompt;
  assert(
    healedPhoenix.beats[0].locationId === 'surgical_counter' &&
      healedPhoenix.beats[2].locationId === 'surgical_counter' &&
      healedPhoenix.beats[3].locationId === 'surgical_counter' &&
      !ph0.includes('Inside Dining Room') &&
      !ph2.includes('Inside Dining Room') &&
      !ph3.includes('Inside Dining Room'),
    suite72,
    '72.4a re-anchors mislabeled Dining Room beats (including sandwiched bridge beat) back to Surgical Kitchen Counter'
  );
  assert(
    !ph1.includes('Black slate counter, light') &&
      ph1.includes('Black slate counter') &&
      ph0.includes('staying completely clear of the fragile marrow') &&
      ph0.includes('pale blue and soft orange light') &&
      ph1.includes('carcass. He presses') &&
      ph1.includes('gleam. Inside the surgical station') &&
      ph2.includes('feather. The Chef'),
    suite72,
    '72.4b strips trailing ", light", rewrites "without disturbing", normalizes double-color glow, and splits ", He/Inside/The" comma splices'
  );

  // ============================================================================
  // SUITE 73: REAL-WORLD EXPORT REGRESSIONS (GLASS BOTTLE, TREBUCHET, HEADPHONES)
  // ============================================================================
  const suite73 = 'Suite 73: Real-World Export Regressions';

  // 73.1 Measurement units (Fahrenheit/Celsius/Watts) never trigger keyActors
  const tempKeyResult = extractSceneKeyActionAndActors('A thermometer climbs past three thousand degrees Fahrenheit inside the furnace.');
  assert(
    !tempKeyResult.keyActors.some((a) => /^(?:Fahrenheit|Celsius|Watts|Volts)$/i.test(a)),
    suite73,
    '73.1 ignores measurement/temperature proper nouns like Fahrenheit in keyActors extraction'
  );

  // 73.2 Unapproved red gauge marker + prose glitches + leaked metadata tails + inline angle contradictions
  const glassAndTrebuchetBible: StoryBible = {
    worldStyle: 'low-poly 3D retro render',
    styleTag: 'low-poly 3D retro render',
    era: 'Medieval siege / modern foundry',
    colorPalette: 'burnt orange, slate grey, charcoal, bright yellow, translucent glass',
    lighting: 'natural daylight',
    styleFamily: 'stylized_3d',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    colorScript: [
      {
        sceneIndex: 1,
        palette: 'burnt orange, slate grey, bright yellow',
        lightHue: 'warm yellow',
        forbiddenHues: ['purple'],
      },
    ],
    cast: [
      {
        id: 'med_eng',
        name: 'Medieval Engineers',
        role: 'engineers',
        visualLock: '45-year-old male, tan skin, brown hair, thick eyebrows, coarse brown tunic',
        shortLock: '45-year-old male, tan skin, coarse brown tunic',
      },
      {
        id: 'siege_crew',
        name: 'Siege Crew',
        role: 'crew',
        visualLock: '30-year-old male, tan skin, short black hair, sleeveless grey tunic',
        shortLock: 'Tan skin, grey tunic',
      },
    ],
    props: [
      {
        id: 'automated_arm',
        name: 'Automated Arm',
        shortLock: 'articulated mechanical steel limb, yellow stripes, claw gripper',
        detailLock: 'articulated mechanical steel arm, bright yellow safety stripes, steel claw gripper',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'foundry',
        name: 'Industrial Glass Foundry',
        locationType: 'interior' as const,
        visualLock: 'spacious factory interior with exposed steel rafters',
        interiorLock: 'spacious factory interior with exposed steel rafters',
      },
      {
        id: 'carriage',
        name: 'Subway Carriage',
        locationType: 'interior' as const,
        visualLock: 'Molded seats, grab handles, doors',
        interiorLock: 'Molded seats, grab handles, doors',
        fixedElements: ['Molded seats', 'grab handles', 'doors'],
      },
    ],
  };

  const healedRegressions = healCompiledScenesDeterministically(
    [
      {
        index: 1,
        narratorLine: 'The furnace heats to three thousand degrees.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'hits the marker',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'foundry',
            view: 'interior',
            lighting: 'warm yellow glow',
            imagePrompt:
              'Extreme Close-Up, high-angle, Inside Industrial Glass Foundry under warm yellow glow, foreground center, focused on the thermal gauge. The gauge needle hits the red marker precisely, while the bottle stands rigid, immobile factory machinery nearby. The edge of the belt appears worn, brief existence. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'siege crew grips winch',
            estimatedSeconds: 2,
            shotType: 'Extreme Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'carriage',
            view: 'interior',
            lighting: 'cool fluorescent light',
            castIds: ['med_eng', 'siege_crew'],
            imagePrompt:
              'Extreme Close-Up, eye-level, Inside Subway Carriage under cool fluorescent light, foreground center, One crew member in a coarse brown tunic grips the lever tightly, Low-angle focus on the iron bolt impact while flickering light hits the wall, elongated shadows onto the dirt. Subway Carriage, interior, cool fluorescent. Details: Siege Crew: Tan skin, grey tunic. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    glassAndTrebuchetBible
  )[0];
  const regP0 = healedRegressions.beats[0].imagePrompt;
  const regP1 = healedRegressions.beats[1].imagePrompt;
  assert(
    regP0.includes('orange marker') &&
      !regP0.includes('red marker') &&
      regP0.includes('rigid beside immobile factory machinery') &&
      !regP0.includes('brief existence') &&
      regP1.includes('coarse grey tunic') &&
      !regP1.includes('Low-angle focus') &&
      regP1.includes('casting elongated shadows onto') &&
      !regP1.includes('Subway Carriage, interior, cool fluorescent'),
    suite73,
    '73.2 aligns red gauge marker to palette hue, fixes prose/angle glitches, recolors Details-scoped crew tunic, and strips leaked location metadata tail'
  );

  // 73.3 Continuity Auditor exemptions: prop lock preview, formation anticipation, sequential payload debut, magenta with soft pink palette, bench with Molded seats
  const regAuditBible: StoryBible = {
    ...glassAndTrebuchetBible,
    colorPalette: 'cool dark grey, muted silver, soft pink, soft cyan, warm orange',
    colorScript: [
      { sceneIndex: 1, palette: 'burnt orange, slate grey', lightHue: 'neutral white', forbiddenHues: [] },
      { sceneIndex: 2, palette: 'cool dark grey, soft pink, soft cyan', lightHue: 'cool fluorescent', forbiddenHues: [] },
    ],
    props: [
      ...glassAndTrebuchetBible.props!,
      {
        id: 'glass_bottle',
        name: 'Glass Bottle',
        shortLock: 'hollow cylindrical transparent glass, tapered neck, flat base',
        firstSceneIndex: 1,
      },
      {
        id: 'apology_icon',
        name: 'Apology Icon',
        shortLock: 'Small wireframe cube, image of an older woman silhouette',
        detailLock: 'Glowing soft-pink wireframe square, silhouette of an older woman',
        firstSceneIndex: 2,
      },
      {
        id: 'pitch_pot',
        name: 'Pitch Pot',
        shortLock: 'Charcoal round clay container, cracked earthenware rim',
        firstSceneIndex: 2,
      },
    ],
  };
  const regAuditIssues = validateContinuityAndLedger(
    [
      {
        index: 1,
        narratorLine: 'Compressed air shapes the molten glass into a bottle before an arm grabs it.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'compressed air expands molten glass',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            locationId: 'foundry',
            view: 'interior',
            lighting: 'neutral white light',
            imagePrompt:
              'Medium Shot, low-angle, Inside Industrial Glass Foundry under neutral white light, midground right, Compressed air forces viscous molten glass to expand rapidly against the inner contours of the mold under bright overhead industrial lamps while facing the metal frame. Details: Industrial Glass Foundry: spacious factory interior with exposed steel rafters. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2,
          },
          {
            beatIndex: 2,
            textSpan: 'taking its glass bottle shape',
            shotType: 'Close-Up',
            cameraAngle: 'eye-level',
            locationId: 'foundry',
            view: 'interior',
            lighting: 'neutral white light',
            visibleIds: ['glass_bottle'],
            imagePrompt:
              'Close-Up, eye-level, Inside Industrial Glass Foundry under neutral white light, foreground center, The viscous glass conforms strictly to the interior walls, taking on the specific tapered neck and hollow cylindrical shape of a finished glass bottle under cool overhead industrial lights. Details: Glass Bottle: hollow cylindrical transparent glass, tapered neck, flat base. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2,
          },
          {
            beatIndex: 3,
            textSpan: 'automated arm reaches',
            shotType: 'Extreme Close-Up',
            cameraAngle: 'high-angle',
            locationId: 'foundry',
            view: 'interior',
            lighting: 'neutral white light',
            visibleIds: ['glass_bottle'],
            imagePrompt:
              'Extreme Close-Up, high-angle, Inside Industrial Glass Foundry under neutral white light, foreground left, An articulated mechanical steel arm with bright yellow stripes extends its claw gripper steadily toward the cooled bottle under cool overhead lights. Details: Glass Bottle: hollow cylindrical transparent glass, tapered neck, flat base. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2,
          },
          {
            beatIndex: 4,
            textSpan: 'automated arm clamps',
            shotType: 'Close-Up',
            cameraAngle: 'low-angle',
            locationId: 'foundry',
            view: 'interior',
            lighting: 'neutral white light',
            focusId: 'automated_arm',
            visibleIds: ['automated_arm', 'glass_bottle'],
            imagePrompt:
              'Close-Up, low-angle, Inside Industrial Glass Foundry under neutral white light, foreground right, The Automated Arm clamps onto the cooled bottle neck with steel fingers under cool overhead lights. Details: Automated Arm: articulated mechanical steel limb, yellow stripes, claw gripper. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2,
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'They used trebuchets to launch rotting carcasses or fire pots of pitch inside the subway carriage.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'rotting carcasses',
            shotType: 'Medium Shot',
            cameraAngle: 'high-angle',
            locationId: 'carriage',
            view: 'interior',
            lighting: 'cool fluorescent light',
            imagePrompt:
              'Medium Shot, high-angle, Inside Subway Carriage under cool fluorescent light, midground right, facing the molded carriage bench, A glowing cube hovers near a passenger displaying the silhouette of an older woman under cool overhead fluorescent lights. Details: Subway Carriage: Molded seats, grab handles, doors. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.5,
          },
          {
            beatIndex: 2,
            textSpan: 'or fire pots of pitch',
            shotType: 'Close-Up',
            cameraAngle: 'low-angle',
            locationId: 'carriage',
            view: 'interior',
            lighting: 'cool fluorescent light',
            focusId: 'apology_icon',
            visibleIds: ['apology_icon', 'pitch_pot'],
            imagePrompt:
              'Close-Up, low-angle, Inside Subway Carriage under cool fluorescent light, foreground left, facing the glowing icon, The glowing pink Apology Icon casts soft magenta light while strong hands grip and nest the charcoal Pitch Pot inside the sling under cool fluorescent overhead light. Details: Apology Icon: Small wireframe cube, image of an older woman silhouette. Pitch Pot: Charcoal round clay container, cracked earthenware rim. low-poly 3D retro render. Vertical 9:16 portrait composition. --ar 9:16',
            estimatedSeconds: 2.5,
          },
        ],
      },
    ],
    regAuditBible,
    'image'
  );
  const autoTaggedPropIds = resolveBeatPropIds(
    [],
    regAuditBible,
    'The articulated mechanical steel arm extends its claw gripper toward the bottle.',
    1
  );
  assert(
    autoTaggedPropIds.includes('automated_arm') &&
      !regAuditIssues.some((i) => i.code === 'missing_prop_setup') &&
      !regAuditIssues.some((i) => i.code === 'palette_out_of_bounds' && i.message.includes('purple')) &&
      !regAuditIssues.some((i) => i.code === 'unlisted_fixed_element' && i.message.includes('bench')),
    suite73,
    '73.3 resolves prop lock signatures and clears false missing_prop_setup, soft-pink magenta palette, and Molded-seats bench flags'
  );

  // 73.4 Noise-canceling preservation and ambient roar -> ambient commotion
  const headphonePrompt =
    'Protagonist presses the toggle on his Noise Canceling Headphones as the ambient roar of the platform vanishes.';
  const sanitizedHeadphone = sanitizeSoundWordsForImagePrompt(headphonePrompt);
  const noiseOnlyPrompt = 'Medium Shot, eye-level, Noise Canceling Headphones: Black plastic over-ear headphones.';
  assert(
    detectSoundWordsInImagePrompt(noiseOnlyPrompt).length === 0 &&
      sanitizedHeadphone.includes('Noise Canceling Headphones') &&
      !sanitizedHeadphone.includes('commotion-canceling') &&
      sanitizedHeadphone.includes('ambient commotion of the platform') &&
      !sanitizedHeadphone.includes('ambient surging forward'),
    suite73,
    '73.4 preserves Noise Canceling Headphones without phantom hum warnings and replaces ambient roar with ambient commotion'
  );

  // 73.5 Exterior scene state graph ignores depicted wireframe icon oven
  const crosswalkBible: StoryBible = {
    worldStyle: 'low-poly blocky retro digital art',
    styleTag: 'low-poly blocky retro digital art',
    era: 'Present day',
    colorPalette: 'cool grey, soft pink, warm orange',
    lighting: 'natural daylight',
    styleFamily: 'stylized_3d',
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
    cast: [
      {
        id: 'protag',
        name: 'Protagonist',
        role: 'protagonist',
        visualLock: '28-year-old male, tan skin, short dark-brown hair, thick eyebrows, grey hoodie',
        shortLock: '28-year-old male, tan skin, short dark-brown hair, thick eyebrows, grey hoodie',
        signature: ['thick eyebrows', 'grey hoodie'],
      },
    ],
    props: [
      {
        id: 'oven_icon',
        name: 'Oven Icon',
        shortLock: 'Small wireframe cube, image of a glowing orange kitchen oven',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'crosswalk',
        name: 'City Crosswalk',
        locationType: 'exterior' as const,
        visualLock: 'White road stripes, concrete surface, street lamp',
        exteriorLock: 'White road stripes, concrete surface, street lamp',
      },
    ],
  };
  const iconStateIssues = collectStateGraphErrorIssues(
    [
      {
        index: 1,
        narratorLine: 'He worried about his oven.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'floating oven icon',
            estimatedSeconds: 3,
            shotType: 'Wide Establishing',
            cameraAngle: 'low-angle',
            locationId: 'crosswalk',
            view: 'exterior',
            lighting: 'natural daylight',
            visibleIds: ['oven_icon'],
            imagePrompt:
              'Wide Establishing, low-angle, At City Crosswalk under natural daylight, midground center, A glowing wireframe cube containing an image of a glowing orange kitchen oven hovers beside the man. Details: Oven Icon: Small wireframe cube, image of a glowing orange kitchen oven. City Crosswalk: White road stripes, concrete surface, street lamp. low-poly blocky retro digital art. Vertical 9:16 portrait composition. --ar 9:16',
          },
        ],
      },
    ],
    crosswalkBible,
    'image'
  );
  assert(
    !iconStateIssues.some((i) => i.code === 'wrong_view_lock'),
    suite73,
    '73.5 ignores depicted wireframe icon/thought-bubble indoor motifs on exterior beats in Scene State Graph'
  );

  // 73.6 Siege launch exclusion, signature preservation in budgetDetailsEntries, and 3rd consecutive cameraAngle break
  const compiledSigBeat = compileBeatFromSlots(
    {
      shotType: 'Wide Establishing',
      cameraAngle: 'high-angle',
      locationId: 'crosswalk',
      view: 'exterior',
      lighting: 'natural daylight',
      castIds: ['protag'],
      visibleIds: ['oven_icon'],
      subjectPlacement: 'midground center',
      physicalAction: 'Protagonist stands on the concrete crosswalk gazing down at the glowing floating wireframe cube while commuters walk across white stripes behind him under natural daylight.',
      beatCue: 'Bright daylight highlights his face as he stares ahead across the wide city crosswalk.',
    },
    { beatIndex: 1, textSpan: 'he worried', estimatedSeconds: 3 },
    crosswalkBible,
    undefined,
    { format: 'short', generationMode: 'image', isI2V: false }
  );
  const brokenTripleAngle = normalizeConsecutiveGroupCounts([
    {
      index: 1,
      narratorLine: 'Test sequence.',
      estimatedSeconds: 6,
      beats: [
        { beatIndex: 1, textSpan: 'a', shotType: 'Wide Shot', cameraAngle: 'eye-level', imagePrompt: 'Wide Shot, eye-level, At City Crosswalk, first beat.', estimatedSeconds: 2 },
        { beatIndex: 2, textSpan: 'b', shotType: 'Medium Shot', cameraAngle: 'eye-level', imagePrompt: 'Medium Shot, eye-level, At City Crosswalk, second beat.', estimatedSeconds: 2 },
        { beatIndex: 3, textSpan: 'c', shotType: 'Close-Up', cameraAngle: 'eye-level', imagePrompt: 'Close-Up, eye-level, At City Crosswalk, third beat.', estimatedSeconds: 2, flaggedIssue: 'Repeats previous beat third consecutive cameraAngle ("eye-level")' },
      ],
    },
  ])[0];
  assert(
    !isCastMemberMentionedInText(
      { id: 'siege_crew', name: 'Siege Crew' },
      'Massive oak beams withstand immense forces during a siege launch.',
      [{ id: 'siege_crew', name: 'Siege Crew' }]
    ) &&
      /thick\s+eyebrows/i.test(compiledSigBeat.imagePrompt) &&
      /grey\s+hoodie/i.test(compiledSigBeat.imagePrompt) &&
      brokenTripleAngle.beats[2].cameraAngle !== 'eye-level' &&
      !brokenTripleAngle.beats[2].flaggedIssue,
    suite73,
    '73.6 excludes "siege launch" from Siege Crew matching, preserves cast signature traits under Details compaction, and breaks 3rd consecutive cameraAngle',
    `sigPrompt="${compiledSigBeat.imagePrompt}" | tripleAngle="${brokenTripleAngle.beats[2].cameraAngle}" | tripleFlag="${brokenTripleAngle.beats[2].flaggedIssue || ''}"`
  );

  // 73.7 Resolved audit flag clearing + negated Concert Stage exclusion + placement-prefixed stub check
  const prevMsg = 'Siege Crew shown in Scene 2 before first narrated arrival (Scene 5)';
  const reconciled = stampFlaggedIssuesOnScenes(
    [
      {
        index: 2,
        narratorLine: 'Physics',
        estimatedSeconds: 2,
        beats: [
          {
            beatIndex: 2,
            textSpan: 'physics',
            imagePrompt: 'Close-Up, high-angle, At Medieval Battlefield.',
            estimatedSeconds: 2,
            flaggedIssue: `Fallback prompt used; ${prevMsg}`,
          },
        ],
      },
    ],
    [],
    { replaceAuditFlags: true, previousAuditMessages: [prevMsg] }
  );
  const adaptedNegated = analyzeStoryAdaptation([
    {
      index: 1,
      narratorLine: 'I bought a pair of used noise-canceling headphones from a subway kiosk.',
      beats: [{ beatIndex: 1, textSpan: 'noise-canceling headphones' }],
    },
    {
      index: 2,
      narratorLine: 'It was not music or podcasts.',
      beats: [{ beatIndex: 1, textSpan: 'not music or podcasts' }],
    },
  ]);
  const placementStub = isStubActionBody(
    'foreground center, framing the downward vector of gravity pulling the molten gob.',
    { beatIndex: 1, textSpan: 'gravity pulls gob', shotType: 'Close-Up', imagePrompt: '', estimatedSeconds: 1.5 }
  );
  assert(
    reconciled[0].beats[0].flaggedIssue === 'Fallback prompt used' &&
      !adaptedNegated.scenePlans.some(
        (p) =>
          /Concert Stage|Recording Studio/i.test(p.suggestedSettingTheme || '') ||
          p.beats.some((b) => /Concert Stage|Recording Studio/i.test(b.suggestedEnvironmentCue || ''))
      ) &&
      placementStub.isStub &&
      placementStub.explicitStub,
    suite73,
    '73.7 clears resolved audit flags while keeping system notes, ignores negated "not music" cues in storyAdapter, and detects placement-prefixed stub fragments'
  );

  // ============================================================================
  // SUMMARY REPORT
  // ============================================================================
  console.log('\n================================================================');
  console.log('STORYFRAME SYSTEM VERIFICATION REPORT');
  console.log('================================================================');
  const failed = results.filter((r) => !r.passed);
  const passed = results.filter((r) => r.passed);

  for (const r of results) {
    console.log(`[${r.passed ? 'PASS' : 'FAIL'}] (${r.suite}) ${r.name}${r.details ? ` -> ${r.details}` : ''}`);
  }

  console.log('----------------------------------------------------------------');
  console.log(`Total Tests: ${results.length} | Passed: ${passed.length} | Failed: ${failed.length}`);
  console.log('================================================================\n');

  if (failed.length > 0) {
    process.exit(1);
  }
}

void runTests();
