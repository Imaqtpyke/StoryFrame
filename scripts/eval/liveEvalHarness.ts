import { z } from 'zod';
import type {
  Beat,
  GeminiModelQuality,
  GenerateStoryRequest,
  Scene,
  StoryBible,
  StoryGenerationResult,
} from '../../src/types';
import { executeDirectPipeline } from '../../src/services/directPipeline';
import { executeGeminiSchemaCall } from '../../src/services/geminiApi';
import { isErrorSeverityIssue, validateContinuityAndLedger } from '../../src/services/pipeline/continuityAuditor';
import { isSentenceBrokenOrCutoff } from '../../src/services/pipeline/lockSanitizers';
import {
  assertSceneGraphIRInvariants,
  buildCumulativeStateLedger,
  extractSceneGraphIRFromBeat,
} from '../../src/services/pipeline/sceneGraphIR';

export type EvalMode = 'on' | 'off';
export type EvalModeSelection = 'on' | 'off' | 'both';

export interface EvalCorpusScript {
  id: string;
  genre: string;
  title: string;
  characterStyle: string;
  stressTags: string[];
  story: string;
  yearStamp?: boolean;
}

export const UNSEEN_EVAL_CORPUS: readonly EvalCorpusScript[] = [
  {
    id: 'scifi_orbital_station',
    genre: 'Sci-Fi',
    title: 'Loose Tether at Station Nine',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['suited_continuity', 'interior_to_exterior', 'zero_g_props'],
    story:
      'Inside the cramped airlock bay, Maya snaps her scratched white helmet latch shut before warning lights flicker. The heavy steel hatch slides open toward the silent orbital solar array. Out on the blinding gold panels, she clips her frayed orange tether to a bent rail while Earth spins lazily beneath her boots. One wrench slips free and drifts past the docking beacon.',
  },
  {
    id: 'fantasy_clockwork_library',
    genre: 'Fantasy',
    title: 'The Brass Index',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['multi_venue', 'accent_hue', 'lighting_shift'],
    story:
      'Elena climbs the towering clockwork library atrium beneath shafts of dusty amber light. Every shelf groans with iron gears until she pries open a teal velvet ledger on the lectern. Carrying the brass key down into the damp stone vault, she unlocks a lantern alcove glowing emerald green. Minutes later she steps onto the wind-swept rooftop terrace under pale violet twilight.',
  },
  {
    id: 'domestic_bakery_receipt',
    genre: 'Domestic',
    title: 'The Folded Bakery Receipt',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['grounded_venues', 'prop_handoff', 'outdoor_storefront'],
    story:
      'At dawn in his quiet apartment kitchen, Sam pockets a crumpled yellow receipt beside his ceramic mug. He walks down the wet sidewalk toward the corner bakery, where warm flour fogs the front glass. Inside, the baker slides a brown paper bag of cardamom buns across the marble counter. Outside on the sunny bench, Sam opens the bag and finds a handwritten phone number tucked inside.',
  },
  {
    id: 'mystery_train_compartment',
    genre: 'Mystery',
    title: 'Berth Seven on the Night Express',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['interior_transition', 'wardrobe_drift', 'dim_lighting'],
    story:
      'Rain streaks the sleeper car window while Clara drapes her damp navy trench coat beside the brass reading lamp. Someone slips a wax-sealed grey envelope beneath the narrow door. She hurries through the velvet dining car past untouched teacups and sleeping waiters. When the train brakes hard at the foggy station platform, a gloved figure steps into the yellow lamp halo and vanishes behind a stone pillar.',
  },
  {
    id: 'historical_lighthouse_1912',
    genre: 'Historical',
    title: 'Storm Watch, 1912',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['year_stamp', 'exterior_storm', 'period_props'],
    story:
      'In November 1912, keeper Arthur trims a heavy brass oil lamp high inside the glass lantern room. Atlantic waves smash against the jagged cliff exterior while salt spray blurs the narrow walkway outside. Wrapping a thick wool scarf over his oilskin coat, he climbs down to the soaked wooden harbor pier to haul in a drifting wooden rowboat before the beam sweeps across the dark bay.',
    yearStamp: true,
  },
  {
    id: 'thriller_subway_powerout',
    genre: 'Thriller',
    title: 'Last Train Out of Canal',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['underground_venue', 'emergency_lighting', 'crowd_free_tension'],
    story:
      'Fluorescent tubes die across the tiled subway concourse, plunging the turnstiles into harsh crimson emergency light. Devin sprints down the concrete stairs to the empty underground platform clutching his silver briefcase. Far down the dark tunnel, twin headlights freeze against dusty tracks without moving closer. He ducks through the rusted stairwell exit and bursts onto a slick downtown sidewalk lit by neon shop signs.',
  },
  {
    id: 'explainer_deep_sea_vents',
    genre: 'Explainer',
    title: 'Cities Two Miles Down',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['numeric_cues', 'vessel_to_abyss', 'science_explainer'],
    story:
      'On the steel research vessel deck at sunrise, engineers lower a bright yellow submersible over the choppy ocean rail. Inside the tiny titanium cabin, sonar screens count down past 2,400 meters in cold blue darkness. Beyond the thick acrylic viewport, black hydrothermal chimneys erupt inside pitch-dark abyssal water. Thousands of pale tube worms cluster tightly around scalding mineral plumes without a single ray of sunlight.',
  },
  {
    id: 'comedy_thrift_lamp',
    genre: 'Absurd Comedy',
    title: 'The Judgmental Desk Lamp',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['metaphor_trap', 'storefront_to_home', 'deadpan_humor'],
    story:
      'I bought a bent green banker lamp from a crowded thrift store clearance bin because it looked like a disappointed librarian. Carrying it through my cramped apartment hallway, the brass cord slapped my ankle like an angry snake. I set it beside my laptop inside the sunlit living room, flipped the pull chain, and watched its harsh spotlight judge my laundry mountain like a courtroom prosecutor.',
  },
  {
    id: 'survival_alpine_ridge',
    genre: 'Survival',
    title: 'Whiteout Above Timberline',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['weather_continuity', 'jacket_gear', 'exterior_progression'],
    story:
      'Inside the flapping nylon basecamp tent, Nora checks her cracked brass compass beneath a dim headlamp. She zips her padded burgundy parka and pushes out into the howling snow along the frozen granite ridge. Visibility shrinks to twenty paces as spindrift whips across her goggles. An hour later she drops below the cloud deck into a sheltered pine valley where pale morning sun warms her frozen knuckles.',
  },
  {
    id: 'slice_of_life_rooftop_garden',
    genre: 'Slice-of-Life',
    title: 'The Borrowed Fern',
    characterStyle: 'Low poly retro PS1 3D rendering',
    stressTags: ['three_venue_chain', 'gentle_lighting', 'held_object'],
    story:
      'Inside the quiet corner bookstore, Theo lifts a potted terracotta fern from the sunny windowsill before locking the brass bell door. He carries the damp pot into a narrow mirrored elevator lobby, shifting the weight against his corduroy jacket. When the doors slide open onto the rooftop greenhouse, warm afternoon light pours across cedar planter boxes as he sets the fern beside a row of tomato vines.',
  },
];

