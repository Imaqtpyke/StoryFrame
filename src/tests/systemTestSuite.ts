/**
 * StoryFrame System Verification Test Suite
 * Tests the streamlined Gemini-only 3-step Direct Pipeline, style fidelity,
 * clip duration planning, Quick Rewrite, AI Assistant tags, Markdown export/import,
 * and local workspace persistence.
 */

import {
  arePlannedScenesCompatible,
  assembleStoryResult,
  buildNeutralFallbackPrompt,
  compileBeatFromSlots,
  compileStoryBeatLedger,
  ensureImpliedAgentsInBible,
  ensureMissingBibleLocations,
  executeDirectPipeline,
  extractQuantityCuesAndAgents,
  findConsecutiveBeatRepetitions,
  hasVerbEndingInIng,
  injectCastVisualLocks,
  injectPropVisualLocks,
  normalizeCameraAngle,
  normalizeShotType,
  packMicroSceneBatches,
  packSceneBatches,
  planNarrationClips,
  sanitizePoseNeutralLock,
  validateAndSanitizeBeat,
  validateContinuityAndLedger,
} from '../services/directPipeline';
import {
  assertSceneBeatsJoinToNarration,
  isFullClauseText,
  splitSentenceIntoPhraseBeats,
  splitTextIntoSentences,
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
  resolveGeminiModelId,
  resolveThinkingLevelForModel,
  robustJsonParse,
  sanitizeGeminiErrorMessage,
} from '../services/geminiApi';
import {
  AUTO_TASK_CHAINS,
  getEarliestRecoveryCooldown,
  getModelHealthStatus,
  getTaskSelectableModels,
  markModelUnhealthy,
  prioritizeHealthyModels,
  resetModelHealthCache,
} from '../services/geminiModelRegistry';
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
  generateProductionMarkdown,
  getDisplayPromptForBeat,
  resolveBeatClipSeconds,
} from '../services/markdownExport';
import {
  isProductionStoryboardMarkdown,
  parseMarkdownFileToHistoryItem,
  parseProductionStoryboardMarkdown,
} from '../services/markdownImport';
import {
  ALLOWED_STORYFRAME_EXPORT_EXTENSIONS,
  importAnyStoryFrameFile,
} from '../services/universalImport';
import {
  generateCharacterReferencePacket,
  generateLocationMasterPlate,
} from '../services/characterContinuity';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PLANNER_VERSION,
  saveGroundedCheckpoint,
  summarizeGroundedCheckpoint,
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
import { calculatePacing, evaluateVideoClipVoiceoverPace } from '../services/timelineExport';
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
import { GenerateStoryRequest, Scene, StoryBible, StoryGenerationResult } from '../types';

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
  assert(resolveGeminiModelId('standard') === 'gemini-4-hydrogen', 'Gemini API', 'Maps standard tier to Gemini 4 Hydrogen');
  assert(resolveGeminiModelId('high') === 'gemini-3.1-pro-preview', 'Gemini API', 'Maps high tier to Gemini 3.1 Pro Preview');

  const chain = getGeminiExecutionChain('standard');
  assert(
    chain.length === 1 && chain[0] === 'gemini-4-hydrogen',
    'Gemini API',
    'Uses single selected Gemini model without silent fallback'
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
  // 8. CHARACTER & LOCATION PLATES + WORKSPACE + PACING
  // ============================================================================
  console.log('--- Running Test Suite 8: Reference Plates, Workspace & Utilities ---');

  const charPacket = generateCharacterReferencePacket(
    'stickman_leo',
    'Thin black-ink stickman with round head',
    sampleResult.styleProfile,
    'short'
  );
  assert(
    charPacket.characterName === 'Stickman Leo' &&
      charPacket.frontPortraitPrompt.endsWith('--ar 9:16') &&
      !charPacket.frontPortraitPrompt.toLowerCase().includes('85mm'),
    'Reference Plates',
    'Generates style-faithful stickman character reference packet without lens jargon'
  );

  const locPlate = generateLocationMasterPlate(
    'white_studio',
    'Clean paper backdrop and wooden desk',
    sampleResult.styleProfile,
    'short'
  );
  assert(
    locPlate.emptySetPrompt.includes('Empty environment') || locPlate.emptySetPrompt.includes('empty environment'),
    'Reference Plates',
    'Generates empty environment location master plate'
  );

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
                    shotType: isCauseBeat ? 'Medium Shot' : 'Wide Shot',
                    cameraAngle,
                    cameraMovement: 'Static Crisp Frame',
                    view: 'exterior',
                    focusId: isCauseBeat ? 'artillery_battery_crew' : 'american_soldiers',
                    lighting: isCauseBeat ? 'amber' : 'overcast',
                    castIds: isCauseBeat ? ['artillery_battery_crew'] : ['american_soldiers'],
                    locationId: isCauseBeat ? 'artillery_position' : 'argonne_forest_trench',
                    visibleIds: ['bolt_action_rifle'],
                    showsKeyAction: true,
                    showsActors: true,
                    imagePrompt: isCauseBeat
                      ? 'An artillery battery crew braces in the left foreground beside an olive-drab howitzer cannon aimed right, gazes angled forward as gunners yank the lanyard and orange muzzle flash lights the gun pit from the muzzle on the right.'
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
                    'A presenting officer stands in the left midground beside fluttering French tricolor flags in the sunlit courtyard, gaze fixed downward while leaning with extended hands to pin the bronze Croix De Guerre medal onto Cher Ami in the right foreground under warm golden sunlight from the upper right.',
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
  // 13. MULTI-MODEL TASK ROUTER, HEALTH CACHE & AUTO PIPELINE E2E
  // ============================================================================
  console.log('--- Running Test Suite 13: Multi-Model Task Router & Auto Pipeline ---');

  resetModelHealthCache();
  try {
    assert(
      getGeminiExecutionChain('auto', undefined, 'story_bible')[0] === 'gemini-3.8-flash' &&
        getGeminiExecutionChain('auto', undefined, 'scene_writer')[0] === 'gemini-3.6-flash' &&
        getGeminiExecutionChain('auto', undefined, 'continuity_repair')[0] === 'gemini-3.5-flash-lite' &&
        getGeminiExecutionChain('auto', undefined, 'beat_rewrite')[0] === 'gemini-3.5-flash-lite' &&
        getGeminiExecutionChain('auto', undefined, 'assistant_text')[0] === 'gemini-3.1-flash-lite' &&
        getGeminiExecutionChain('auto', undefined, 'assistant_multimodal')[0] === 'gemini-3.8-flash',
      'Auto Router',
      'Routes sequential StoryFrame tasks across distinct Flash and Flash Lite Gemini models'
    );

    const overriddenWriterChain = getGeminiExecutionChain(
      'auto',
      undefined,
      'scene_writer',
      { scene_writer: 'gemini-3.8-flash' }
    );
    assert(
      overriddenWriterChain[0] === 'gemini-3.8-flash' &&
        overriddenWriterChain.includes('gemini-3.6-flash') &&
        overriddenWriterChain.includes('gemini-3.5-flash-lite') &&
        overriddenWriterChain.includes('gemini-3.1-flash-lite'),
      'Auto Router',
      'Promotes taskModelOverrides primary while keeping Flash/Flash Lite fallbacks in the chain'
    );

    const stickyChain = getGeminiExecutionChain(
      'auto',
      undefined,
      'scene_writer',
      undefined,
      'gemini-3.8-flash'
    );
    assert(
      stickyChain[0] === 'gemini-3.8-flash' && stickyChain[1] === 'gemini-3.6-flash',
      'Auto Router',
      'Prioritizes stickyPreferredModel across scene micro-batches to prevent mid-story drift'
    );

    const bibleChoices = getTaskSelectableModels('story_bible').map((m) => m.id);
    const repairChoices = getTaskSelectableModels('continuity_repair').map((m) => m.id);
    const rewriteChoices = getTaskSelectableModels('beat_rewrite').map((m) => m.id);
    assert(
      bibleChoices.includes('gemini-3.5-flash-lite') &&
        bibleChoices.includes('gemini-3.1-flash-lite') &&
        bibleChoices.includes('gemini-3.8-flash') &&
        repairChoices.includes('gemini-3.5-flash-lite') &&
        repairChoices.includes('gemini-3.1-flash-lite') &&
        rewriteChoices.includes('gemini-3.5-flash-lite'),
      'Auto Router',
      'Includes Flash and Flash Lite models (3.5-flash-lite, 3.1-flash-lite) across Story Bible & Locks, repair, and rewrite'
    );

    assert(
      resolveThinkingLevelForModel('gemini-3.8-flash', 'minimal') === 'minimal' &&
        resolveThinkingLevelForModel('gemini-4-hydrogen', 'minimal') === 'low',
      'Auto Router',
      'Applies model-specific thinking level constraints cleanly'
    );

    // Circuit-breaker health & recovery cooldown tests
    markModelUnhealthy('gemini-3.6-flash', 'rate_limit', 30_000);
    markModelUnhealthy('gemini-3.8-flash', 'not_found');
    const healthAfterFailures = prioritizeHealthyModels(AUTO_TASK_CHAINS.scene_writer);
    assert(
      healthAfterFailures[0] === 'gemini-3.5-flash-lite' &&
        healthAfterFailures[healthAfterFailures.length - 1] === 'gemini-3.6-flash' &&
        !healthAfterFailures.includes('gemini-3.8-flash') &&
        getModelHealthStatus('gemini-3.8-flash')?.stickyPermanent === true &&
        getEarliestRecoveryCooldown(AUTO_TASK_CHAINS.scene_writer) === null,
      'Model Health Cache',
      'Demotes temporary rate-limited models, excludes 404/zero-quota models, and returns null recovery wait while healthy fallbacks remain'
    );

    // All-busy temporary recovery wait check
    markModelUnhealthy('gemini-3.5-flash-lite', 'overloaded', 12_000);
    markModelUnhealthy('gemini-3.1-flash-lite', 'daily_quota');
    const allBusyRecovery = getEarliestRecoveryCooldown(AUTO_TASK_CHAINS.scene_writer);
    assert(
      allBusyRecovery !== null &&
        allBusyRecovery.modelId === 'gemini-3.5-flash-lite' &&
        allBusyRecovery.waitMs > 0 &&
        allBusyRecovery.waitMs <= 12_500,
      'Cooldown Recovery',
      'Identifies the shortest temporary cooldown across busy Flash/Flash Lite models while ignoring permanent/daily entries'
    );

    resetModelHealthCache();
    assert(
      prioritizeHealthyModels(AUTO_TASK_CHAINS.scene_writer)[0] === 'gemini-3.6-flash',
      'Model Health Cache',
      'Restores default Flash model ordering after resetModelHealthCache()'
    );

    // Checkpoint routing key isolation
    const autoKeyDefault = buildCheckpointKey('story a', '', 'short', 'image', 'auto', 'stickman');
    const autoKeyEmptyOverrides = buildCheckpointKey(
      'story a',
      '',
      'short',
      'image',
      'auto',
      'stickman',
      undefined,
      undefined,
      undefined,
      undefined,
      { taskModelOverrides: {} }
    );
    const autoKeyCustom = buildCheckpointKey(
      'story a',
      '',
      'short',
      'image',
      'auto',
      'stickman',
      undefined,
      undefined,
      undefined,
      undefined,
      { taskModelOverrides: { scene_writer: 'gemini-3.8-flash' } }
    );
    const standardKeyIgnoredOverrides = buildCheckpointKey(
      'story a',
      '',
      'short',
      'image',
      'standard',
      'stickman',
      undefined,
      undefined,
      undefined,
      undefined,
      { taskModelOverrides: { scene_writer: 'gemini-3.8-flash' } }
    );
    const standardKeyPlain = buildCheckpointKey('story a', '', 'short', 'image', 'standard', 'stickman');
    assert(
      autoKeyDefault === autoKeyEmptyOverrides &&
        autoKeyCustom !== autoKeyDefault &&
        standardKeyIgnoredOverrides === standardKeyPlain,
      'Checkpoint Routing',
      'Isolates auto checkpoints with custom taskModelOverrides while keeping empty/single-model keys compatible'
    );

    // executeGeminiSchemaCall fallback on 404 + malformed JSON + onModelUsed callback
    const origFetchAuto = globalThis.fetch;
    const hitModels: string[] = [];
    const usedCallbacks: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):generateContent/);
        const model = m ? m[1] : 'unknown';
        hitModels.push(model);

        if (model === 'gemini-3.6-flash') {
          return new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 });
        }
        if (model === 'gemini-3.8-flash') {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{"unterminated": ' }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true,"fallback":"flash-lite"}' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const schemaFallback = await executeGeminiSchemaCall<{ ok: boolean; fallback: string }>({
        apiKey: 'AIzaSyAutoFallbackTest123',
        prompt: 'Return ok true',
        modelQuality: 'auto',
        task: 'scene_writer',
        onModelUsed: (id) => usedCallbacks.push(id),
      });
      assert(
        schemaFallback.ok === true &&
          schemaFallback.fallback === 'flash-lite' &&
          JSON.stringify(hitModels) === JSON.stringify(['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']) &&
          usedCallbacks[0] === 'gemini-3.5-flash-lite' &&
          getModelHealthStatus('gemini-3.6-flash')?.stickyPermanent === true,
        'Auto Router Fallback',
        'Falls back cleanly across 404 and malformed JSON in auto mode to Flash Lite, records 404 in health cache, and notifies onModelUsed'
      );
    } finally {
      globalThis.fetch = origFetchAuto;
      resetModelHealthCache();
    }

    // End-to-End mocked executeDirectPipeline in 'auto' mode with 2 scene batches + primary writer 429 sticky fallback
    const origFetchAutoE2E = globalThis.fetch;
    const pipelineCallLog: Array<{ model: string; task: string }> = [];
    let writerFallbackTriggered = false;
    try {
      const multiBatchStory = [
        'In a sunlit workshop, Maya winds an antique brass compass on her wooden table.',
        'At dusk, Leo carries a glowing blue lantern across the wet stone courtyard.',
        'Inside the narrow clocktower, golden gears turn beside a cracked stained glass window.',
        'Outside in the rain, Maya holds the brass compass steady under a dark oak tree.',
        'At dawn, Leo unlocks the heavy iron gate as warm light spills across the garden.',
        'On the stone steps, Maya and Leo compare the compass needle against an old parchment map.',
      ].join(' ');

      const plannedAuto = planNarrationClips({
        story: multiBatchStory,
        characterStyle: '35mm editorial storybook photography',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'image',
        modelQuality: 'auto',
      });

      const autoBible: StoryBible = {
        cast: [
          {
            id: 'maya',
            name: 'Maya',
            role: 'Explorer',
            visualLock: 'Young woman with braided dark hair, olive canvas jacket, scuffed leather boots.',
            shortLock: 'young woman, braided dark hair, olive canvas jacket, leather boots',
            detailLock: 'braided dark hair, olive canvas sleeve cuff',
            signature: ['braided dark hair', 'olive canvas jacket'],
          },
          {
            id: 'leo',
            name: 'Leo',
            role: 'Companion',
            visualLock: 'Young man in navy wool coat, knit scarf, dark trousers.',
            shortLock: 'young man, navy wool coat, knit scarf, dark trousers',
            detailLock: 'navy wool sleeve cuff, knit scarf edge',
            signature: ['navy wool coat', 'knit scarf'],
          },
        ],
        props: [
          {
            id: 'brass_compass',
            name: 'Brass Compass',
            shortLock: 'antique tarnished brass pocket compass with glass lid',
            detailLock: 'tarnished brass compass bezel and blued steel needle',
          },
          {
            id: 'blue_lantern',
            name: 'Blue Lantern',
            shortLock: 'dark iron frame lantern glowing with steady cobalt blue flame',
            detailLock: 'iron lantern handle and cobalt blue glass pane',
          },
          {
            id: 'parchment_map',
            name: 'Parchment Map',
            shortLock: 'weathered cream parchment map with dark ink compass lines',
            detailLock: 'cream parchment paper corner with dark ink lines',
          },
        ],
        motifs: ['compass needle', 'lantern glow'],
        locations: [
          {
            id: 'sunlit_workshop',
            name: 'Sunlit Workshop',
            visualLock: 'Warm timber workbench, shelves of glass jars, tall mullioned window with sunlight.',
            interiorLock: 'warm timber workbench, tall mullioned window, soft daylight beams',
          },
          {
            id: 'wet_courtyard',
            name: 'Wet Stone Courtyard',
            visualLock: 'Damp gray flagstones, low limestone wall, dark oak tree at dusk.',
            exteriorLock: 'damp gray flagstones, low limestone wall, dark oak tree silhouette',
          },
          {
            id: 'clocktower_interior',
            name: 'Clocktower Interior',
            visualLock: 'Interlocking golden brass gears, timber beams, cracked stained glass window.',
            interiorLock: 'interlocking golden brass gears, timber beams, stained glass window',
          },
          {
            id: 'iron_garden_gate',
            name: 'Iron Garden Gate',
            visualLock: 'Tall wrought-iron gate, stone steps, damp moss along brick pillars at dawn.',
            exteriorLock: 'tall wrought-iron gate, stone steps, damp moss brick pillars',
          },
        ],
        paletteAccents: [
          { element: 'Maya jacket', colors: 'olive green' },
          { element: 'Lantern light', colors: 'cobalt blue' },
        ],
        colorScript: [],
        events: ['Compass wound', 'Courtyard crossed', 'Gears inspect', 'Gate unlocked'],
        withheld: [],
        forbidden: [],
        worldStyle: '35mm editorial storybook photography with natural film grain and crisp daylight optics',
        styleTag: '35mm editorial photography, natural film grain',
        colorPalette: 'Warm amber, olive green, slate gray, cobalt blue',
        lighting: 'Sunlit workshop, moody dusk blue, golden dawn rays',
        era: 'Timeless coastal town',
        styleFamily: 'photoreal',
        assumptions: [],
      };

      const shotCycle = [
        ['Wide Shot', 'eye-level'],
        ['Medium Shot', 'low-angle'],
        ['Close-Up', 'high-angle'],
        ['Wide Establishing', 'eye-level'],
      ];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):generateContent/);
        const model = m ? m[1] : 'unknown';
        const bodyRaw = typeof init?.body === 'string' ? init.body : '';
        const bodyText = bodyRaw.toLowerCase();

        const isBibleCall = bodyText.includes('produce the json story bible');
        const isMissingLocCall = bodyText.includes('create complete story bible location locks');
        const isRepairCall =
          bodyText.includes('flagged beats to rewrite') || bodyText.includes('rewrite only scene');
        const taskType = isBibleCall
          ? 'story_bible'
          : isMissingLocCall
          ? 'story_bible_loc'
          : isRepairCall
          ? 'continuity_repair'
          : 'scene_writer';

        pipelineCallLog.push({ model, task: taskType });

        // Simulate 429 on primary scene_writer (gemini-3.6-flash) first attempt -> expect fallback to gemini-3.8-flash and sticky reuse on later micro-batches
        if (taskType === 'scene_writer' && model === 'gemini-3.6-flash') {
          writerFallbackTriggered = true;
          return new Response(JSON.stringify({ error: { message: '429 rate limit exceeded' } }), { status: 429 });
        }

        if (isBibleCall) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(autoBible) }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (isMissingLocCall) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify({ locations: [] }) }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        // Match requested scenes from the prompt text ("Scene N Narration:")
        const sceneMatches = [...bodyRaw.matchAll(/Scene\s+(\d+)\s+Narration:/g)];
        const outScenes = sceneMatches.map((match) => {
          const sIdx = Number(match[1]);
          const planned = plannedAuto.plannedScenes.find((p) => p.index === sIdx)!;
          return {
            sceneIndex: sIdx,
            beats: planned.beats.map((b, bPos) => {
              const pair = shotCycle[(sIdx + bPos) % shotCycle.length];
              const isDark = sIdx === 2 || sIdx === 4;
              const locName =
                sIdx === 1
                  ? 'Sunlit Workshop'
                  : sIdx === 2 || sIdx === 4
                  ? 'Wet Stone Courtyard'
                  : sIdx === 3
                  ? 'Clocktower Interior'
                  : 'Iron Garden Gate';
              return {
                beatIndex: b.beatIndex,
                shotType: pair[0],
                cameraAngle: pair[1],
                view: sIdx === 1 || sIdx === 3 ? 'interior' : 'exterior',
                focusId: sIdx === 2 || sIdx === 5 ? 'leo' : 'maya',
                lighting: isDark ? 'overcast' : 'golden',
                castIds: sIdx === 2 || sIdx === 5 ? ['leo'] : sIdx === 6 ? ['maya', 'leo'] : ['maya'],
                visibleIds: sIdx === 2 ? ['blue_lantern'] : sIdx === 6 ? ['brass_compass', 'parchment_map'] : ['brass_compass'],
                locationId:
                  sIdx === 1
                    ? 'sunlit_workshop'
                    : sIdx === 2 || sIdx === 4
                    ? 'wet_courtyard'
                    : sIdx === 3
                    ? 'clocktower_interior'
                    : 'iron_garden_gate',
                imagePrompt: `Centered inside ${locName} under ${
                  isDark ? 'cool evening dusk light' : 'crisp warm daylight from upper left'
                }, ${
                  sIdx === 2 || sIdx === 5 ? 'Leo' : 'Maya'
                } stands with steady posture in the foreground left while gripping a detailed historical object, crisp textures catching natural reflections across stone and timber edges.`,
              };
            }),
          };
        });

        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ scenes: outScenes }) }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const autoResult = await executeDirectPipeline(
        {
          story: multiBatchStory,
          characterStyle: '35mm editorial storybook photography',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'image',
          modelQuality: 'auto',
        },
        'AIzaSyTestAutoE2EKey99999'
      );

      const bibleCalls = pipelineCallLog.filter((c) => c.task === 'story_bible');
      const writerSuccessCalls = pipelineCallLog.filter(
        (c) => c.task === 'scene_writer' && c.model === 'gemini-3.8-flash'
      );

      assert(
        bibleCalls.length >= 1 &&
          bibleCalls[0].model === 'gemini-3.8-flash' &&
          writerFallbackTriggered &&
          writerSuccessCalls.length >= 2 &&
          autoResult.modelsUsed?.story_bible?.includes('gemini-3.8-flash') === true &&
          autoResult.modelsUsed?.scene_writer?.includes('gemini-3.8-flash') === true &&
          autoResult.scenes.length === plannedAuto.plannedScenes.length,
        'Auto Pipeline E2E',
        'Executes Story Bible on 3.8 Flash, falls back 3.6 Flash -> 3.8 Flash on 429, keeps 3.8 Flash sticky across later micro-batches, and records modelsUsed',
        `microBatches=${packMicroSceneBatches(plannedAuto.plannedScenes, 2, 6).length}, totalBeats=${plannedAuto.plannedScenes.reduce((s, p) => s + p.beats.length, 0)}, log=${JSON.stringify(pipelineCallLog)}, modelsUsed=${JSON.stringify(autoResult.modelsUsed)}`
      );
    } finally {
      globalThis.fetch = origFetchAutoE2E;
      resetModelHealthCache();
    }

    // Assistant text vs multimodal auto routing + fallback
    const origFetchAssistant = globalThis.fetch;
    const assistantHitModels: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        const m = url.match(/\/models\/([^:]+):generateContent/);
        const model = m ? m[1] : 'unknown';
        assistantHitModels.push(model);

        if (model === 'gemini-3.8-flash') {
          return new Response(JSON.stringify({ error: { message: '503 overloaded' } }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: `Handled cleanly by ${model}.` }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const textChatReply = await sendChatMessage(
        [],
        'Tighten Scene 1 pacing.',
        'AIzaSyTestAssistantKey123',
        'auto'
      );

      const multimodalChatReply = await sendChatMessage(
        [],
        'Extract style from this frame.',
        'AIzaSyTestAssistantKey123',
        'auto',
        undefined,
        [
          {
            id: 'att-1',
            name: 'frame.png',
            mimeType: 'image/png',
            base64Data: 'AAAA',
            dataUrl: 'data:image/png;base64,AAAA',
            role: 'style',
            kind: 'image',
          },
        ]
      );

      assert(
        textChatReply.includes('gemini-3.1-flash-lite') &&
          multimodalChatReply.includes('gemini-3.6-flash') &&
          JSON.stringify(assistantHitModels) ===
            JSON.stringify(['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash']),
        'Auto Assistant Routing',
        'Routes text chat to 3.1 Flash Lite and multimodal attachments to 3.8 Flash with 503 fallback to 3.6 Flash'
      );
    } finally {
      globalThis.fetch = origFetchAssistant;
      resetModelHealthCache();
    }

    // Flow I2V Start Frame continuity audit & repair
    const origFetchI2V = globalThis.fetch;
    let i2vRepairModelHit = '';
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
        const m = url.match(/\/models\/([^:]+):generateContent/);
        const model = m ? m[1] : 'unknown';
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
          modelQuality: 'auto',
        },
        'AIzaSyTestI2VStartFrameKey123'
      );

      const firstBeat = i2vResult.scenes[0]?.beats[0];
      assert(
        i2vRepairModelHit === 'gemini-3.5-flash-lite' &&
          Boolean(firstBeat?.startFramePrompt) &&
          !/representing discovery|mysterious object/i.test(firstBeat?.startFramePrompt || '') &&
          /olive canvas jacket/i.test(firstBeat?.startFramePrompt || '') &&
          /maya tilts the brass compass/i.test(firstBeat?.i2vMotionPrompt || '') &&
          i2vResult.modelsUsed?.continuity_repair?.includes('gemini-3.5-flash-lite') === true,
        'Flow I2V Start Frame Audit',
        'Audits and repairs broken I2V startFramePrompt using Gemini 3.5 Flash Lite while preserving i2vMotionPrompt'
      );
    } finally {
      globalThis.fetch = origFetchI2V;
      resetModelHealthCache();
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
        modelQuality: 'auto',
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
        const m = url.match(/\/models\/([^:]+):generateContent/);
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
          modelQuality: 'auto',
        },
        'AIzaSyTestInlineGateKey123'
      );

      const firstRepairIdx = inlineTaskSequence.indexOf('continuity_repair:gemini-3.5-flash-lite');
      const secondWriterIdx = inlineTaskSequence.lastIndexOf('scene_writer:gemini-3.6-flash');
      const repairedScene2Prompt = inlineGateResult.scenes.find((s) => s.index === 2)?.beats[0]?.imagePrompt || '';

      assert(
        firstRepairIdx !== -1 &&
          secondWriterIdx !== -1 &&
          firstRepairIdx < secondWriterIdx &&
          !/representing hope/i.test(repairedScene2Prompt) &&
          /olive canvas jacket/i.test(repairedScene2Prompt),
        'Inline Self-Healing Micro-Batch',
        'Repairs flagged Scene 2 defect inline via 3.5 Flash Lite BEFORE launching scene_writer for micro-batch 2',
        `sequence=${JSON.stringify(inlineTaskSequence)}`
      );
    } finally {
      globalThis.fetch = origFetchInlineGate;
      resetModelHealthCache();
    }
  } finally {
    resetModelHealthCache();
  }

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
