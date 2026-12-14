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
  ensureMissingBibleLocations,
  executeDirectPipeline,
  findConsecutiveBeatRepetitions,
  injectCastVisualLocks,
  injectPropVisualLocks,
  normalizeCameraAngle,
  normalizeShotType,
  packSceneBatches,
  planNarrationClips,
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
        detailLock: 'white pressurized gloves grasping sample scoop',
        firstSceneIndex: 2,
      },
      {
        id: 'michael_collins',
        name: 'Michael Collins',
        role: 'Command Module Pilot',
        visualLock: 'Low-poly pilot in simple blue flight suit inside command module cabin with unhelmeted face.',
        shortLock: 'pilot in blue flight suit inside capsule with unhelmeted face',
        exteriorLock: 'pilot in blue flight suit seen through capsule porthole',
        interiorLock: 'pilot in blue flight suit with unhelmeted face inside capsule cabin',
        detailLock: 'unhelmeted pilot face peering across illuminated instrument gauges',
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
                  castIds: [],
                  locationId: 'kennedy_space_center',
                  visibleIds: ['saturn_v'],
                  showsKeyAction: true,
                  showsActors: false,
                  imagePrompt:
                    'Saturn V Rocket blasts skyward in dramatic liftoff above the concrete pad as orange exhaust plume clears the launch tower.',
                };
              }
              if (ps.index === 2) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Close-Up',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  castIds: ['neil_armstrong', 'buzz_aldrin', 'michael_collins'],
                  locationId: 'command_module_interior',
                  visibleIds: [],
                  showsKeyAction: false,
                  showsActors: true,
                  imagePrompt:
                    'Neil Armstrong, Buzz Aldrin, and Michael Collins sit buckled inside the capsule cockpit during ascent.',
                };
              }
              if (ps.index === 3 && /entered|Eagle/i.test(b.textSpan)) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  castIds: ['neil_armstrong', 'buzz_aldrin'],
                  locationId: 'lunar_module_interior',
                  visibleIds: ['lunar_module_eagle'],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt:
                    'Neil Armstrong and Buzz Aldrin power up controls inside the Lunar Module Eagle cockpit.',
                };
              }
              if (ps.index === 4 || ps.index === 8) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Medium Shot',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'interior',
                  castIds: ['michael_collins'],
                  locationId: 'command_module_interior',
                  visibleIds: ['command_module_columbia'],
                  showsKeyAction: true,
                  showsActors: true,
                  imagePrompt:
                    'Michael Collins monitors navigation dials inside the Command Module Columbia cabin.',
                };
              }
              if (ps.index === 9) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: b.beatIndex === 1 ? 'Medium Shot' : 'Wide Establishing',
                  cameraAngle: b.beatIndex === 1 ? 'eye-level' : 'high-angle',
                  cameraMovement: 'Static Crisp Frame',
                  view: b.beatIndex === 1 ? 'interior' : 'exterior',
                  castIds: b.beatIndex === 1 ? ['neil_armstrong', 'buzz_aldrin', 'michael_collins'] : [],
                  locationId: 'pacific_ocean',
                  visibleIds: ['command_module_columbia'],
                  showsKeyAction: b.beatIndex === 2,
                  showsActors: b.beatIndex === 1,
                  imagePrompt:
                    b.beatIndex === 1
                      ? 'Neil Armstrong, Buzz Aldrin, and Michael Collins brace inside the capsule cabin as white parachute canopy hits ocean waves.'
                      : 'Command Module Columbia bobs gently on rolling deep blue Pacific Ocean waves under morning light.',
                };
              }
              if (ps.index === 10) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: 'Wide Establishing',
                  cameraAngle: 'eye-level',
                  cameraMovement: 'Static Crisp Frame',
                  view: 'exterior',
                  castIds: [],
                  locationId: 'sea_of_tranquility',
                  visibleIds: [],
                  imagePrompt:
                    'United States flag stands motionless against the Sea of Tranquility horizon in hard sunlight.',
                };
              }
              if (ps.index === 1) {
                return {
                  beatIndex: b.beatIndex,
                  shotType: b.beatIndex === 3 ? 'Close-Up' : b.beatIndex === 1 ? 'Wide Establishing' : 'Medium Shot',
                  cameraAngle: b.beatIndex === 1 ? 'eye-level' : 'low-angle',
                  cameraMovement: 'Static Crisp Frame',
                  view: b.beatIndex === 3 ? 'detail' : 'exterior',
                  castIds: [],
                  locationId: 'sea_of_tranquility',
                  visibleIds: [],
                  showsKeyAction: b.beatIndex === 3,
                  showsActors: b.beatIndex === 3,
                  imagePrompt:
                    b.beatIndex === 3
                      ? 'White pressurized astronaut boots press firmly into dusty grey regolith beside crisp dark shadows.'
                      : 'Cratered Sea of Tranquility horizon stretches beneath black sky in hard white sunlight.',
                };
              }
              const hasCrew = ps.index === 6 || ps.index === 7;
              return {
                beatIndex: b.beatIndex,
                shotType: b.beatIndex % 2 === 1 ? 'Wide Shot' : 'Medium Shot',
                cameraAngle: b.beatIndex % 2 === 1 ? 'eye-level' : 'low-angle',
                cameraMovement: 'Static Crisp Frame',
                view: 'exterior',
                castIds: hasCrew ? ['neil_armstrong', 'buzz_aldrin'] : [],
                locationId: 'sea_of_tranquility',
                visibleIds: ps.index === 5 ? ['lunar_module_eagle'] : [],
                showsKeyAction: true,
                showsActors: true,
                imagePrompt: hasCrew
                  ? ps.index === 7
                    ? 'Neil Armstrong and Buzz Aldrin collect soil samples and plant the United States flag in lunar regolith.'
                    : 'Neil Armstrong and Buzz Aldrin step across cratered grey regolith in harsh white light.'
                  : 'Lunar Module Eagle touches down on cratered Sea of Tranquility surface beneath black sky.',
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