export interface HardCheckScore {
  totalBeats: number;
  cleanBeats: number;
  errorBeats: number;
  cleanBeatRate: number;
  errorFreeBeatRate: number;
  avgBeatSeconds: number;
  slowBeatCount: number;
  stubBeatCount: number;
  brokenSentenceCount: number;
  irViolationCount: number;
  auditorErrorCount: number;
  auditorWarningCount: number;
  irViolationsByCode: Record<string, number>;
  auditorIssuesByCode: Record<string, number>;
}

export interface BlindRubricSubscores {
  locationAccuracy: number;
  identityAndOutfit: number;
  propContinuity: number;
  framingAndLighting: number;
  visualClarity: number;
}

export interface BlindJudgeDefect {
  sceneIndex: number;
  beatIndex: number;
  issueType: string;
  reason: string;
}

export interface BlindJudgeScore {
  overallScore: number;
  subscores: BlindRubricSubscores;
  defects: BlindJudgeDefect[];
}

export interface ScriptEvalResult {
  scriptId: string;
  genre: string;
  title: string;
  mode: EvalMode;
  durationMs: number;
  error?: string;
  hard?: HardCheckScore;
  judge?: BlindJudgeScore;
  judgeError?: string;
  combinedAccuracy?: number;
}

export interface ModeEvalSummary {
  mode: EvalMode;
  scriptsAttempted: number;
  scriptsSucceeded: number;
  totalBeats: number;
  avgCleanBeatRate: number;
  avgErrorFreeBeatRate: number;
  avgBlindJudgeScore: number | null;
  avgCombinedAccuracy: number;
  avgBeatSeconds: number;
  totalIrViolations: number;
  totalAuditorErrors: number;
  totalAuditorWarnings: number;
  totalStubs: number;
  totalBrokenSentences: number;
  topIssueCodes: Array<{ code: string; count: number; source: 'ir' | 'auditor' | 'judge' }>;
}

