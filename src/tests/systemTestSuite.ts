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
  findConsecutiveBeatRepetitions,
  packSceneBatches,
  planNarrationClips,
  validateAndSanitizeBeat,
} from '../services/directPipeline';
import {
  assertSceneBeatsJoinToNarration,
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
import { GenerateStoryRequest, StoryBible, StoryGenerationResult } from '../types';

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

  // (a) Phrase-level beat splitting expected cases + strict join verification
  const bCase1 = splitSentenceIntoPhraseBeats('The lighthouse keeper watched the horizon for years.');
  assert(
    JSON.stringify(bCase1) === JSON.stringify(['The lighthouse keeper', 'watched the horizon', 'for years.']),
    'Beat Splitting',
    'Splits lighthouse sentence into exact 3 natural phrases'
  );
  assertSceneBeatsJoinToNarration('The lighthouse keeper watched the horizon for years.', bCase1);

  const bCase2 = splitSentenceIntoPhraseBeats('One night, the signal light flickered and died.');
  assert(
    JSON.stringify(bCase2) === JSON.stringify(['One night,', 'the signal light flickered', 'and died.']),
    'Beat Splitting',
    'Splits signal light sentence at comma and conjunction cleanly'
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
