import { z } from 'zod';
import type {
  Beat,
  GeminiModelQuality,
  GenerationMode,
  GenerateStoryRequest,
  Scene,
  StoryBible,
  StoryGenerationResult,
} from '../../src/types';
import { executeDirectPipeline } from '../../src/services/directPipeline';
import { executeGeminiSchemaCall } from '../../src/services/geminiApi';
import { generateProductionMarkdown } from '../../src/services/markdownExport';
import { stripLightingFromArtStyle } from '../../src/services/textSanitizers';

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
  shortBeatCount: number;
  videoClipDurationIssues: number;
  stubBeatCount: number;
  brokenSentenceCount: number;
  irViolationCount: number;
  auditorErrorCount: number;
  auditorWarningCount: number;
  irViolationsByCode: Record<string, number>;
  auditorIssuesByCode: Record<string, number>;
  // Current Flow export-format checks
  missingFlowHeaders: string[];
  exactNameMisses: number;
  videoArLeaks: number;
  artStyleLightingLeaks: number;
  proseCorruptionHits: number;
  wideEyeLevelOpeningShare: number;
  consecutiveRepeatRuns: number;
}

export interface BlindRubricSubscores {
  visualProof: number;
  framingVariety: number;
  stateConsistency: number;
  promptPurity: number;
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
  generationMode: GenerationMode;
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
  totalExactNameMisses: number;
  totalVideoArLeaks: number;
  totalArtStyleLightingLeaks: number;
  totalProseCorruptions: number;
  avgWideEyeLevelOpeningShare: number;
  totalConsecutiveRepeatRuns: number;
  topIssueCodes: Array<{ code: string; count: number; source: 'ir' | 'auditor' | 'judge' }>;
}