export interface LiveEvalReport {
  timestamp: string;
  modelQuality: GeminiModelQuality;
  modeSelection: EvalModeSelection;
  judgeEnabled: boolean;
  scripts: ScriptEvalResult[];
  summaries: Partial<Record<EvalMode, ModeEvalSummary>>;
  offMinusOnAccuracyDelta: number | null;
}

const BLIND_RUBRIC_JUDGE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    overallScore: { type: 'number', description: '0-100 overall prompt visual accuracy score' },
    subscores: {
      type: 'object',
      properties: {
        locationAccuracy: { type: 'number', description: '0-20' },
        identityAndOutfit: { type: 'number', description: '0-20' },
        propContinuity: { type: 'number', description: '0-20' },
        framingAndLighting: { type: 'number', description: '0-20' },
        visualClarity: { type: 'number', description: '0-20' },
      },
      required: [
        'locationAccuracy',
        'identityAndOutfit',
        'propContinuity',
        'framingAndLighting',
        'visualClarity',
      ],
    },
    defects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sceneIndex: { type: 'number' },
          beatIndex: { type: 'number' },
          issueType: {
            type: 'string',
            enum: [
              'wrong_room',
              'metaphor_as_prop',
              'outfit_or_identity_drift',
              'misplaced_prop',
              'header_contradiction',
              'broken_prose',
              'other',
            ],
          },
          reason: { type: 'string' },
        },
        required: ['sceneIndex', 'beatIndex', 'issueType', 'reason'],
      },
    },
  },
  required: ['overallScore', 'subscores', 'defects'],
};

const BlindJudgeResponseSchema = z.looseObject({
  overallScore: z.number(),
  subscores: z.looseObject({
    locationAccuracy: z.number(),
    identityAndOutfit: z.number(),
    propContinuity: z.number(),
    framingAndLighting: z.number(),
    visualClarity: z.number(),
  }),
  defects: z
    .array(
      z.looseObject({
        sceneIndex: z.union([z.number(), z.string()]),
        beatIndex: z.union([z.number(), z.string()]),
        issueType: z.string(),
        reason: z.string(),
      })
    )
    .default([]),
});

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
}

function extractPromptBodyForChecks(prompt: string): string {
  const withoutDetails = prompt.split(/\bDetails\s*:/i)[0] || prompt;
  return withoutDetails
    .replace(/Vertical\s+9:16[\s\S]*$/i, '')
    .replace(/--ar\s+\d+:\d+/gi, '')
    .trim();
}

function isLikelyStubBeat(beat: Beat): boolean {
  if (/stamp|title/i.test(beat.visualJob || '') || Boolean(beat.yearStamp)) {
    return false;
  }
  const body = extractPromptBodyForChecks(beat.imagePrompt || '');
  if (!body) return true;
  const words = body.split(/\s+/).filter(Boolean).length;
  const isDetail = beat.view === 'detail' || /detail|macro|close-up/i.test(beat.shotType || '');
  return words < (isDetail ? 12 : 16);
}

function buildEmptyBibleFallback(result: StoryGenerationResult): StoryBible {
  return (
    result.storyBible || {
      worldStyle: result.styleProfile?.artStyle || '',
      styleTag: result.styleProfile?.styleTag || '',
      colorPalette: result.styleProfile?.colorPalette || '',
      lighting: result.styleProfile?.lighting || '',
      era: result.styleProfile?.era || '',
      events: [],
      withheld: [],
      forbidden: [],
      styleFamily: result.styleProfile?.styleFamily || 'stylized_3d',
      assumptions: [],
      cast: [],
      locations: [],
      props: [],
      whereabouts: [],
    }
  );
}

/**
 * Zero-API deterministic + Scene-Graph IR scorer for any generated storyboard.
 */
export function scoreStoryboardHardChecks(result: StoryGenerationResult): HardCheckScore {
  const scenes: Scene[] = Array.isArray(result.scenes) ? result.scenes : [];
  const bible = buildEmptyBibleFallback(result);
  const irViolationsByCode: Record<string, number> = {};
  const auditorIssuesByCode: Record<string, number> = {};

  let totalBeats = 0;
  let totalBeatSeconds = 0;
  let slowBeatCount = 0;
  let stubBeatCount = 0;
  let brokenSentenceCount = 0;
  let irViolationCount = 0;

  const flaggedBeats = new Set<string>();
  const errorBeatsSet = new Set<string>();
  const completedSoFar: Scene[] = [];

  for (const sc of scenes) {
    const ledger = buildCumulativeStateLedger(completedSoFar, bible);
    for (const beat of sc.beats || []) {
      totalBeats++;
      const beatKey = `${sc.index}:${beat.beatIndex}`;
      const sec = Number(beat.estimatedSeconds) || 0;
      totalBeatSeconds += sec;
      if (sec > 3.5) {
        slowBeatCount++;
      }

      if (isLikelyStubBeat(beat)) {
        stubBeatCount++;
        flaggedBeats.add(beatKey);
        errorBeatsSet.add(beatKey);
      }

      const body = extractPromptBodyForChecks(beat.imagePrompt || '');
      const sentences = body
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.split(/\s+/).length >= 4);
      if (sentences.some((s) => isSentenceBrokenOrCutoff(s))) {
        brokenSentenceCount++;
        flaggedBeats.add(beatKey);
      }

      const ir = extractSceneGraphIRFromBeat(beat, sc, bible);
      const violations = assertSceneGraphIRInvariants(ir, bible, ledger);
      for (const v of violations) {
        irViolationCount++;
        irViolationsByCode[v.code] = (irViolationsByCode[v.code] || 0) + 1;
        flaggedBeats.add(beatKey);
        errorBeatsSet.add(beatKey);
      }
    }
    completedSoFar.push(sc);
  }

  const auditorIssues = validateContinuityAndLedger(scenes, bible, 'image', {
    yearStampEnabled: result.yearStamp !== false,
  });
  let auditorErrorCount = 0;
  let auditorWarningCount = 0;
  for (const issue of auditorIssues) {
    const beatKey = `${issue.sceneIndex}:${issue.beatIndex}`;
    auditorIssuesByCode[issue.code] = (auditorIssuesByCode[issue.code] || 0) + 1;
    flaggedBeats.add(beatKey);
    if (isErrorSeverityIssue(issue)) {
      auditorErrorCount++;
      errorBeatsSet.add(beatKey);
    } else {
      auditorWarningCount++;
    }
  }

  const cleanBeats = Math.max(0, totalBeats - flaggedBeats.size);
  const errorBeats = Math.min(totalBeats, errorBeatsSet.size);
  const round1 = (v: number) => Math.round(v * 10) / 10;

  return {
    totalBeats,
    cleanBeats,
    errorBeats,
    cleanBeatRate: totalBeats > 0 ? round1((cleanBeats / totalBeats) * 100) : 0,
    errorFreeBeatRate: totalBeats > 0 ? round1(((totalBeats - errorBeats) / totalBeats) * 100) : 0,
    avgBeatSeconds: totalBeats > 0 ? Math.round((totalBeatSeconds / totalBeats) * 100) / 100 : 0,
    slowBeatCount,
    stubBeatCount,
    brokenSentenceCount,
    irViolationCount,
    auditorErrorCount,
    auditorWarningCount,
    irViolationsByCode,
    auditorIssuesByCode,
  };
}