export interface LiveEvalReport {
  timestamp: string;
  generationMode: GenerationMode;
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
    overallScore: { type: 'number', description: '0-100 overall score (sum of 4 subscores)' },
    subscores: {
      type: 'object',
      properties: {
        visualProof: { type: 'number', description: '0-25 concrete visual proof of narration claims' },
        framingVariety: { type: 'number', description: '0-25 shot size and camera angle variety' },
        stateConsistency: { type: 'number', description: '0-25 beat-level active state consistency and boundaries' },
        promptPurity: { type: 'number', description: '0-25 clean prose, no baked-in lighting, pure video motion prompt' },
      },
      required: ['visualProof', 'framingVariety', 'stateConsistency', 'promptPurity'],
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
              'missing_visual_proof',
              'repetitive_framing',
              'state_bleed',
              'video_motion_impurity',
              'lighting_in_style',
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
    visualProof: z.number(),
    framingVariety: z.number(),
    stateConsistency: z.number(),
    promptPurity: z.number(),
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

const FLOW_HEADERS = [
  '## Visual Style Profile',
  '## Cast Continuity Sheet',
  '## Location Continuity Sheet',
  '## Prop Continuity Sheet',
] as const;

const PROSE_CORRUPTION_RE =
  /mid-(?:surging|running|walking|rushing|advancing|moving) forward|tilted forward(?:\s+through|\s+across|\s+into|\s+along|\s+toward)|\blowers brow while staring at\s+(?:for|by)\b|\bin a opens mouth wide\b|\bmouth open wide with one arm raised expression\b|\bwearing a dark,|\boccupies the with\b|\bcluttered The protagonist\b|\bMummy facing the Mummy\b|\b(\w+)\s+facing the\s+\1\b|\b(?:a|an|the)\s+(?:a|an|the)\b/gi;

function bumpCode(map: Record<string, number>, code: string, by = 1): void {
  map[code] = (map[code] || 0) + by;
}

function escapeNameRe(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsExactName(text: string, name: string): boolean {
  const clean = name.trim();
  if (!clean) return true;
  const re = new RegExp(`(?<![a-z0-9])${escapeNameRe(clean)}(?![a-z0-9])`, 'i');
  return re.test(text);
}

/**
 * Zero-API deterministic checker for the current Google Flow export format (Image & Video).
 */
export function scoreStoryboardHardChecks(
  result: StoryGenerationResult,
  generationModeOverride?: GenerationMode
): HardCheckScore {
  const scenes: Scene[] = Array.isArray(result.scenes) ? result.scenes : [];
  const bible = buildEmptyBibleFallback(result);
  const mode: GenerationMode = generationModeOverride ?? result.generationMode ?? 'image';
  const irViolationsByCode: Record<string, number> = {};
  const auditorIssuesByCode: Record<string, number> = {};

  const castById = new Map<string, string>();
  for (const c of bible.cast || []) {
    if (c?.id && c?.name) castById.set(c.id, c.name);
  }
  const locById = new Map<string, string>();
  for (const l of bible.locations || []) {
    if (l?.id && l?.name) locById.set(l.id, l.name);
  }

  // 1. Exported Flow Markdown header check
  const exportedMd = generateProductionMarkdown(
    { ...result, generationMode: mode },
    'short',
    'tiktok'
  );
  const missingFlowHeaders = FLOW_HEADERS.filter((h) => !exportedMd.includes(h));
  if (missingFlowHeaders.length > 0) {
    bumpCode(irViolationsByCode, 'missing_flow_header', missingFlowHeaders.length);
  }

  // 2. Art Style lighting leak check
  const rawArtStyle = (result.styleProfile?.artStyle || '').trim();
  const artStyleLightingLeaks =
    rawArtStyle && stripLightingFromArtStyle(rawArtStyle) !== rawArtStyle ? 1 : 0;
  if (artStyleLightingLeaks > 0) {
    bumpCode(irViolationsByCode, 'lighting_in_art_style', artStyleLightingLeaks);
  }

  let totalBeats = 0;
  let totalBeatSeconds = 0;
  let slowBeatCount = 0;
  let shortBeatCount = 0;
  let videoClipDurationIssues = 0;
  let stubBeatCount = 0;
  let brokenSentenceCount = 0;
  let exactNameMisses = 0;
  let videoArLeaks = 0;
  let proseCorruptionHits = 0;

  let openingScenesCount = 0;
  let wideEyeLevelOpenings = 0;
  let prevShotKey = '';
  let runLen = 0;
  let consecutiveRepeatRuns = 0;

  const flaggedBeats = new Set<string>();
  const errorBeatsSet = new Set<string>();
  const maxVideoClipSec = (Number(result.targetVideoDuration) || 8) + 0.5;

  for (const sc of scenes) {
    const beats = sc.beats || [];
    if (beats.length > 0) {
      openingScenesCount++;
      const firstShot = (beats[0].shotType || '').toLowerCase();
      const firstAngle = (beats[0].cameraAngle || '').toLowerCase();
      if (/wide\s+establishing|\bwide\b/.test(firstShot) && /eye[\s-]*level/.test(firstAngle)) {
        wideEyeLevelOpenings++;
      }
    }

    for (const beat of beats) {
      totalBeats++;
      const beatKey = `${sc.index}:${beat.beatIndex}`;
      const sec = Number(beat.estimatedSeconds) || 0;
      totalBeatSeconds += sec;

      if (mode === 'image') {
        if (sec > 3.5) slowBeatCount++;
        if (sec > 0 && sec < 1.8) {
          shortBeatCount++;
          bumpCode(auditorIssuesByCode, 'short_image_beat');
        }
      } else {
        if (sec <= 0 || sec > maxVideoClipSec) {
          videoClipDurationIssues++;
          bumpCode(auditorIssuesByCode, 'video_clip_duration');
          flaggedBeats.add(beatKey);
          errorBeatsSet.add(beatKey);
        }
      }

      const primaryStill =
        mode === 'video' ? beat.startFramePrompt || beat.imagePrompt || '' : beat.imagePrompt || '';

      if (isLikelyStubBeat({ ...beat, imagePrompt: primaryStill })) {
        stubBeatCount++;
        bumpCode(irViolationsByCode, 'stub_beat');
        flaggedBeats.add(beatKey);
        errorBeatsSet.add(beatKey);
      }

      // Exact Continuity Sheet name matching for attached cast/location IDs
      const missingNames: string[] = [];
      for (const cid of beat.castIds || []) {
        const cname = castById.get(cid);
        if (cname && !containsExactName(primaryStill, cname)) {
          missingNames.push(cname);
        }
      }
      if (beat.locationId) {
        const lname = locById.get(beat.locationId);
        const isClose = /close[\s-]+up|insert|detail/i.test(beat.shotType || '');
        if (lname && !isClose && !containsExactName(primaryStill, lname)) {
          missingNames.push(lname);
        }
      }
      if (missingNames.length > 0) {
        exactNameMisses += missingNames.length;
        bumpCode(irViolationsByCode, 'exact_name_miss', missingNames.length);
        flaggedBeats.add(beatKey);
        errorBeatsSet.add(beatKey);
      }

      // Video Flow Motion Prompt --ar leak check
      if (mode === 'video') {
        const motion = beat.i2vMotionPrompt || '';
        if (/--ar\s+\d+:\d+/i.test(motion)) {
          videoArLeaks++;
          bumpCode(irViolationsByCode, 'video_motion_ar_leak');
          flaggedBeats.add(beatKey);
          errorBeatsSet.add(beatKey);
        }
      }

      // Prose corruption check (including "tilted forward" regression)
      const combinedText = `${primaryStill}\n${mode === 'video' ? beat.i2vMotionPrompt || '' : ''}`;
      const hits = combinedText.match(PROSE_CORRUPTION_RE) || [];
      if (hits.length > 0) {
        proseCorruptionHits += hits.length;
        brokenSentenceCount += hits.length;
        bumpCode(irViolationsByCode, 'prose_corruption', hits.length);
        flaggedBeats.add(beatKey);
        errorBeatsSet.add(beatKey);
      }

      // Consecutive shot/angle repeat run tracking (3+ identical in a row)
      const shotKey = `${(beat.shotType || '').trim().toLowerCase()}|${(beat.cameraAngle || '').trim().toLowerCase()}`;
      if (shotKey !== '|' && shotKey === prevShotKey) {
        runLen++;
        if (runLen === 3) {
          consecutiveRepeatRuns++;
          bumpCode(auditorIssuesByCode, 'consecutive_shot_repeat');
          flaggedBeats.add(beatKey);
        }
      } else {
        prevShotKey = shotKey;
        runLen = 1;
      }
    }
  }

  // Also verify rendered Markdown Flow Motion Prompt lines contain zero --ar flags
  if (mode === 'video') {
    const mdMotionLines = exportedMd.match(/^\s*-\s*\*\*Flow Motion Prompt:\*\*\s*(.+)$/gim) || [];
    for (const line of mdMotionLines) {
      if (/--ar\s+\d+:\d+/i.test(line)) {
        videoArLeaks++;
        bumpCode(irViolationsByCode, 'video_motion_ar_leak_md');
      }
    }
  }

  const irViolationCount = Object.values(irViolationsByCode).reduce((a, b) => a + b, 0);
  const auditorWarningCount = Object.values(auditorIssuesByCode).reduce((a, b) => a + b, 0);
  const auditorErrorCount = errorBeatsSet.size;

  const cleanBeats = Math.max(0, totalBeats - flaggedBeats.size);
  const errorBeats = Math.min(totalBeats, errorBeatsSet.size);
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const wideEyeLevelOpeningShare =
    openingScenesCount > 0 ? round1((wideEyeLevelOpenings / openingScenesCount) * 100) : 0;

  return {
    totalBeats,
    cleanBeats,
    errorBeats,
    cleanBeatRate: totalBeats > 0 ? round1((cleanBeats / totalBeats) * 100) : 0,
    errorFreeBeatRate: totalBeats > 0 ? round1(((totalBeats - errorBeats) / totalBeats) * 100) : 0,
    avgBeatSeconds: totalBeats > 0 ? Math.round((totalBeatSeconds / totalBeats) * 100) / 100 : 0,
    slowBeatCount,
    shortBeatCount,
    videoClipDurationIssues,
    stubBeatCount,
    brokenSentenceCount,
    irViolationCount,
    auditorErrorCount,
    auditorWarningCount,
    irViolationsByCode,
    auditorIssuesByCode,
    missingFlowHeaders,
    exactNameMisses,
    videoArLeaks,
    artStyleLightingLeaks,
    proseCorruptionHits,
    wideEyeLevelOpeningShare,
    consecutiveRepeatRuns,
  };
}

/**
 * Builds the blind fresh-eyes rubric judge prompt (exported so callers can inspect or reuse without triggering live API calls).
 */
export function buildRubricJudgePrompt(
  scenes: Scene[],
  generationMode: GenerationMode = 'image'
): string {
  const isVideo = generationMode === 'video';
  const blindStoryboard = scenes
    .map((sc) => {
      const beatLines = (sc.beats || []).map((b) => {
        if (isVideo) {
          return `  S${sc.index}B${b.beatIndex} [${b.estimatedSeconds}s]: Start Frame: ${b.startFramePrompt || b.imagePrompt || '(empty)'}\n    Flow Motion: ${b.i2vMotionPrompt || '(empty)'}`;
        }
        return `  S${sc.index}B${b.beatIndex} [${b.estimatedSeconds}s]: ${b.imagePrompt || '(empty)'}`;
      });
      return `Scene ${sc.index} Narration: "${sc.narratorLine}"\n${beatLines.join('\n')}`;
    })
    .join('\n\n');

  const modeLabel = isVideo ? 'text-to-video (Start Frame + Flow Motion)' : 'text-to-image';
  const purityNote = isVideo
    ? 'Clean grammar, zero lighting phrases baked into Art Style, and Flow Motion Prompt stays pure (camera move, action, pacing, ambient sound only — zero `--ar` flags, zero re-described static outfits/rooms).'
    : 'Clean grammar, no truncated fragments, no stub prompts, and zero lighting phrases baked into Art Style.';

  return `You are an impartial, first-time quality reviewer grading finished ${modeLabel} storyboard prompts.
You have NO Story Bible — evaluate ONLY the narration and final prompts below.

Score each dimension from 0 to 25 (be strict and realistic, do not inflate scores):
- visualProof (0-25): Every beat shows concrete visual evidence for its narration claim; metaphors are not literalized as props.
- framingVariety (0-25): Shot sizes and camera angles vary purposefully across scenes without monotonous Wide Establishing + eye-level repetition.
- stateConsistency (0-25): Beat-level active states (poses, injuries, weather, open/closed props) match narration and end cleanly when narration moves on.
- promptPurity (0-25): ${purityNote}

Set overallScore (0-100) equal to the sum of the 4 subscores.
List up to 10 concrete defects found (return [] if none).

STORYBOARD:
${blindStoryboard}`;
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
  onStatusMessage?: (msg: string) => void,
  generationMode: GenerationMode = 'image'
): Promise<BlindJudgeScore> {
  const prompt = buildRubricJudgePrompt(scenes, generationMode);

  const raw = await executeGeminiSchemaCall<z.infer<typeof BlindJudgeResponseSchema>>({
    apiKey,
    prompt,
    modelQuality,
    responseSchema: BLIND_RUBRIC_JUDGE_SCHEMA,
    zodSchema: BlindJudgeResponseSchema,
    thinkingLevel: 'low',
    errorContext: 'Blind rubric judge',
    userSignal,
    onStatusMessage,
    timeoutMs: 90000,
  });

  const subscores: BlindRubricSubscores = {
    visualProof: clamp(Math.round(raw.subscores.visualProof), 0, 25),
    framingVariety: clamp(Math.round(raw.subscores.framingVariety), 0, 25),
    stateConsistency: clamp(Math.round(raw.subscores.stateConsistency), 0, 25),
    promptPurity: clamp(Math.round(raw.subscores.promptPurity), 0, 25),
  };
  const sum =
    subscores.visualProof +
    subscores.framingVariety +
    subscores.stateConsistency +
    subscores.promptPurity;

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
  modelQuality: GeminiModelQuality = 'standard',
  generationMode: GenerationMode = 'image',
  targetVideoDuration = 5
): GenerateStoryRequest {
  return {
    story: script.story,
    characterStyle: script.characterStyle,
    format: 'short',
    platform: 'tiktok',
    durationMode: 'automatic',
    generationMode,
    ...(generationMode === 'video' ? { targetVideoDuration } : {}),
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
  let totalExactNameMisses = 0;
  let totalVideoArLeaks = 0;
  let totalArtStyleLightingLeaks = 0;
  let totalProseCorruptions = 0;
  let sumWideEyeLevelOpeningShare = 0;
  let totalConsecutiveRepeatRuns = 0;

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
    totalExactNameMisses += h.exactNameMisses;
    totalVideoArLeaks += h.videoArLeaks;
    totalArtStyleLightingLeaks += h.artStyleLightingLeaks;
    totalProseCorruptions += h.proseCorruptionHits;
    sumWideEyeLevelOpeningShare += h.wideEyeLevelOpeningShare;
    totalConsecutiveRepeatRuns += h.consecutiveRepeatRuns;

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
    totalExactNameMisses,
    totalVideoArLeaks,
    totalArtStyleLightingLeaks,
    totalProseCorruptions,
    avgWideEyeLevelOpeningShare: succeeded.length > 0 ? round1(sumWideEyeLevelOpeningShare / denom) : 0,
    totalConsecutiveRepeatRuns,
    topIssueCodes: Array.from(issueMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}

export async function runLiveEvalSuite(options: {
  apiKey: string;
  scripts?: readonly EvalCorpusScript[];
  modeSelection?: EvalModeSelection;
  generationMode?: GenerationMode;
  targetVideoDuration?: number;
  modelQuality?: GeminiModelQuality;
  includeBlindJudge?: boolean;
  userSignal?: AbortSignal;
  onProgress?: (msg: string) => void;
}): Promise<LiveEvalReport> {
  const {
    apiKey,
    scripts = UNSEEN_EVAL_CORPUS,
    modeSelection = 'both',
    generationMode = 'image',
    targetVideoDuration = 5,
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
        `[${runIdx}/${totalRuns}] Running "${script.title}" (${script.genre}) [${generationMode}] — Low-Call ${mode.toUpperCase()}...`
      );
      const started = Date.now();
      const entry: ScriptEvalResult = {
        scriptId: script.id,
        genre: script.genre,
        title: script.title,
        mode,
        generationMode,
        durationMs: 0,
      };
      try {
        const req = buildEvalRequestForScript(
          script,
          mode,
          modelQuality,
          generationMode,
          targetVideoDuration
        );
        const generated = await executeDirectPipeline(
          req,
          apiKey,
          userSignal,
          (status) => onProgress?.(`  -> ${status}`)
        );
        const hard = scoreStoryboardHardChecks(generated, generationMode);
        entry.hard = hard;

        if (includeBlindJudge && !userSignal?.aborted) {
          try {
            entry.judge = await scoreStoryboardWithBlindJudge(
              generated.scenes,
              apiKey,
              modelQuality,
              userSignal,
              (status) => onProgress?.(`  -> ${status}`),
              generationMode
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
    generationMode,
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
  lines.push(`# StoryFrame Live Unseen-Script Evaluation Report (${report.generationMode.toUpperCase()})`);
  lines.push('');
  lines.push(`- **Timestamp:** ${report.timestamp}`);
  lines.push(`- **Generation Mode:** ${report.generationMode}`);
  lines.push(`- **Model Quality:** ${report.modelQuality}`);
  lines.push(`- **Modes Tested:** ${report.modeSelection}`);
  lines.push(`- **Blind Fresh-Eyes Judge:** ${report.judgeEnabled ? 'Enabled (60% hard / 40% judge)' : 'Disabled (100% hard)'}`);
  if (report.offMinusOnAccuracyDelta !== null) {
    const sign = report.offMinusOnAccuracyDelta >= 0 ? '+' : '';
    lines.push(`- **Low-Call OFF vs ON Delta:** ${sign}${report.offMinusOnAccuracyDelta}%`);
  }
  lines.push('');

  lines.push('## Mode Summary');
  lines.push('| Mode | Scripts OK | Total Beats | Avg Pace (s) | Clean-Beat % | Error-Free % | Blind Judge | Combined Accuracy | Name Misses | Video --ar | Light in Style | Wide+Eye Open % | Repeat Runs |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const mode of ['on', 'off'] as const) {
    const s = report.summaries[mode];
    if (!s) continue;
    lines.push(
      `| Low-Call ${mode.toUpperCase()} | ${s.scriptsSucceeded}/${s.scriptsAttempted} | ${s.totalBeats} | ${s.avgBeatSeconds}s | ${s.avgCleanBeatRate}% | ${s.avgErrorFreeBeatRate}% | ${s.avgBlindJudgeScore !== null ? `${s.avgBlindJudgeScore}/100` : 'n/a'} | **${s.avgCombinedAccuracy}%** | ${s.totalExactNameMisses} | ${s.totalVideoArLeaks} | ${s.totalArtStyleLightingLeaks} | ${s.avgWideEyeLevelOpeningShare}% | ${s.totalConsecutiveRepeatRuns} |`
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