/**
 * 1-call BLIND fresh-eyes rubric judge.
 * Sees ONLY narration lines + final compiled prompts (never the Story Bible).
 */
export async function scoreStoryboardWithBlindJudge(
  scenes: Scene[],
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void
): Promise<BlindJudgeScore> {
  const blindStoryboard = scenes
    .map((sc) => {
      const beatLines = (sc.beats || []).map(
        (b) => `  S${sc.index}B${b.beatIndex}: ${b.imagePrompt || '(empty)'}`
      );
      return `Scene ${sc.index} Narration: "${sc.narratorLine}"\n${beatLines.join('\n')}`;
    })
    .join('\n\n');

  const prompt = `You are an impartial, first-time quality reviewer grading finished text-to-image storyboard prompts.
You have NO Story Bible — evaluate ONLY the narration and final image prompts below.

Score each dimension from 0 to 20 (be strict and realistic, do not inflate scores):
- locationAccuracy (0-20): Every beat sits in the right room/venue matching narration; no sudden unmotivated room jumps or indoor/outdoor swaps.
- identityAndOutfit (0-20): Characters keep consistent face, age, hair, and garment colors across beats; no unexplained outfit drift or phantom unmentioned characters.
- propContinuity (0-20): Held/worn props match narration and stay consistent; metaphors/stains are NOT turned into literal solid props; indoor-only items do not appear oddly outdoors.
- framingAndLighting (0-20): Shots/angles are physically possible (no inanimate over-the-shoulder, no full-body extreme close-up) and lighting matches interior/exterior/time-of-day.
- visualClarity (0-20): Clean grammatical sentences, no truncated fragments, no empty/stub prompts, clear single visual action per beat.

Set overallScore (0-100) equal to the sum of the 5 subscores.
List up to 10 concrete defects found (return [] if none).

STORYBOARD:
${blindStoryboard}`;

  const raw = await executeGeminiSchemaCall<z.infer<typeof BlindJudgeResponseSchema>>({
    apiKey,
    prompt,
    modelQuality,
    responseSchema: BLIND_RUBRIC_JUDGE_SCHEMA,
    zodSchema: BlindJudgeResponseSchema,
    temperature: 0.1,
    thinkingLevel: 'low',
    errorContext: 'Blind rubric judge',
    userSignal,
    onStatusMessage,
    timeoutMs: 90000,
  });

  const subscores: BlindRubricSubscores = {
    locationAccuracy: clamp(Math.round(raw.subscores.locationAccuracy), 0, 20),
    identityAndOutfit: clamp(Math.round(raw.subscores.identityAndOutfit), 0, 20),
    propContinuity: clamp(Math.round(raw.subscores.propContinuity), 0, 20),
    framingAndLighting: clamp(Math.round(raw.subscores.framingAndLighting), 0, 20),
    visualClarity: clamp(Math.round(raw.subscores.visualClarity), 0, 20),
  };
  const sum =
    subscores.locationAccuracy +
    subscores.identityAndOutfit +
    subscores.propContinuity +
    subscores.framingAndLighting +
    subscores.visualClarity;

  const defects: BlindJudgeDefect[] = (raw.defects || [])
    .map((d) => ({
      sceneIndex: Number(d.sceneIndex),
      beatIndex: Number(d.beatIndex),
      issueType: String(d.issueType || 'other'),
      reason: String(d.reason || '').trim(),
    }))
    .filter((d) => Number.isFinite(d.sceneIndex) && Number.isFinite(d.beatIndex) && d.reason)
    .slice(0, 10);

  return {
    overallScore: clamp(sum, 0, 100),
    subscores,
    defects,
  };
}

/**
 * Blends objective hard-check clean-beat rate (60%) with blind judge score (40%).
 */
export function computeBlendedAccuracy(
  hard: HardCheckScore,
  judge?: BlindJudgeScore
): number {
  const blended = judge ? hard.cleanBeatRate * 0.6 + judge.overallScore * 0.4 : hard.cleanBeatRate;
  return Math.round(blended * 10) / 10;
}

export function buildEvalRequestForScript(
  script: EvalCorpusScript,
  mode: EvalMode,
  modelQuality: GeminiModelQuality = 'standard'
): GenerateStoryRequest {
  return {
    story: script.story,
    characterStyle: script.characterStyle,
    format: 'short',
    platform: 'tiktok',
    durationMode: 'automatic',
    generationMode: 'image',
    modelQuality,
    beatMode: 'automatic',
    storyMode: 'auto',
    yearStamp: script.yearStamp ?? false,
    quotaSaverMode: mode === 'on',
  };
}

function summarizeMode(mode: EvalMode, results: ScriptEvalResult[]): ModeEvalSummary | undefined {
  const modeRuns = results.filter((r) => r.mode === mode);
  if (modeRuns.length === 0) return undefined;
  const succeeded = modeRuns.filter((r) => !r.error && r.hard);
  const issueMap = new Map<string, { code: string; count: number; source: 'ir' | 'auditor' | 'judge' }>();

  let totalBeats = 0;
  let sumCleanRate = 0;
  let sumErrorFreeRate = 0;
  let sumJudge = 0;
  let judgeCount = 0;
  let sumCombined = 0;
  let sumBeatSecondsWeighted = 0;
  let totalIrViolations = 0;
  let totalAuditorErrors = 0;
  let totalAuditorWarnings = 0;
  let totalStubs = 0;
  let totalBrokenSentences = 0;

  for (const r of succeeded) {
    const h = r.hard!;
    totalBeats += h.totalBeats;
    sumCleanRate += h.cleanBeatRate;
    sumErrorFreeRate += h.errorFreeBeatRate;
    sumCombined += r.combinedAccuracy ?? h.cleanBeatRate;
    sumBeatSecondsWeighted += h.avgBeatSeconds * h.totalBeats;
    totalIrViolations += h.irViolationCount;
    totalAuditorErrors += h.auditorErrorCount;
    totalAuditorWarnings += h.auditorWarningCount;
    totalStubs += h.stubBeatCount;
    totalBrokenSentences += h.brokenSentenceCount;

    if (r.judge) {
      sumJudge += r.judge.overallScore;
      judgeCount++;
      for (const d of r.judge.defects) {
        const key = `judge:${d.issueType}`;
        const prev = issueMap.get(key) || { code: d.issueType, count: 0, source: 'judge' as const };
        prev.count++;
        issueMap.set(key, prev);
      }
    }
    for (const [code, count] of Object.entries(h.irViolationsByCode)) {
      const key = `ir:${code}`;
      const prev = issueMap.get(key) || { code, count: 0, source: 'ir' as const };
      prev.count += count;
      issueMap.set(key, prev);
    }
    for (const [code, count] of Object.entries(h.auditorIssuesByCode)) {
      const key = `auditor:${code}`;
      const prev = issueMap.get(key) || { code, count: 0, source: 'auditor' as const };
      prev.count += count;
      issueMap.set(key, prev);
    }
  }

  const denom = succeeded.length || 1;
  const round1 = (v: number) => Math.round(v * 10) / 10;

  return {
    mode,
    scriptsAttempted: modeRuns.length,
    scriptsSucceeded: succeeded.length,
    totalBeats,
    avgCleanBeatRate: succeeded.length > 0 ? round1(sumCleanRate / denom) : 0,
    avgErrorFreeBeatRate: succeeded.length > 0 ? round1(sumErrorFreeRate / denom) : 0,
    avgBlindJudgeScore: judgeCount > 0 ? round1(sumJudge / judgeCount) : null,
    avgCombinedAccuracy: succeeded.length > 0 ? round1(sumCombined / denom) : 0,
    avgBeatSeconds: totalBeats > 0 ? Math.round((sumBeatSecondsWeighted / totalBeats) * 100) / 100 : 0,
    totalIrViolations,
    totalAuditorErrors,
    totalAuditorWarnings,
    totalStubs,
    totalBrokenSentences,
    topIssueCodes: Array.from(issueMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}

export async function runLiveEvalSuite(options: {
  apiKey: string;
  scripts?: readonly EvalCorpusScript[];
  modeSelection?: EvalModeSelection;
  modelQuality?: GeminiModelQuality;
  includeBlindJudge?: boolean;
  userSignal?: AbortSignal;
  onProgress?: (msg: string) => void;
}): Promise<LiveEvalReport> {
  const {
    apiKey,
    scripts = UNSEEN_EVAL_CORPUS,
    modeSelection = 'both',
    modelQuality = 'standard',
    includeBlindJudge = true,
    userSignal,
    onProgress,
  } = options;

  const modes: EvalMode[] =
    modeSelection === 'both' ? ['on', 'off'] : [modeSelection];

  const results: ScriptEvalResult[] = [];
  const totalRuns = scripts.length * modes.length;
  let runIdx = 0;

  for (const script of scripts) {
    for (const mode of modes) {
      if (userSignal?.aborted) break;
      runIdx++;
      onProgress?.(
        `[${runIdx}/${totalRuns}] Running "${script.title}" (${script.genre}) — Low-Call ${mode.toUpperCase()}...`
      );
      const started = Date.now();
      const entry: ScriptEvalResult = {
        scriptId: script.id,
        genre: script.genre,
        title: script.title,
        mode,
        durationMs: 0,
      };
      try {
        const req = buildEvalRequestForScript(script, mode, modelQuality);
        const generated = await executeDirectPipeline(
          req,
          apiKey,
          userSignal,
          (status) => onProgress?.(`  -> ${status}`)
        );
        const hard = scoreStoryboardHardChecks(generated);
        entry.hard = hard;

        if (includeBlindJudge && !userSignal?.aborted) {
          try {
            entry.judge = await scoreStoryboardWithBlindJudge(
              generated.scenes,
              apiKey,
              modelQuality,
              userSignal,
              (status) => onProgress?.(`  -> ${status}`)
            );
          } catch (judgeErr) {
            entry.judgeError = judgeErr instanceof Error ? judgeErr.message : String(judgeErr);
          }
        }
        entry.combinedAccuracy = computeBlendedAccuracy(hard, entry.judge);
      } catch (err) {
        entry.error = err instanceof Error ? err.message : String(err);
      } finally {
        entry.durationMs = Date.now() - started;
        results.push(entry);
      }
    }
  }

  const onSummary = summarizeMode('on', results);
  const offSummary = summarizeMode('off', results);
  const summaries: Partial<Record<EvalMode, ModeEvalSummary>> = {};
  if (onSummary) summaries.on = onSummary;
  if (offSummary) summaries.off = offSummary;

  const offMinusOnAccuracyDelta =
    onSummary && offSummary && onSummary.scriptsSucceeded > 0 && offSummary.scriptsSucceeded > 0
      ? Math.round((offSummary.avgCombinedAccuracy - onSummary.avgCombinedAccuracy) * 10) / 10
      : null;

  return {
    timestamp: new Date().toISOString(),
    modelQuality,
    modeSelection,
    judgeEnabled: includeBlindJudge,
    scripts: results,
    summaries,
    offMinusOnAccuracyDelta,
  };
}

export function formatEvalReportMarkdown(report: LiveEvalReport): string {
  const lines: string[] = [];
  lines.push('# StoryFrame Phase C — Live Unseen-Script Evaluation Report');
  lines.push('');
  lines.push(`- **Timestamp:** ${report.timestamp}`);
  lines.push(`- **Model Quality:** ${report.modelQuality}`);
  lines.push(`- **Modes Tested:** ${report.modeSelection}`);
  lines.push(`- **Blind Fresh-Eyes Judge:** ${report.judgeEnabled ? 'Enabled (60% hard / 40% judge)' : 'Disabled (100% hard)'}`);
  if (report.offMinusOnAccuracyDelta !== null) {
    const sign = report.offMinusOnAccuracyDelta >= 0 ? '+' : '';
    lines.push(`- **Low-Call OFF vs ON Delta:** ${sign}${report.offMinusOnAccuracyDelta}%`);
  }
  lines.push('');

  lines.push('## Mode Summary');
  lines.push('| Mode | Scripts OK | Total Beats | Avg Pace (s) | Clean-Beat % | Error-Free % | Blind Judge | Combined Accuracy | IR Violations | Auditor Err/Warn | Stubs | Broken |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const mode of ['on', 'off'] as const) {
    const s = report.summaries[mode];
    if (!s) continue;
    lines.push(
      `| Low-Call ${mode.toUpperCase()} | ${s.scriptsSucceeded}/${s.scriptsAttempted} | ${s.totalBeats} | ${s.avgBeatSeconds}s | ${s.avgCleanBeatRate}% | ${s.avgErrorFreeBeatRate}% | ${s.avgBlindJudgeScore !== null ? `${s.avgBlindJudgeScore}/100` : 'n/a'} | **${s.avgCombinedAccuracy}%** | ${s.totalIrViolations} | ${s.totalAuditorErrors}/${s.totalAuditorWarnings} | ${s.totalStubs} | ${s.totalBrokenSentences} |`
    );
  }
  lines.push('');

  lines.push('## Per-Script Results');
  lines.push('| Genre | Script | Mode | Beats | Pace | Clean % | Judge | Accuracy | Status |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const r of report.scripts) {
    if (r.error) {
      lines.push(`| ${r.genre} | ${r.title} | ${r.mode.toUpperCase()} | - | - | - | - | - | ERROR: ${r.error.replace(/\|/g, '/')} |`);
      continue;
    }
    const h = r.hard!;
    lines.push(
      `| ${r.genre} | ${r.title} | ${r.mode.toUpperCase()} | ${h.totalBeats} | ${h.avgBeatSeconds}s | ${h.cleanBeatRate}% | ${r.judge ? `${r.judge.overallScore}/100` : r.judgeError ? 'err' : 'n/a'} | ${r.combinedAccuracy ?? h.cleanBeatRate}% | ${h.irViolationCount === 0 && h.auditorErrorCount === 0 && h.stubBeatCount === 0 ? 'CLEAN' : 'ISSUES'} |`
    );
  }
  lines.push('');

  for (const mode of ['on', 'off'] as const) {
    const s = report.summaries[mode];
    if (!s || s.topIssueCodes.length === 0) continue;
    lines.push(`## Top Failure Categories — Low-Call ${mode.toUpperCase()}`);
    for (const item of s.topIssueCodes) {
      lines.push(`- \`[${item.source}] ${item.code}\`: ${item.count}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
