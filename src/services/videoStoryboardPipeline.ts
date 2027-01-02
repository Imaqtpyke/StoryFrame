import {
  Beat,
  GenerateStoryRequest,
  OnPartialStoryCallback,
  Scene,
  StoryArchetype,
  StoryBible,
  StoryGenerationResult,
  StyleProfile,
} from '../types';
import {
  executeGeminiSchemaCall,
  paceGeminiStep,
  resolveGeminiModelId,
  resolveThinkingLevelForStage,
} from './geminiApi';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PlannedClipScene,
  saveGroundedCheckpoint,
} from './groundedCheckpoint';
import {
  ensureExactReferenceNames,
  findActiveAgeStageForCast,
  findEmptyEstablishingRunIssues,
  findExactReferenceNameIssues,
  findFlatEmotionLabelIssues,
  findMissingLocationAnchorIssues,
  findMissingNamedEntityIssues,
  findPropAndLocationStateContradictions,
  findSceneSettingMismatchIssues,
  findWithheldSpoilerIssues,
  getConciseArchetypeDirective,
} from './storyReferences';
import {
  AGE_STATE_CONTRADICTION_RE,
  buildCompactBiblePrompt,
  buildStyleNativeSurfaceGuidance,
  buildSubtitleStyleSpec,
  cleanStyleDescription,
  cleanText,
  collectStateGraphContinuityIssues,
  COMPACT_BIBLE_SCHEMA,
  deduplicateSentences,
  extractExplicitYearStamp,
  findMissingBeatActionMessage,
  findMissingCharacterAppearanceMessages,
  findOmittedStateLockIssues,
  findPropColorDriftMessages,
  findUnnamedAgedCharacterMessage,
  indefiniteArticle,
  NON_PHOTOREAL_FAMILIES,
  normalizeCompactBible,
  PHOTOREAL_CONTAMINATION_RE,
  polishStoryboardProse,
  RawBible,
  RETRO_3D_BLUR_CONTAMINATION_RE,
  RETRO_3D_CONTAMINATION_RE,
  RETRO_3D_STYLE_RE,
  SNAKE_CASE_LEAK_RE,
  STRAY_LETTERING_YEAR_RE,
  stripModelSubtitleDuplicates,
  stripPhotorealContamination,
  stripPromptBuzzwords,
  stripPromptMetaLeaksAndIds,
  SubtitleStyleSpec,
} from './imageStoryboardPipeline';
import { escapeRegExp, planNarrationClips, resolveTargetVideoDuration } from './pipeline/activeHelpers';
import {
  buildFallbackShotPlan,
  buildShotPlanPrompt,
  computeEarliestShotPlanScenes,
  enforceShotPlanDiversity,
  parseAndValidateShotPlan,
  PlannedBeatShot,
  syncEyeLevelOpeningToPlannedAngle,
  ShotPlanBeatInput,
  ShotPlanEntityRegistry,
  STORY_SHOT_PLAN_RESPONSE_SCHEMA,
  StoryShotPlan,
} from './pipeline/shotPlanner';
import {
  collapseConsecutiveDuplicateWords,
  sanitizeMotionForStillFrame,
  sanitizeStoryTitle,
  stripLeakedSheetTagsAndParentheticalEchoes,
  stripLeakedYearStampOverlay,
  stripLightingFromArtStyle,
  stripSolidBackdropPhrases,
  userExplicitlyRequestsSolidBackdrop,
} from './textSanitizers';
import { hydrateAllIndexedDbStorage } from './workspaceStorage';

export const VIDEO_BATCH_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          beats: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                beatIndex: { type: 'INTEGER' },
                shotType: {
                  type: 'STRING',
                  enum: [
                    'Wide Establishing',
                    'Wide Shot',
                    'Medium Shot',
                    'Medium Close-Up',
                    'Close-Up',
                    'Macro Close-Up',
                    'Extreme Close-Up',
                    'Over-the-Shoulder',
                  ],
                },
                cameraAngle: {
                  type: 'STRING',
                  enum: ['Eye-Level', 'Low-Angle', 'High-Angle', 'Overhead', 'Over-the-Shoulder'],
                },
                cameraMovement: { type: 'STRING' },
                locationId: { type: 'STRING' },
                castIds: { type: 'ARRAY', items: { type: 'STRING' } },
                yearStamp: { type: 'STRING' },
                visualJob: { type: 'STRING' },
                startFramePrompt: { type: 'STRING' },
                i2vMotionPrompt: { type: 'STRING' },
                ambientSfx: { type: 'STRING' },
                transitionType: {
                  type: 'STRING',
                  enum: ['Continuous', 'Cut'],
                },
              },
              required: [
                'beatIndex',
                'shotType',
                'cameraAngle',
                'cameraMovement',
                'startFramePrompt',
                'i2vMotionPrompt',
              ],
            },
          },
        },
        required: ['sceneIndex', 'beats'],
      },
    },
  },
  required: ['scenes'],
};

export interface RawVideoBeat {
  beatIndex?: number;
  shotType?: string;
  cameraAngle?: string;
  cameraMovement?: string;
  locationId?: string;
  castIds?: string[];
  yearStamp?: string;
  visualJob?: string;
  startFramePrompt?: string;
  i2vMotionPrompt?: string;
  ambientSfx?: string;
  transitionType?: 'Continuous' | 'Cut';
}

export interface RawVideoScene {
  sceneIndex?: number;
  beats?: RawVideoBeat[];
}

interface RawVideoBatch {
  scenes?: RawVideoScene[];
}

export interface VideoContinuityIssue {
  sceneIndex: number;
  beatIndex: number;
  code:
    | 'early_cast_spoiler'
    | 'early_location_spoiler'
    | 'static_motion_prompt'
    | 'motion_in_start_frame'
    | 'missing_audio_cue'
    | 'repeated_framing'
    | 'style_contamination'
    | 'snake_case_leak'
    | 'teleported_prop'
    | 'unfilmable_abstraction'
    | 'lighting_contradiction'
    | 'conflicting_camera_moves'
    | 'missing_character_appearance'
    | 'prop_color_drift'
    | 'location_whiplash'
    | 'omitted_state_lock'
    | 'age_state_contradiction'
    | 'unnamed_aged_character'
    | 'stray_year_stamp'
    | 'repeated_angle_run'
    | 'zone_conflict'
    | 'camera_contradiction'
    | 'wardrobe_drift'
    | 'missing_beat_action'
    | 'withheld_spoiler'
    | 'missing_named_entity'
    | 'prop_state_contradiction'
    | 'location_state_contradiction'
    | 'missing_location_anchor'
    | 'scene_setting_mismatch'
    | 'flat_emotion_label'
    | 'missing_exact_reference_name'
    | 'empty_establishing_run';
  message: string;
}

const CAMERA_MOVE_VERB_RE =
  /\b(?:push(?:es|ing)?\s+(?:in|into)|push(?:es|ing)?[\s-]?in|punch(?:es|ing)?[\s-]?in|pull(?:s|ing)?[\s-]?(?:back|out)|(?:crash[\s-]?)?zoom(?:s|ing)?|(?:whip[\s-]?)?pan(?:s|ning)?|tilt(?:s|ing)?|doll(?:y|ies|ying)|track(?:s|ing)?|(?:(?:lateral|parallax)\s+)?truck(?:s|ing)?(?:\s+(?:left|right|in|out|along|past|across))?|(?:slow|gentle|smooth|subtle|lateral|parallax)\s+(?:slide|truck)|(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+)?slid(?:e|es|ing)|drift(?:s|ing)?|glide(?:s|ing)?|orbit(?:s|ing)?|(?:30[-\s]?degree\s+)?arc(?:s|ing)?|crane(?:s|ing)?|boom(?:s|ing)?\s+(?:up|down)|pedestal(?:s|ing)?(?:\s+(?:up|down))?|rise(?:s|ing)?|descend(?:s|ing)?|micro[\s-]?shake|handheld\s+(?:drift|pov|sway|bob|follow|tracking|shake|walk)|hold(?:s|ing)?\s+(?:a\s+)?(?:(?:completely|perfectly|rigidly|entirely|very)\s+)?(?:steady|static|still)|maintains?\s+(?:a\s+)?(?:rigid,?\s*)?(?:steady|static|still)|remaining\s+(?:completely\s+|rigidly\s+|entirely\s+)?(?:static|still|steady|locked|fixed)|frame\s+(?:stays|remains?|is)\s+(?:completely\s+|rigidly\s+|entirely\s+|perfectly\s+)?(?:static|still|steady|locked|fixed)|camera\s+(?:is|remains?|stays?)\s+(?:completely\s+|entirely\s+|perfectly\s+)?(?:static|still|locked|steady|motionless|fixed)|static\s+(?:locked|frame|camera|shot|composition)|locked[\s-]off|still\s+camera|motionless\s+camera)\b/i;

const ACTION_VERB_RE =
  /\b(?:walk(?:s|ing)?|step(?:s|ping)?|turn(?:s|ing)?|look(?:s|ing)?|glanc(?:e|es|ing)|star(?:e|es|ing)|dart(?:s|ing)?|blink(?:s|ing)?|breathe(?:s|ing)?|widen(?:s|ing)?|narrow(?:s|ing)?|part(?:s|ing)?|tighten(?:s|ing)?|flinch(?:es|ing)?|recoil(?:s|ing)?|lean(?:s|ing)?|tilt(?:s|ing)?|rais(?:e|es|ing)|clench(?:es|ing)?|crouch(?:es|ing)?|lung(?:e|es|ing)|reach(?:es|ing)?|pick(?:s|ing)?|lift(?:s|ing)?|set(?:s|ting)?|pour(?:s|ing)?|stir(?:s|ring)?|peel(?:s|ing)?|press(?:es|ing)?|stick(?:s|ing)?|tug(?:s|ging)?|pull(?:s|ing)?|brush(?:es|ing)?|examin(?:e|es|ing)|adjust(?:s|ing)?|nod(?:s|ding)?|smil(?:e|es|ing)|frown(?:s|ing)?|squint(?:s|ing)?|writ(?:e|es|ing)|plac(?:e|es|ing)|slid(?:e|es|ing)|open(?:s|ing)?|clos(?:e|es|ing)|sway(?:s|ing)?|rippl(?:e|es|ing)|shimmer(?:s|ing)?|flutter(?:s|ing)?|swirl(?:s|ing)?|whirl(?:s|ing)?|billow(?:s|ing)?|scatter(?:s|ing)?|shatter(?:s|ing)?|crack(?:s|ing)?|erupt(?:s|ing)?|whip(?:s|ping)?|flow(?:s|ing)?|pool(?:s|ing)?|spread(?:s|ing)?|snag(?:s|ging)?|cling(?:s|ing)?|roll(?:s|ing)?|fall(?:s|ing)?|drift(?:s|ing)?|shift(?:s|ing)?|mov(?:e|es|ing)|flicker(?:s|ing)?|die(?:s)?|dying|sweep(?:s|ing)?|puls(?:e|es|ing)|glow(?:s|ing)?|snap(?:s|ping)?|swing(?:s|ing)?|spring(?:s|ing)?|trembl(?:e|es|ing)|shiver(?:s|ing)?|fad(?:e|es|ing)|spark(?:s|ing)?|drip(?:s|ping)?|steam(?:s|ing)?|flar(?:e|es|ing)|dim(?:s|ming)?|trac(?:e|es|ing)|track(?:s|ing)?|tap(?:s|ping)?|grip(?:s|ping)?|clutch(?:es|ing)?|twist(?:s|ing)?|pr(?:y|ies|ying)|fold(?:s|ing)?|wrap(?:s|ping)?|wedg(?:e|es|ing)|hammer(?:s|ing)?|push(?:es|ing)?|brac(?:e|es|ing))\b/i;

const START_FRAME_MOTION_LEAK_RE =
  /\b(?:capturing\s+the\s+moment\s+of\s+[^.,;]{1,40}\s+with\s+smooth\s+motion|with\s+smooth\s+motion|camera\s+(?:slowly\s+|gently\s+|smoothly\s+)?(?:pans?|tilts?|zooms?|pushes?\s+in|pulls?\s+back|tracks?|trucks?|dollies?|glides?|orbits?|arcs?|cranes?|booms?\s+(?:up|down)|pedestals?\s+(?:up|down))|in\s+slow\s+motion|motion\s+blur|rapid,?\s+blurred\s+movement|expression\s+shifting\s+from\b|shifting\s+from\s+[a-z-]+\s+to\b|(?:dragging|carving|scrawling|scribbling)\s+(?:aggressively|rapidly|frantically|across)\b|smooth\s+push[\s-]in|slow\s+pan|gentle\s+drift|whip[\s-]?pan(?:ning)?|crash[\s-]?zoom(?:ing)?|handheld\s+(?:sway|bob|shake|drift)|lateral\s+(?:parallax\s+)?truck(?:ing)?|crane\s+boom(?:ing)?\s+(?:up|down)|pedestal\s+(?:up|down)|30[-\s]?degree\s+arc|impact\s+micro[\s-]?shake)\b/i;

const CAMERA_AXIS_DETECTORS: ReadonlyArray<{ axis: string; rx: RegExp }> = [
  {
    axis: 'dolly/zoom',
    rx: /\b(?:(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+|steadily\s+)?(?:pushes?\s+in|pulls?\s+(?:back|out)|zooms?|dollies?)|(?:slow|gentle|smooth|subtle|macro|crash|dramatic|steady)\s+(?:dolly[\s-]?(?:in|out)|push[\s-]?in|pull[\s-]?(?:back|out)|zoom[\s-]?(?:in|out))|dolly(?:ing)?\s+(?:in|out|forward|backward)|push(?:es|ing)?[\s-]?in|(?<!\b(?:tide|water|surface|waves?|sea|ocean|fog|mist|smoke|clouds?|curtains?|doors?|crowd|he|she|they|hand|arm|head|shoulders?|body)\s)(?<!\b(?:tide|water|surface|waves?|sea|ocean)\s+[a-z]+\s+and\s)pull(?:s|ing)?[\s-]?(?:back|out)|crash[\s-]?zoom(?:s|ing)?|punch(?:es|ing)?[\s-]?in|zoom(?:s|ing)?\s+(?:in|out))\b/i,
  },
  {
    axis: 'lateral truck',
    rx: /\b(?:(?:lateral|parallax|slow|smooth|gentle)\s+(?:parallax\s+)?truck(?:s|ing)?|truck(?:s|ing)?\s+(?:left|right|along|past|across)|(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+)?(?:trucks?|tracks?\s+laterally|slides?\s+(?:left|right|laterally|sideways))|tracks?\s+laterally)\b/i,
  },
  {
    axis: 'handheld pov',
    rx: /\bhandheld\s+(?:pov|sway|bob|drift|follow|walk)\b/i,
  },
  {
    axis: 'pan',
    rx: /\b(?:whip[\s-]?pan(?:s|ning)?|(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+|quickly\s+)?pans?\b|(?:slow|smooth|gentle|quick|fast)\s+pan\b|pan(?:s|ning)?\s+(?:left|right|across|away))\b/i,
  },
  {
    axis: 'orbit/arc',
    rx: /\b(?:(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+)?(?:orbits?|arcs?)|(?:slow|smooth|gentle|subtle|30[-\s]?degree)\s+(?:orbit|arc)\b|orbit(?:s|ing)?\s+(?:around|the))\b/i,
  },
  {
    axis: 'crane/tilt',
    rx: /\b(?:(?:camera|lens|shot|view)\s+(?:slowly\s+|gently\s+|smoothly\s+)?(?:tilts?\s+(?:up|down)|cranes?|booms?\s+(?:up|down)|pedestals?\s+(?:up|down))|(?:crane|pedestal)\s+(?:boom\s+)?(?:up|down)|boom(?:s|ing)?\s+(?:up|down)|(?:slow|smooth|gentle)\s+tilt\s+(?:up|down))\b/i,
  },
];

const HAS_PUSH_IN_RE =
  /\b(?:push(?:es|ing)?[\s-]?in|dolly(?:ing)?\s+(?:in|forward)|zoom(?:s|ing)?\s+in|punch(?:es|ing)?[\s-]?in)\b/i;
const HAS_PULL_BACK_RE =
  /\b(?:(?<!\b(?:tide|water|surface|waves?|sea|ocean|fog|mist|smoke|clouds?|curtains?|doors?|crowd|he|she|they|hand|arm|head|shoulders?|body)\s)(?<!\b(?:tide|water|surface|waves?|sea|ocean)\s+[a-z]+\s+and\s)pull(?:s|ing)?[\s-]?(?:back|out)|dolly(?:ing)?\s+(?:out|backward)|zoom(?:s|ing)?\s+out)\b/i;

const EXPLICIT_STATIC_CAMERA_RE =
  /\b(?:camera\s+(?:holds?|stays?|remains?|is)\s+(?:completely\s+|perfectly\s+|rigidly\s+)?(?:static|still|locked|steady|motionless|fixed)|locked[\s-]off\s+(?:static\s+)?(?:camera|frame|shot)|motionless\s+camera)\b/i;

export function detectConflictingCameraMoves(motionBody: string): string[] {
  if (!motionBody) return [];
  if (HAS_PUSH_IN_RE.test(motionBody) && HAS_PULL_BACK_RE.test(motionBody)) {
    return ['push-in', 'pull-back'];
  }
  const matched: string[] = [];
  for (const { axis, rx } of CAMERA_AXIS_DETECTORS) {
    if (rx.test(motionBody)) {
      matched.push(axis);
    }
  }
  if (matched.length >= 2) {
    return matched;
  }
  if (matched.length === 1 && EXPLICIT_STATIC_CAMERA_RE.test(motionBody)) {
    return ['locked-off static', matched[0]];
  }
  return [];
}

function stripVideoMotionLeaksFromStartFrame(prompt: string): string {
  return sanitizeMotionForStillFrame(prompt)
    .replace(
      /,?\s*capturing\s+the\s+moment\s+of\s+[^.,;]{1,40}\s+with\s+smooth\s+motion/gi,
      ''
    )
    .replace(/,?\s*with\s+(?:smooth|fluid|gentle|slow)\s+motion\b/gi, '')
    .replace(
      /,?\s*\b(?:slowly\s+)?(?:pushing[\s-]in|pulling[\s-]back|zooming[\s-](?:in|out)|panning\s+(?:left|right)|tilting\s+(?:up|down)|whip[\s-]?pan(?:ning)?|crash[\s-]?zoom(?:ing)?|handheld\s+(?:sway|bob|shake|drift)|lateral\s+(?:parallax\s+)?truck(?:ing)?|crane\s+boom(?:ing)?\s+(?:up|down)|pedestal\s+(?:up|down)|30[-\s]?degree\s+arc|impact\s+micro[\s-]?shake)\b/gi,
      ''
    )
    .replace(/,?\s*\bAudio\s*:.*$/i, '')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function splitVideoScenesEvenly(
  scenes: PlannedClipScene[],
  maxBeatsPerBatch = 8
): PlannedClipScene[][] {
  if (scenes.length === 0) return [];
  const beatCountOf = (sc: PlannedClipScene) => Math.max(1, sc.beats?.length || 1);
  const totalBeats = scenes.reduce((sum, sc) => sum + beatCountOf(sc), 0);
  if (totalBeats <= maxBeatsPerBatch) return [scenes];

  const targetBatches = Math.ceil(totalBeats / maxBeatsPerBatch);
  const batches: PlannedClipScene[][] = [];
  let current: PlannedClipScene[] = [];
  let currentBeats = 0;
  let remainingBeats = totalBeats;

  for (const sc of scenes) {
    const scBeats = beatCountOf(sc);
    if (current.length > 0) {
      const remainingBatches = targetBatches - batches.length;
      const ideal = remainingBatches > 0 ? remainingBeats / remainingBatches : maxBeatsPerBatch;
      const exceedsMax = currentBeats + scBeats > maxBeatsPerBatch;
      const closerToFlush =
        remainingBatches > 1 &&
        currentBeats + scBeats > Math.ceil(ideal) &&
        Math.abs(currentBeats - ideal) <= Math.abs(currentBeats + scBeats - ideal);
      if (exceedsMax || closerToFlush) {
        batches.push(current);
        remainingBeats -= currentBeats;
        current = [];
        currentBeats = 0;
      }
    }
    current.push(sc);
    currentBeats += scBeats;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

const VALID_CAMERA_ANGLE_RE =
  /^(?:eye[-\s]?level|low[-\s]?angle|high[-\s]?angle|overhead|top[-\s]?down|bird'?s[-\s]?eye|dutch\s+angle|over[-\s]?the[-\s]?shoulder|worm'?s[-\s]?eye)$/i;

function normalizeCameraAngleLabel(value: string): string {
  const cleaned = cleanText(value, 'Eye-Level').toLowerCase();
  if (/^over[-\s]?the[-\s]?shoulder$/.test(cleaned)) return 'Over-the-Shoulder';
  if (/^(?:overhead|top[-\s]?down|bird'?s[-\s]?eye)$/.test(cleaned)) return 'Overhead';
  if (/^low[-\s]?angle$/.test(cleaned)) return 'Low-Angle';
  if (/^high[-\s]?angle$/.test(cleaned)) return 'High-Angle';
  if (/^dutch\s+angle$/.test(cleaned)) return 'Dutch Angle';
  if (/^worm'?s[-\s]?eye$/.test(cleaned)) return "Worm's-Eye";
  return 'Eye-Level';
}

function formatCameraMovementTitleCase(value?: string): string {
  const raw = cleanText(value, 'Slow Push-In').split(/\s*\/\s*/)[0].trim() || 'Slow Push-In';
  return raw
    .split(/\s+/)
    .map((word) =>
      word
        .split('-')
        .map((part) => {
          if (!part) return part;
          if (/^(?:pov|ppv)$/i.test(part)) return 'POV';
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-')
    )
    .join(' ');
}

export function syncShotMetadataWithStartFrame(
  startFramePrompt: string,
  rawShotType?: string,
  rawCameraAngle?: string
): { shotType: string; cameraAngle: string } {
  const rawLead = (startFramePrompt || '').slice(0, 95).toLowerCase();
  // Isolate the opening framing clause so lighting phrases ("overhead diffuse lighting") never hijack cameraAngle
  const framingClause = rawLead
    .split(/\b(?:of|inside|at|in|with|under|depicting|showing|featuring)\b|[.!?;]/)[0]
    .slice(0, 65)
    .trim();
  const angleText = framingClause.replace(
    /\b(?:overhead|top[- ]down)\s+(?:[a-z-]+\s+){0,2}(?:light(?:ing)?|fluorescent|lamp|sun(?:light)?|glow|bulb|fixture)s?\b/g,
    ''
  );

  let shotType = cleanText(rawShotType, 'Medium Shot');
  if (
    /\b(?:macro[-\s]+(?:close[-\s]?up|shot|view|eye[-\s]?level|high[-\s]?angle|low[-\s]?angle)|microscopic[-\s]+(?:close[-\s]?up|view|shot))\b/.test(framingClause)
  ) {
    shotType = 'Macro Close-Up';
  } else if (/\bextreme[-\s]+close[-\s]?up\b/.test(framingClause)) {
    shotType = 'Extreme Close-Up';
  } else if (/\bmedium[-\s]+close[-\s]?up\b/.test(framingClause)) {
    shotType = 'Medium Close-Up';
  } else if (/\bclose[-\s]?up\b/.test(framingClause)) {
    shotType = 'Close-Up';
  } else if (/\bover[-\s]+(?:the[-\s]+)?shoulder\b/.test(framingClause)) {
    shotType = 'Over-the-Shoulder';
  } else if (/\bwide[-\s]+establishing\b/.test(framingClause)) {
    shotType = 'Wide Establishing';
  } else if (/\b(?:wide|full)[-\s]+(?:[a-z-]+\s+){0,2}shot\b/.test(framingClause)) {
    shotType = 'Wide Shot';
  } else if (/\bmedium[-\s]+(?:[a-z-]+\s+){0,2}shot\b/.test(framingClause)) {
    shotType = 'Medium Shot';
  } else if (/\b(?:eye[-\s]?level|low[-\s]?angle|high[-\s]?angle|overhead)\b/i.test(shotType)) {
    shotType = /\bextreme\b/i.test(shotType)
      ? 'Extreme Close-Up'
      : /\bwide\b/i.test(shotType)
      ? 'Wide Shot'
      : /\bclose\b/i.test(shotType)
      ? 'Close-Up'
      : 'Medium Shot';
  }

  let cameraAngle = cleanText(rawCameraAngle, 'Eye-Level')
    .replace(/\btracking\b\s*/gi, '')
    .trim();
  if (!VALID_CAMERA_ANGLE_RE.test(cameraAngle)) {
    cameraAngle = 'Eye-Level';
  } else {
    cameraAngle = normalizeCameraAngleLabel(cameraAngle);
  }

  if (/\b(?:overhead|top[- ]down|bird'?s[- ]eye)\b/.test(angleText)) {
    cameraAngle = 'Overhead';
  } else if (/\blow[- ]angle\b/.test(angleText)) {
    cameraAngle = 'Low-Angle';
  } else if (/\bhigh[- ]angle\b/.test(angleText)) {
    cameraAngle = 'High-Angle';
  } else if (/\beye[- ]level\b/.test(angleText)) {
    cameraAngle = 'Eye-Level';
  } else if (shotType === 'Over-the-Shoulder' && cameraAngle === 'Over-the-Shoulder') {
    cameraAngle = 'Eye-Level';
  } else if (/\bover[- ]the[- ]shoulder\b/.test(angleText) && shotType !== 'Over-the-Shoulder') {
    cameraAngle = 'Over-the-Shoulder';
  }

  return { shotType, cameraAngle };
}

function normalizeAudioSuffix(params: {
  rawMotion: string;
  ambientSfx?: string;
  narratorLine: string;
  includeVoiceover: boolean;
}): { bodyWithoutAudio: string; audioLine: string } {
  const { rawMotion, ambientSfx, narratorLine, includeVoiceover } = params;
  const audioSplit = rawMotion.match(/\bAudio\s*:\s*([\s\S]*)$/i);
  const preAudio = audioSplit ? rawMotion.slice(0, audioSplit.index) : rawMotion;
  const inlineAmbientMatch = preAudio.match(/\bAmbient\s*:\s*([^.!?]+)[.!?]?/i);
  const bodyWithoutAudio = preAudio
    .replace(/\b(?:Ambient|SFX|Sound)\s*:\s*[^.!?]+[.!?]?/gi, ' ')
    .replace(/\s*\[[^\]]{1,40}\]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[.,;:\s]+$/, '')
    .trim();

  const rawAudioTail = audioSplit ? audioSplit[1] : '';
  const rawSfx = cleanText(
    ambientSfx ||
      (inlineAmbientMatch ? inlineAmbientMatch[1] : '') ||
      rawAudioTail
        .replace(/voiceover\s*(?:says|reads)?\s*:\s*["“]?[^"”]*["”]?[.;]?\s*/gi, '')
        .replace(/["“][^"”]{10,}["”][.;]?\s*/g, '')
        .replace(/\bno\s+(?:spoken\s+)?dialogue\.?/gi, '')
        .replace(/\bambient\s*:\s*/gi, '')
        .replace(/\[|\]/g, '')
        .replace(/^[.,;:\s]+|[.,;:\s]+$/g, ''),
    'subtle natural room tone and soft movement foley'
  );
  const cleanedSfx = rawSfx
    .replace(/\b([a-z]{3,})\s+(?:metal|metallic)\s+\1\s+(?:metal|metallic)\b/gi, '$1 metallic')
    .replace(/\b([a-z]{3,}\s+[a-z]{3,})\s+\1\b/gi, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (includeVoiceover) {
    const exactLine = narratorLine.trim();
    const endsSentence = /[.!?]["'”’)\]]*$/.test(exactLine);
    return {
      bodyWithoutAudio,
      audioLine: `Audio: Voiceover says: "${exactLine}"${endsSentence ? '' : '.'} Ambient: ${cleanedSfx.replace(/\.+$/, '')}.`,
    };
  }
  return {
    bodyWithoutAudio,
    audioLine: `Audio: ${cleanedSfx.replace(/\.+$/, '')}, no spoken dialogue.`,
  };
}

export function buildVideoBatchSystemInstruction(params: {
  styleProfile: StyleProfile;
  aspectFlag: string;
  clipSec: number;
  includeVoiceover: boolean;
  bible: StoryBible;
  subtitleSpec?: SubtitleStyleSpec;
}): string {
  const { styleProfile, aspectFlag, clipSec, includeVoiceover, bible, subtitleSpec } = params;
  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;
  const typoText = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif title-card lettering';

  return [
    `You are a storyboard prompt writer crafting paired Google Flow Image-to-Video prompts for ${clipSec}-second clips. Return JSON matching { scenes: [{ sceneIndex, beats: [{ beatIndex, ... }] }] }.`,
    ...(subtitleSpec
      ? [
          `SUBTITLE SAFE ZONE: Embedded subtitles will be placed automatically along the lower safe zone (${subtitleSpec.styleLine}). Keep key visual action and subjects framed comfortably above the bottom subtitle area, and do NOT write your own subtitle text inside startFramePrompt or i2vMotionPrompt (the pipeline appends the exact locked subtitle directive).`,
        ]
      : []),
    'CRITICAL RULES:',
    `1. startFramePrompt (CONCISE 100% FROZEN STILL OPENING KEYFRAME, 28-55 words): Open Subject-First with Shot Framing + Camera Angle + Subject caught mid-action in a clear silhouette pose with an explicit eye-gaze anchor (e.g. "Wide eye-level shot of...", "Macro close-up, high-angle shot of...", "Medium low-angle shot of..."). Always write the EXACT Continuity Sheet name verbatim in natural prose for every visible Cast member, the planned Location (on Wide and Medium shots), and any recurring Prop (e.g. "Elena Vance in a weathered canvas coat crossing Harbor Dock over rain-slicked planks") — so Storyboard Runner reference plates auto-attach reliably. NEVER dump parenthetical Continuity Sheet descriptions (e.g. "Name (full description...)") and NEVER leak metadata tags or prefixes like "[Exterior]", "[Interior]", "Exterior ", or "Interior " inside generated prompt prose. Only attach character-owned props when that owner or the scene context actually brings the prop into frame. When a Cast/Group reference is attached, keep repeated wardrobe reminders concise — use a short visual anchor phrase woven naturally into prose rather than re-pasting the full sheet paragraph on every consecutive beat, and do NOT copy-paste giant full cast or room-landmark paragraphs into every beat (keep plural crowd cast entries concise, e.g. "dense crowd in period tunics" rather than multi-outfit lists). Follow the beat's Planned Shot if provided. For quantity or expenditure claims (e.g. "thousands of rounds"), stage visible physical proof matching visualProof. Never run 3+ empty wide establishing shots in a row when narration introduces an operation, migration, or conflict. Add brief Setting & Lighting (let explicit narration time-of-day or lighting cues override baseline lighting). On exterior locations/beats, render natural skies and distant horizon depth (clouds, distant rooftops, hills, or atmospheric depth) matching the locked art style — NEVER write "solid-color background", "plain backdrop", or "solid background sky" unless the user explicitly requested a flat/solid-backdrop style (clean studio backdrops are ONLY for Character reference plates). Place the clean lighting-free art style ONCE at the very end (${cleanArtStyle}), followed by ${aspectFlag}. Match surfaces to ${cleanArtStyle} (${buildStyleNativeSurfaceGuidance(cleanArtStyle, styleProfile.styleFamily)}). Zero motion words, zero optical blur on retro low-poly 3D, zero camera movement verbs, zero audio cues, and zero meta labels ("Details:", "Palette:").${bible.archetype === 'science_anatomy_explainer' ? ' For internal organs, pathogens, or biological/mechanical mechanisms, stage a clean 3D anatomical cross-section or macro cutaway rendered in the locked art style paired with "Macro Penetration Push-In".' : ''}`,
    `2. i2vMotionPrompt (PURE ACTION-FIRST ${clipSec}s MOTION, 25-42 words): Always start with "(~${clipSec}s clip) " and write STRICTLY camera movement, subject action, pacing, and what MOVES next. ZERO --ar flags, ZERO re-described static outfits or rooms already locked in startFramePrompt. Stage ONE clear primary physical gesture grounded through weight and contact (hands gripping, bracing, lifting, or resting on surfaces) plus subtle secondary micro-life and foreground parallax (breathing, fabric shift, dust motes, flickering light, or drifting smoke - never write "remains static" or "remains still" for the main subject). Keep subjects' mouths CLOSED during off-screen narration unless the beat explicitly depicts on-screen spoken dialogue. Pair with ONE single dominant AI-safe camera move written inside a natural sentence paced for ${clipSec} seconds. Put foley strictly in ambientSfx (do NOT write "Audio:" or "Ambient:" inside i2vMotionPrompt). Always use real human character names (never snake_case IDs or fake age surnames).`,
    '3. SINGLE DOMINANT AI-SAFE CAMERA MOVE (NEVER STACK OR CONTRADICT): Choose ONE primary camera move matched to the beat\'s emotional role and NEVER combine competing camera axes or opposite directions on the same axis. Never repeat the same cameraMovement label on two consecutive clips. Format cameraMovement in Title Case (e.g. "Slow Push-In", "Lateral Parallax Truck", "Subtle 30-Degree Arc", "Handheld POV", "Crane Boom Up", "Pedestal Down", "Macro Penetration Push-In", "Whip Pan", "Impact Micro-Shake", or "Locked-Off Static" strictly on tight Close-Ups, never Wide shots). Keep camera wording natural lowercase inside i2vMotionPrompt prose (spell "POV", never "PPV").',
    `4. ambientSfx: 4-10 concrete words describing realistic foley/room tone ONLY (no spoken words, no square brackets). ${includeVoiceover ? 'The pipeline automatically appends the exact spoken Voiceover line.' : 'No spoken dialogue.'}`,
    '5. EXPRESSIVE FACIAL MICRO-CUES & SPEAKER TRACKING: Never use flat emotion labels ("looks scared", "sad expression", "angry face", "worried look"). Show emotion through observable facial muscles and a restrained transition across the clip (brows knitted or raised, eyelids narrowing or widening, jaw clenching or slackening, lips pressing or parting, head tilt, explicit eye-gaze target). Keep follow-up dialogue beats on the actual speaker implied by the narration.',
    '6. SETTING PLAN, TRANSITION TYPE & 180-DEGREE SCREEN DIRECTION: Treat each scene\'s Planned Setting as its primary default, not a rigid lock — keep consecutive beats in the same active location when narration stays there, while allowing 1-2 beat documentary cutaways to another established Story Bible location when narration explicitly shifts subject or action (avoid accidental rapid ping-ponging A -> B -> A -> B or unexplained jumps to unregistered locations). Set transitionType to "Continuous" when a clip continues unbroken action in the same location right after the previous beat (for Google Flow last-frame chaining), and "Cut" on Scene 1 Beat 1, location changes, or time jumps. Maintain 180-degree screen direction. Keep blackout/night scenes dark until dawn or a time jump, without teleporting historical props.',
    '7. TIMELINE, CHRONOLOGICAL PROGRESSION, SPOILERS, CROWD SCALE & HEADER SYNC: Follow each clip\'s planned action and focal moment strictly in chronological order — depict ONLY the specific event in that clip\'s narration span, never jump ahead to a later beat\'s payoff early, and never skip a concrete event or location transition mentioned in that clip. Never show cast, locations, or props before firstScene, and never reveal withheldSecrets before revealScene. Honor active ageStages, character stateChanges (layered onto base clothing), propStates (broken/opened/burned/empty), and locationStates (flooded/charred/blackout/wrecked/crowd-scale escalations). Once a street, square, or exterior fills with a dense crowd, keep that dense background crowd visible across following scenes in that area until narration explicitly says the crowd disperses — even when foreground focuses on 1-2 subjects or officials on a stage. Never rewind an already-completed action or prop state and never repeat the exact same subject action back-to-back across consecutive beats — give each consecutive clip a genuinely distinct visual moment or focal detail. Sync shotType and cameraAngle with startFramePrompt\'s opening words (valid cameraAngle labels only; never duplicate Over-the-Shoulder in both fields) and vary framing across consecutive clips. Never use photoreal lens/skin terms (85mm, bokeh, DSLR, film grain, skin pores) on stylized art modes, and never write unfilmable abstractions.',
    `8. YEAR STAMP: ONLY when a beat's own textSpan explicitly contains a 4-digit calendar year, set yearStamp and include crisp foreground graphic title-card overlay lettering placed flat in the upper frame (never carved or displayed on physical screens, walls, or props) reading that exact year in ${typoText} inside startFramePrompt. Add zero year bars, plates, or title cards on beats without a 4-digit year.`,
  ].join('\n');
}

function buildShotPlanLookup(shotPlan?: StoryShotPlan): Map<string, PlannedBeatShot> {
  const map = new Map<string, PlannedBeatShot>();
  if (!shotPlan) return map;
  for (const b of shotPlan.beats) {
    map.set(`${b.sceneIndex}:${b.beatInScene}`, b);
  }
  return map;
}

export function buildVideoBatchPrompt(params: {
  batchScenes: PlannedClipScene[];
  allPlannedScenes?: PlannedClipScene[];
  bible: StoryBible;
  styleProfile: StyleProfile;
  aspectFlag: string;
  clipSec: number;
  includeVoiceover: boolean;
  priorEndingSummary?: string;
  subtitleSpec?: SubtitleStyleSpec;
  loopOpeningHook?: string;
  shotPlan?: StoryShotPlan;
}): string {
  const {
    batchScenes,
    bible,
    styleProfile,
    clipSec,
    priorEndingSummary,
    loopOpeningHook,
    shotPlan,
  } = params;

  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;
  const plannedByKey = buildShotPlanLookup(shotPlan);

  const batchMinScene = batchScenes.length > 0 ? Math.min(...batchScenes.map((s) => s.index)) : 1;
  const batchMaxScene = batchScenes.length > 0 ? Math.max(...batchScenes.map((s) => s.index)) : batchMinScene;

  const castLines =
    bible.cast.length > 0
      ? bible.cast
          .map((c) => {
            const briefLock = c.shortLock || c.visualLock;
            const ageNote =
              c.ageStages && c.ageStages.length > 0
                ? ` Life stages: ${c.ageStages
                    .map((st) => {
                      const range = st.untilSceneIndex
                        ? `Scenes ${st.fromSceneIndex}-${st.untilSceneIndex}`
                        : `from Scene ${st.fromSceneIndex}`;
                      return `${st.stage} (${range}: "${st.visualLock}")`;
                    })
                    .join('; ')}.`
                : '';
            return `- id=${c.id} | name="${c.name}" | role=${c.role} | firstScene=${c.firstSceneIndex || 1} | look: ${briefLock}${ageNote}`;
          })
          .join('\n')
      : '- (none)';

  const locLines = bible.locations
    .map((l) => {
      return `- id=${l.id} | name="${l.name}" | settingType=${(l.locationType || 'exterior').toLowerCase()} | lighting=${l.moodTag || styleProfile.lighting} | firstScene=${l.firstSceneIndex || 1} | visual: ${l.visualLock || l.exteriorLock || l.interiorLock}`;
    })
    .join('\n');

  const propLines =
    (bible.props || []).length > 0
      ? (bible.props || [])
          .map((p) => `- id=${p.id} | name="${p.name}" | firstScene=${p.firstSceneIndex || 1} | visual: ${p.shortLock}`)
          .join('\n')
      : '';

  const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
  const propNameById = new Map((bible.props || []).map((p) => [p.id, p.name]));
  const locNameById = new Map(bible.locations.map((l) => [l.id, l.name]));

  const stateLines = (bible.stateTimeline || [])
    .map(
      (s) =>
        `- ${s.castId} from Scene ${s.fromSceneIndex}${s.untilSceneIndex ? ` through Scene ${s.untilSceneIndex}` : ' onward'}: ${s.condition}`
    )
    .join('\n');

  const propStateLines = (bible.propStates || [])
    .filter((ps) => ps.fromSceneIndex <= batchMaxScene && (!ps.untilSceneIndex || ps.untilSceneIndex >= batchMinScene))
    .map(
      (ps) =>
        `- ${propNameById.get(ps.propId) || ps.propId} from Scene ${ps.fromSceneIndex}${ps.untilSceneIndex ? ` through Scene ${ps.untilSceneIndex}` : ' onward'}: ${ps.state}`
    );

  const locStateLines = (bible.locationStates || [])
    .filter((ls) => ls.fromSceneIndex <= batchMaxScene && (!ls.untilSceneIndex || ls.untilSceneIndex >= batchMinScene))
    .map(
      (ls) =>
        `- ${locNameById.get(ls.locationId) || ls.locationId} from Scene ${ls.fromSceneIndex}${ls.untilSceneIndex ? ` through Scene ${ls.untilSceneIndex}` : ' onward'}: ${ls.state}`
    );

  const activeWithheld = (bible.withheldSecrets || []).filter(
    (ws) => batchMinScene < ws.revealSceneIndex
  );

  const sceneLines = batchScenes
    .map((sc) => {
      const totalSec = sc.estimatedSeconds || (sc.beats.length || 1) * clipSec;
      const activeParts: string[] = [];
      for (const st of bible.stateTimeline || []) {
        if (sc.index >= st.fromSceneIndex && (!st.untilSceneIndex || sc.index <= st.untilSceneIndex)) {
          activeParts.push(`${castNameById.get(st.castId) || st.castId}: ${st.condition}`);
        }
      }
      for (const c of bible.cast) {
        const activeStage = findActiveAgeStageForCast(c, sc.index);
        if (activeStage) {
          activeParts.push(`${c.name} [${activeStage.stage}]: ${activeStage.visualLock}`);
        }
      }
      for (const ps of bible.propStates || []) {
        if (sc.index >= ps.fromSceneIndex && (!ps.untilSceneIndex || sc.index <= ps.untilSceneIndex)) {
          activeParts.push(`Prop ${propNameById.get(ps.propId) || ps.propId}: ${ps.state}`);
        }
      }
      for (const ls of bible.locationStates || []) {
        if (sc.index >= ls.fromSceneIndex && (!ls.untilSceneIndex || sc.index <= ls.untilSceneIndex)) {
          activeParts.push(`Location ${locNameById.get(ls.locationId) || ls.locationId}: ${ls.state}`);
        }
      }
      const planEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === sc.index);
      const plannedLocName = planEntry?.locationId ? locNameById.get(planEntry.locationId) || planEntry.locationId : '';
      const planParts = [
        planEntry?.locationId ? `${plannedLocName} (id=${planEntry.locationId})` : '',
        planEntry?.timeOfDay ? `time=${planEntry.timeOfDay}` : '',
        planEntry?.lightingMood ? `lighting=${planEntry.lightingMood}` : '',
      ].filter(Boolean);
      const planTag = planParts.length > 0 ? ` [Planned Setting: ${planParts.join(' | ')}]` : '';
      const stateTag = activeParts.length ? ` [Active states: ${activeParts.join('; ')}]` : '';
      const header = `Scene ${sc.index}${planTag}${stateTag} (~${totalSec}s total, ${sc.beats.length} beat${sc.beats.length === 1 ? '' : 's'}): "${sc.narratorLine}"`;
      const beatLines = sc.beats.map((bt, bIdx) => {
        const plannedShot = plannedByKey.get(`${sc.index}:${bt.beatIndex}`);
        const shotHints: string[] = [];
        if (plannedShot) {
          shotHints.push(`shot=${plannedShot.shotSize}, angle=${plannedShot.cameraAngle}`);
          if (plannedShot.cameraMove) shotHints.push(`move=${plannedShot.cameraMove}`);
          if (plannedShot.locationId) {
            const locName = locNameById.get(plannedShot.locationId);
            shotHints.push(
              locName ? `loc=${locName} (${plannedShot.locationId})` : `loc=${plannedShot.locationId}`
            );
          }
          if (plannedShot.castIds.length > 0) {
            const castLabels = plannedShot.castIds.map((id) => {
              const name = castNameById.get(id);
              return name ? `${name} (${id})` : id;
            });
            shotHints.push(`cast=[${castLabels.join(', ')}]`);
          }
          if (plannedShot.propIds.length > 0) {
            const propLabels = plannedShot.propIds.map((id) => {
              const name = propNameById.get(id);
              return name ? `${name} (${id})` : id;
            });
            shotHints.push(`props=[${propLabels.join(', ')}]`);
          }
          if (plannedShot.visualProof) shotHints.push(`visualProof="${plannedShot.visualProof}"`);
          if (plannedShot.stateNotes) shotHints.push(`stateNotes="${plannedShot.stateNotes}"`);
        }
        const shotLine = shotHints.length > 0 ? `\n    [Planned Shot: ${shotHints.join(' | ')}]` : '';
        const line = `  Beat ${bt.beatIndex} (~${bt.estimatedSeconds || clipSec}s clip): "${bt.textSpan}"${shotLine}`;
        const nextBeat = sc.beats[bIdx + 1];
        if (nextBeat) {
          return `${line}\n    (Read-only next beat in Scene ${sc.index} - use ONLY to avoid inventing wrong props, do NOT depict its future action early: "${nextBeat.textSpan}")`;
        }
        return line;
      });
      return [header, ...beatLines].join('\n');
    })
    .join('\n');

  const summaryText = (bible.storyGist || '').trim();
  const eventsList = (bible.events || []).filter(Boolean);
  const forbiddenList = (bible.forbidden || []).filter(Boolean);

  return [
    `Write paired Google Flow Image-to-Video prompts for every Beat inside every Scene below (each Beat is one ${clipSec}-second video clip). Follow all system instructions strictly.`,
    `Locked Art Style (lighting-free): ${cleanArtStyle}. Palette: ${styleProfile.colorPalette}. Global Lighting: ${styleProfile.lighting}.`,
    getConciseArchetypeDirective(bible.archetype),
    ...(summaryText ? [`Story Summary: ${summaryText}`] : []),
    ...(eventsList.length > 0 ? [`Key Plot Events: ${eventsList.map((e, idx) => `${idx + 1}. ${e}`).join(' ')}`] : []),
    ...(forbiddenList.length > 0 ? [`Forbidden Mistakes for This Story: ${forbiddenList.join('; ')}`] : []),
    ...(activeWithheld.length > 0
      ? [
          '',
          'WITHHELD SECRETS (Do NOT reveal or hint before revealScene):',
          ...activeWithheld.map((w) => `- Until Scene ${w.revealSceneIndex}: ${w.secret}`),
        ]
      : []),
    '',
    'CAST (use EXACT name verbatim in natural prose inside startFramePrompt; NO parenthetical sheet dumps; do NOT paste full descriptions on every beat; never show before firstScene):',
    castLines,
    '',
    'LOCATIONS (use EXACT name verbatim in natural prose on Wide/Medium shots; NO [Exterior]/[Interior] tags or "Exterior "/"Interior " prefixes; respect interior/exterior and mood lighting):',
    locLines,
    ...(propLines
      ? [
          '',
          'PROPS (use EXACT name verbatim in natural prose when featured; NO parenthetical sheet dumps; keep color/material consistent):',
          propLines,
        ]
      : []),
    ...(stateLines
      ? [
          '',
          'ACTIVE STATE CHANGES (layer onto base outfit; respect explicit end boundaries and time jumps):',
          stateLines,
        ]
      : []),
    ...(propStateLines.length > 0 ? ['', 'ACTIVE PROP STATE CHANGES:', ...propStateLines] : []),
    ...(locStateLines.length > 0 ? ['', 'ACTIVE LOCATION STATE CHANGES:', ...locStateLines] : []),
    ...(priorEndingSummary ? ['', `PREVIOUS SCENE HANDOFF: ${priorEndingSummary}`] : []),
    ...(loopOpeningHook
      ? [
          '',
          `12. LOOP ENDING TO HOOK: On the VERY FINAL beat of the last scene, visually echo the opening hook motif, subject silhouette, and framing (${loopOpeningHook}) so the video loops seamlessly back into Scene 1 Beat 1 — echo visual framing/motif ONLY and NEVER copy Scene 1's year stamp, date badge, circle, or title-card text onto the final beat.`,
        ]
      : []),
    '',
    'SCENES & BEATS TO WRITE:',
    sceneLines,
  ].join('\n');
}

export function validateAndPolishVideoScenes(
  generatedScenes: RawVideoScene[],
  plannedScenes: PlannedClipScene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: '--ar 9:16' | '--ar 16:9',
  clipSec: number,
  includeVoiceover: boolean,
  subtitleSpec?: SubtitleStyleSpec,
  shotPlanByKey?: Map<string, PlannedBeatShot>
): Scene[] {
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  const knownEntityNames = [
    ...bible.cast.map((c) => c.name),
    ...bible.locations.map((l) => l.name),
    ...(bible.props || []).map((p) => p.name),
  ].filter(Boolean);
  const fallbackLoc = bible.locations[0];
  const typoDesc = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif lettering';

  let prevResolvedLocationId: string | undefined;

  return plannedScenes.map((planned, sIdx) => {
    const rawScene =
      generatedScenes.find((g) => g.sceneIndex === planned.index) ||
      generatedScenes[sIdx];
    const rawBeats = Array.isArray(rawScene?.beats) ? rawScene.beats : [];
    const scenePlanEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === planned.index);
    const plannedSceneLoc =
      scenePlanEntry?.locationId && locById.has(scenePlanEntry.locationId)
        ? locById.get(scenePlanEntry.locationId)
        : undefined;

    let sceneLighting = scenePlanEntry?.lightingMood || plannedSceneLoc?.moodTag || styleProfile.lighting;

    const beats: Beat[] = planned.beats.map((pb, bIdx) => {
      const beatClipSec = pb.estimatedSeconds || clipSec;
      const raw =
        rawBeats.find((g) => g.beatIndex === pb.beatIndex) ||
        rawBeats[bIdx];
      const plannedBeatShot = shotPlanByKey?.get(`${planned.index}:${pb.beatIndex}`);
      const plannedBeatLoc =
        plannedBeatShot?.locationId && locById.has(plannedBeatShot.locationId)
          ? locById.get(plannedBeatShot.locationId)
          : undefined;
      const rawLocId = typeof raw?.locationId === 'string' ? raw.locationId.trim() : '';
      const matchedLoc = rawLocId ? locById.get(rawLocId) : undefined;
      const rawInvalidLocationId = rawLocId && !matchedLoc ? rawLocId : undefined;
      const loc = matchedLoc || plannedBeatLoc || plannedSceneLoc || fallbackLoc;
      const locType = loc?.locationType || 'exterior';
      if (bIdx === 0 && !scenePlanEntry?.lightingMood && loc?.moodTag) {
        sceneLighting = loc.moodTag;
      }

      // 1. Clean frozen Start Frame prompt
      let startFrame = stripVideoMotionLeaksFromStartFrame(raw?.startFramePrompt || '');
      startFrame = startFrame.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
      startFrame = stripPromptMetaLeaksAndIds(startFrame, bible);
      startFrame = stripLeakedSheetTagsAndParentheticalEchoes(startFrame, knownEntityNames);
      startFrame = stripPromptBuzzwords(startFrame, bible.styleFamily);
      startFrame = stripPhotorealContamination(startFrame, bible.styleFamily);
      startFrame = startFrame.replace(/\bDetails\s*:.*$/i, '').trim();
      startFrame = startFrame.replace(/\blocked\s+art\s+style\s*(?::\s*)?/gi, '').replace(/\s{2,}/g, ' ').trim();
      if (subtitleSpec) {
        startFrame = stripModelSubtitleDuplicates(startFrame);
      }

      if (!startFrame) {
        const cleanFallbackStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;
        const placeClause = loc
          ? `${locType === 'interior' ? 'inside' : 'at'} ${loc.visualLock}`
          : `at ${styleProfile.setting}`;
        startFrame = `Medium eye-level shot depicting ${pb.textSpan} ${placeClause} under ${loc?.moodTag || styleProfile.lighting}, rendered in ${cleanFallbackStyle}.`;
      }

      // Exterior vs interior preposition guard
      if (loc && locType === 'exterior' && loc.name) {
        const escaped = escapeRegExp(loc.name);
        startFrame = startFrame.replace(
          new RegExp(`\\b(?:inside|indoors?\\s+(?:in|at)|interior\\s+of)\\s+(?:the\\s+)?${escaped}(?=$|[\\s.,;:!?)'"])`, 'gi'),
          `outside at ${loc.name}`
        );
      }
      if (loc && locType === 'interior' && loc.name) {
        const escaped = escapeRegExp(loc.name);
        startFrame = startFrame.replace(
          new RegExp(`\\b(?:outside\\s+in\\s+the\\s+open\\s+air\\s+of|outdoors?\\s+at)\\s+(?:the\\s+)?${escaped}(?=$|[\\s.,;:!?)'"])`, 'gi'),
          `inside ${loc.name}`
        );
      }

      // 4-digit Year Stamp enforcement & non-year title-card stripping (ignores model numbers like IBM 1401 even across split beats)
      let finalYearStamp = extractExplicitYearStamp(pb.textSpan);
      if (finalYearStamp && planned.narratorLine) {
        const yrDigits = finalYearStamp.replace(/[^0-9]/g, '');
        if (yrDigits.length === 4) {
          const narrMatch = planned.narratorLine.match(
            new RegExp(`(.{0,24})\\b${escapeRegExp(yrDigits)}\\b`, 'i')
          );
          if (narrMatch) {
            const beforeInNarr = narrMatch[1] || '';
            const isModelPrefix =
              /\b(?:model|series|type|mark|mk|version|ver|no\.?|number|num|code|unit|patent|room|suite|apt|apartment|platform|gate|track|pier|berth|dock|bay|ward|cell|vault|cellar|cistern|crypt|tomb|locker|box|case|file|claim|order|badge|route|highway|hwy|flight|train|bus|car|ship|hull|engine|locomotive|lot|plot|sector|zone|district|section|chapter|clause|article|page|line|item|part|batch|serial|ref|id|ext|port|channel|station|depot|hangar|building|bldg|tower|floor|level|deck|cabin|ledger|canon|bell|scroll|chart|map|tome|book|vol|volume|folio|codex|tablet|statue|monument|arch|bridge|quay|hatch|crate|pallet|parcel|bundle|tag|stamp|seal|key|ticket|pass|permit|license|deed|charter|writ|bill|act|statute|treaty|kiln|barrel|sluice|mill|forge|foundry|furnace|vat|cask|drum|keg|tank|weir|dam|canal|dike|levee|wharf|jetty|barn|shed|hut|shack|storehouse|warehouse|granary|stable|tram|booth|row|flat|tape|bench|shelf|node|module|terminal|pod|relay|drone|server|panel|console|beacon|airlock|shaft|tunnel|bunker|capsule|probe|shuttle)\s+$/i.test(
                beforeInNarr
              );
            const brandInNarr = beforeInNarr.match(/\b([A-Z]{2,6})\s+$/);
            const YEAR_PREPS = new Set(['IN', 'ON', 'AT', 'BY', 'OF', 'TO', 'AS', 'FROM', 'INTO', 'NEAR', 'OVER', 'PAST', 'DURING', 'BEFORE', 'AFTER', 'AROUND', 'UNTIL', 'SINCE', 'CIRCA', 'YEAR', 'THE', 'AND', 'BUT', 'FOR', 'NOR', 'YET', 'SO']);
            if (isModelPrefix || (brandInNarr && !YEAR_PREPS.has(brandInNarr[1]))) {
              finalYearStamp = undefined;
            }
          }
        }
      }
      if (finalYearStamp && !new RegExp(escapeRegExp(finalYearStamp), 'i').test(startFrame)) {
        startFrame = `${startFrame.replace(/[.,;:\s]+$/, '')}. Title-card lettering reads "${finalYearStamp}" in ${typoDesc}.`;
      } else if (!finalYearStamp) {
        if (
          /(?:(?:foreground|graphic|crisp|clean|minimal|small|subtle|digital|bold)\s+)*title[-\s]card(?:\s+overlay)?(?:\s+lettering)?\s+(?:reads|reading|displays|displaying|shows|showing)\b|title[-\s]card(?:\s+overlay)?\s+lettering/i.test(
            startFrame
          )
        ) {
          startFrame = startFrame
            .replace(
              /,?\s*(?:(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?,?\s*)?(?:(?:as|while|featuring|displaying|showing|showcasing|with|and\s+showing)\s+)?(?:an?\s+)?(?:(?:small|subtle|crisp|clean|minimal|digital|foreground|graphic|bold)\s+)*title[-\s]card(?:\s+overlay)?(?:\s+lettering)?\b[^.!?]*?(?=,\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\b|[.!?]|$)/gi,
              ''
            )
            .replace(
              /(^|[.!?]\s+)(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?\s*[.,;:]?(?=\s|$)/gi,
              '$1'
            );
        }
        // Strip stray year-stamped circles/badges/plates (including copied Scene 1 loop hook year badges)
        if (/\b(?:circle|badge|box|bar|banner|plate|band|rectangle|square)\s+with\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?/i.test(startFrame)) {
          startFrame = startFrame.replace(
            /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:an?\s+)?(?:(?:crisp|clean|bold|minimal|small|subtle|black|white|dark|ivory|circular|flat)\s+)*(?:circle|badge|box|bar|banner|plate|band|rectangle|square)\s+with\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?\s*(?:(?:printed|written|displayed|shown|set)\s+)?(?:inside\s+)?(?:(?:at|in|near|along)\s+(?:the\s+)?(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?)?/gi,
            ''
          );
        }
        // Strip hallucinated wall calendar year displays on non-year beats (e.g. "calendar display on wall reading 1941 in clean geometric font on a white plate")
        if (/\bcalendar(?:\s+display)?(?:\s+on\s+(?:the\s+)?wall)?\s+(?:reading|showing|displaying)\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?/i.test(startFrame)) {
          startFrame = startFrame.replace(
            /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:an?\s+)?(?:wall\s+)?calendar(?:\s+display)?(?:\s+on\s+(?:the\s+)?wall)?\s+(?:reading|showing|displaying)\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?(?:\s+in\s+[^.,;!?]+)?(?:\s+on\s+[^.,;!?]+)?/gi,
            ''
          );
        }
        // Fix mislabeled room/patent/model numbers called "year 1892" on non-year beats (keep as "number 1892" if 1892 is in narration, otherwise strip)
        if (/\byear\s+(?:1[0-9]{3}|20[0-9]{2})\b/i.test(startFrame)) {
          startFrame = startFrame.replace(
            /\byear\s+(1[0-9]{3}|20[0-9]{2})\b/gi,
            (_match, num: string) =>
              new RegExp(`\\b${escapeRegExp(num)}\\b`).test(pb.textSpan) ? `number ${num}` : ''
          );
        }
        // Strip stray font-overlay year badges on non-year beats (e.g. "Typewriter sans-serif mono overlay 1945 in bottom-left corner with dust noise")
        if (/\b(?:typewriter|sans[-\s]?serif|serif|mono(?:space)?|digital|graphic|text|font)\b[^.!?]{0,45}\boverlay\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?/i.test(startFrame)) {
          startFrame = startFrame.replace(
            /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:an?\s+)?(?:[a-z-]+\s+){0,4}\b(?:typewriter|sans[-\s]?serif|serif|mono(?:space)?|digital|graphic|text|font)\b[^.!?]{0,45}\boverlay\s+["']?(?:1[0-9]{3}|20[0-9]{2})["']?(?:\s+(?:in|at|near|along)\s+[^.,;!?]+)?/gi,
            ''
          );
        }
        // Also strip stray non-year monospaced/pixel year bars & overlays
        if (/\b(?:monospaced?\s+pixel|pixel\s+(?:block\s+)?font|black\s+rectangular\s+(?:background\s+)?bar)\b/i.test(startFrame)) {
          startFrame = startFrame
            .replace(
              /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:a\s+)?(?:bright\s+|bold\s+|crisp\s+)?(?:white|ivory|yellow|amber|black)?\s*["“']?\d{4}["”']?\s*(?:text\s+)?(?:in\s+)?(?:monospaced?\s+|retro\s+)?(?:pixel\s+)?(?:block\s+)?font(?:\s+as\s+a\s+transparent\s+overlay)?(?:\s+(?:on|over)\s+(?:a\s+)?black\s+rectangular(?:\s+background)?\s+bar)?(?:\s+(?:at|in|near)\s+(?:the\s+)?(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame))?)?/gi,
              ''
            )
            .replace(
              /,?\s*(?:monospaced?\s+|retro\s+)?pixel\s+(?:block\s+)?font(?:\s+in\s+[a-z-]+)?\s+(?:reading|displaying|showing)\s+["“']?\d{4}["”']?(?:\s+(?:at|in|near)\s+(?:the\s+)?(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame))?)?/gi,
              ''
            )
            .replace(
              /\.?\s*(?:Bright\s+)?(?:White|Ivory|Yellow|Amber)?\s*["“']?\d{4}["”']?\s+text\s+in\s+(?:monospaced?\s+)?pixel\s+font[^.!?]*[.!?]?/gi,
              ''
            );
        }
        startFrame = startFrame
          .replace(/([.!?])\s*[.!?]+/g, '$1')
          .replace(/,\s*\./g, '.')
          .replace(/,\s*,+/g, ',')
          .replace(/\s{2,}/g, ' ')
          .trim();
      }
      // Never let a character physically hold a graphic title card inside the scene
      startFrame = startFrame
        .replace(/,?\s*\bholding\s+(?:a|an)\s+[^.,;!?]{0,70}\btitle[\s-]+card\b/gi, '')
        .replace(/,\s*,+/g, ',')
        .replace(/\s{2,}/g, ' ')
        .trim();

      startFrame = polishStoryboardProse(deduplicateSentences(startFrame))
        .replace(/[.,;:\s]+$/, '')
        .trim();
      // Ensure locked art style medium prefix is preserved (re-attaches prefix when model echoed only palette tail)
      const fullArtStyle = (stripLightingFromArtStyle(styleProfile.artStyle || '') || styleProfile.artStyle || '').trim();
      if (fullArtStyle) {
        // Strip earlier exact duplicate comma-separated style clauses echoed before the final fullArtStyle tail
        const styleClauses = fullArtStyle
          .split(',')
          .map((c) => c.trim())
          .filter((c) => c.length >= 16);
        for (const clause of styleClauses) {
          const rx = new RegExp(escapeRegExp(clause), 'gi');
          const matches = startFrame.match(rx);
          if (matches && matches.length >= 2) {
            let kept = 0;
            startFrame = startFrame
              .replace(new RegExp(`,?\\s*${escapeRegExp(clause)}(?=[,.;!?]|$)`, 'gi'), (m) => {
                kept += 1;
                return kept < matches.length ? '' : m;
              })
              .replace(/\s+,/g, ',')
              .replace(/,\s*,+/g, ',')
              .replace(/\s{2,}/g, ' ')
              .trim();
          }
        }
      }
      if (fullArtStyle && !new RegExp(escapeRegExp(fullArtStyle), 'i').test(startFrame)) {
        const splitMatch = fullArtStyle.match(/^(.+?)\s+(in|with)\s+(.+)$/i);
        const styleHead = splitMatch ? splitMatch[1].trim() : fullArtStyle;
        const styleConn = splitMatch ? splitMatch[2].toLowerCase() : '';
        const styleTail = splitMatch ? splitMatch[3].trim() : '';
        const headWords = styleHead
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3);
        const sfLow = startFrame.toLowerCase();
        const hasHeadPrefix =
          headWords.length > 0 &&
          headWords.slice(0, Math.min(2, headWords.length)).every((w) => new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i').test(sfLow));
        if (!hasHeadPrefix) {
          const tailLead = styleTail
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 3)
            .slice(0, 3);
          const tailRx =
            tailLead.length >= 2
              ? new RegExp(`\\b${escapeRegExp(tailLead[0])}\\s+${escapeRegExp(tailLead[1])}`, 'i')
              : null;
          if (tailRx && tailRx.test(startFrame)) {
            startFrame = startFrame.replace(tailRx, (m) => `${styleHead} ${styleConn} ${m}`);
          } else {
            const lead2 = fullArtStyle
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length >= 3)
              .slice(0, 2);
            if (lead2.length >= 2) {
              startFrame = startFrame
                .replace(
                  new RegExp(
                    `[,.;\\s]*(?:rendered|depicted|styled|illustrated)\\s+in\\s+${escapeRegExp(lead2[0])}\\s+${escapeRegExp(lead2[1])}[^.!?]*[.!?]?$`,
                    'i'
                  ),
                  ''
                )
                .trim();
            }
            startFrame = `${startFrame.replace(/[.,;:\s]+$/, '')}, ${fullArtStyle}`;
          }
        }
      }
      // Sync shotType and cameraAngle directly from the Start Frame opening text
      const syncedMeta = syncShotMetadataWithStartFrame(
        startFrame,
        raw?.shotType,
        raw?.cameraAngle
      );
      const shotType = formatCameraMovementTitleCase(syncedMeta.shotType).replace(/\bOver-The-Shoulder\b/g, 'Over-the-Shoulder');
      const angleSynced = syncEyeLevelOpeningToPlannedAngle(
        startFrame,
        syncedMeta.cameraAngle,
        plannedBeatShot?.cameraAngle
      );
      startFrame = angleSynced.prompt;
      const cameraAngle = angleSynced.cameraAngle;

      // Deterministically anchor exact Continuity Sheet names into startFrame (never touching i2vMotionPrompt)
      const resolvedCastIds =
        Array.isArray(raw?.castIds) && raw.castIds.length > 0
          ? raw.castIds
          : plannedBeatShot?.castIds || [];
      const activeCast = resolvedCastIds
        .map((cid) => castById.get(cid))
        .filter((member): member is NonNullable<typeof member> =>
          Boolean(member && (!member.firstSceneIndex || member.firstSceneIndex <= planned.index))
        );
      startFrame = ensureExactReferenceNames({
        prompt: startFrame,
        location: loc,
        activeCast,
        shotType,
        allCast: bible.cast,
        artStyle: fullArtStyle,
      });

      const subtitleStartDirective = subtitleSpec ? ` ${subtitleSpec.imageDirective(pb.textSpan)}` : '';
      startFrame = `${startFrame.replace(/[.,;:\s]+$/, '')}.${subtitleStartDirective} ${aspectFlag}`;

      // 3. Clean & structure Flow Motion prompt
      let motionRaw = (raw?.i2vMotionPrompt || '').replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
      motionRaw = stripPromptMetaLeaksAndIds(motionRaw, bible);
      motionRaw = stripPromptBuzzwords(motionRaw, bible.styleFamily);
      motionRaw = stripPhotorealContamination(motionRaw, bible.styleFamily);
      motionRaw = motionRaw.replace(/^\(\s*~?\s*\d+\s*s(?:\s+clip)?\s*\)\s*/i, '').trim();
      if (subtitleSpec) {
        motionRaw = stripModelSubtitleDuplicates(motionRaw);
      }

      if (loc && locType === 'interior' && loc.name) {
        const escaped = escapeRegExp(loc.name);
        motionRaw = motionRaw.replace(
          new RegExp(`\\bAt\\s+(?:the\\s+)?${escaped}\\b`, 'gi'),
          `Inside ${loc.name}`
        );
      }

      const { bodyWithoutAudio, audioLine } = normalizeAudioSuffix({
        rawMotion: motionRaw,
        ambientSfx: raw?.ambientSfx,
        narratorLine: pb.textSpan,
        includeVoiceover,
      });

      const cameraMovement = formatCameraMovementTitleCase(raw?.cameraMovement);
      let motionBody = polishStoryboardProse(
        deduplicateSentences(bodyWithoutAudio)
          .replace(/\b(?:static|locked[\s-]?off)\s+(zoom(?:[\s-]?(?:in|out))?|pan(?:ning)?|tilt(?:ing)?|dolly(?:ing)?|push[\s-]?in|pull[\s-]?back|track(?:ing)?)\b/gi, 'smooth $1')
          .replace(/\b(slow|gentle|subtle)\s+smooth\s+/gi, '$1 ')
          .replace(
            /\b(Slow Push-In|Lateral Parallax Truck|Subtle 30-Degree Arc|Crane Boom Up|Crane Boom Down|Pedestal Down|Macro Penetration Push-In|Impact Micro-Shake|Whip Pan|Locked-Off Static)\b/g,
            (m) => m.toLowerCase()
          )
          .replace(/\bHandheld\s+POV\b/g, 'handheld POV')
          .trim()
      );
      const moveLower = cameraMovement.toLowerCase();
      const moveArt = indefiniteArticle(moveLower);
      if (!motionBody) {
        motionBody = /\b(?:static|locked[\s-]?off|still|hold\s+steady)\b/i.test(cameraMovement)
          ? `Subtle continuous movement unfolds across the frame while the camera holds steady for ${beatClipSec} seconds.`
          : `Subtle continuous movement unfolds across the frame with ${moveArt} ${moveLower} while lighting remains steady.`;
      } else if (!CAMERA_MOVE_VERB_RE.test(motionBody)) {
        motionBody = /\b(?:static|locked[\s-]?off|still|hold\s+steady)\b/i.test(cameraMovement)
          ? `${motionBody.replace(/[.,;:\s]+$/, '')}. The camera holds steady for ${beatClipSec} seconds.`
          : `${motionBody.replace(/[.,;:\s]+$/, '')}. Camera performs ${moveArt} ${moveLower} over ${beatClipSec} seconds.`;
      }

      const subtitleMotionDirective = subtitleSpec
        ? ` ${subtitleSpec.videoMotionDirective(pb.textSpan)}`
        : '';
      const i2vMotionPrompt = collapseConsecutiveDuplicateWords(
        `(~${beatClipSec}s clip) ${motionBody.replace(/[.,;:\s]+$/, '')}.${subtitleMotionDirective} ${audioLine}`
      );
      startFrame = collapseConsecutiveDuplicateWords(
        stripLeakedYearStampOverlay(startFrame, Boolean(finalYearStamp))
      );

      const isFirstBeatOfStory = planned.index === 1 && bIdx === 0;
      const rawTransition = raw?.transitionType;
      const transitionType: 'Continuous' | 'Cut' =
        rawTransition === 'Continuous' || rawTransition === 'Cut'
          ? isFirstBeatOfStory
            ? 'Cut'
            : rawTransition
          : !isFirstBeatOfStory && prevResolvedLocationId && loc?.id && prevResolvedLocationId === loc.id
            ? 'Continuous'
            : 'Cut';
      prevResolvedLocationId = loc?.id;

      return {
        beatIndex: pb.beatIndex,
        textSpan: pb.textSpan,
        startFramePrompt: startFrame,
        i2vMotionPrompt,
        imagePrompt: i2vMotionPrompt,
        estimatedSeconds: beatClipSec,
        shotType,
        cameraAngle,
        cameraMovement,
        transitionType,
        locationId: loc?.id,
        ...(rawInvalidLocationId ? { rawInvalidLocationId } : {}),
        castIds: resolvedCastIds,
        view: locType === 'interior' ? 'interior' : 'exterior',
        ...(raw?.visualJob ? { visualJob: cleanText(raw.visualJob) } : {}),
        ...(finalYearStamp ? { yearStamp: finalYearStamp } : {}),
      };
    });

    const totalSceneSec =
      Math.round(beats.reduce((sum, bt) => sum + (bt.estimatedSeconds || clipSec), 0) * 10) / 10;

    return {
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: totalSceneSec,
      ...(scenePlanEntry?.timeOfDay ? { timeOfDay: scenePlanEntry.timeOfDay } : {}),
      lightingState: sceneLighting,
      beats,
    };
  });
}

export function findVideoContinuityIssues(
  scenes: Scene[],
  bible: StoryBible
): VideoContinuityIssue[] {
  const issues: VideoContinuityIssue[] = [];
  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const isStylized = Boolean(bible.styleFamily && NON_PHOTOREAL_FAMILIES.has(bible.styleFamily));

  const flatBeats: Array<{ sceneIndex: number; beat: Beat }> = [];
  for (const sc of scenes) {
    for (const b of sc.beats || []) {
      flatBeats.push({ sceneIndex: sc.index, beat: b });
    }
  }

  const activeBlackoutScenes = new Set<number>();
  let inBlackout = false;
  for (const sc of [...scenes].sort((a, b) => a.index - b.index)) {
    const narr = sc.narratorLine || '';
    if (
      /\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty)\s*(?:-|\s)?\s*(?:years?|decades?|months?|weeks?|days?)\s+later\b|\b(?:in\s+(?:19|20)\d{2}|next\s+morning|the\s+following\s+morning|at\s+dawn|sunrise|sunlit|lights?\s+(?:came|flickered)\s+back|power\s+returned|today|nowadays)\b/i.test(
        narr
      )
    ) {
      inBlackout = false;
    } else if (
      /\b(?:air-raid\s+blackout|blackout\s+killed|power\s+outage|blown\s+(?:street\s+)?fuse|every\s+overhead\s+fluorescent\s+tube\s+went\s+(?:completely\s+)?dead|went\s+dark|plunged\s+.*\s+darkness)\b/i.test(
        narr
      )
    ) {
      inBlackout = true;
    } else if (inBlackout) {
      activeBlackoutScenes.add(sc.index);
    }
  }

  for (let i = 0; i < flatBeats.length; i++) {
    const { sceneIndex, beat: b } = flatBeats[i];
    const startFrame = b.startFramePrompt || '';
    const motion = b.i2vMotionPrompt || '';
    const motionBody = motion
      .replace(/^\(\s*~?\s*\d+\s*s(?:\s+clip)?\s*\)\s*/i, '')
      .replace(/\bAudio\s*:.*$/i, '')
      .trim();
    const startFrameVisual = startFrame
      .replace(/Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*?(?=\s*--ar\b|$)/gi, '')
      .trim();
    const motionVisual = motionBody
      .replace(/Keep\s+the\s+embedded\s+subtitle\s*"[^"]*"[\s\S]*$/gi, '')
      .trim();

    // 1. Spoilers before firstSceneIndex
    for (const cid of b.castIds || []) {
      const m = castById.get(cid);
      if (sceneIndex > 1 && m && m.firstSceneIndex && sceneIndex < m.firstSceneIndex) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'early_cast_spoiler',
          message: `${m.name} appears before Scene ${m.firstSceneIndex}.`,
        });
      }
    }
    const loc = b.locationId ? locById.get(b.locationId) : undefined;
    if (sceneIndex > 1 && loc && loc.firstSceneIndex && sceneIndex < loc.firstSceneIndex) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'early_location_spoiler',
        message: `${loc.name} appears before Scene ${loc.firstSceneIndex}.`,
      });
    }

    // 2. Empty/static Flow Motion prompt
    const wordCount = motionBody.split(/\s+/).filter(Boolean).length;
    if (wordCount < 10 || (!ACTION_VERB_RE.test(motionBody) && !CAMERA_MOVE_VERB_RE.test(motionBody))) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'static_motion_prompt',
        message: 'Flow Motion prompt lacks continuous physical action or camera movement.',
      });
    } else if (
      (() => {
        const freezeMatch = motionBody.match(
          /\b([a-z][a-z'-]*)\s+(?:remains?|stays?|stands?|sits?)\s+(?:perfectly\s+|completely\s+|entirely\s+)?(?:static|still|motionless|frozen)\b/i
        );
        if (!freezeMatch) return false;
        const subj = freezeMatch[1].toLowerCase();
        return !/^(?:camera|frame|lens|shot|view|subtitle|subtitles|text|caption|captions|overlay|lighting|light|tripod|microphone)$/.test(
          subj
        );
      })()
    ) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'static_motion_prompt',
        message: 'Subject or scene "remains still/static"; replace with restrained micro-life (breathing, drifting dust, pulsing glow, or shifting light).',
      });
    }

    // 2b. Stacked / conflicting camera axes in a single clip
    const conflictingAxes = detectConflictingCameraMoves(motionBody);
    if (conflictingAxes.length >= 2) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'conflicting_camera_moves',
        message: `Stacks conflicting camera moves (${conflictingAxes.join(' + ')}) in one clip; pick ONE dominant AI-safe camera movement.`,
      });
    }

    // 3. Missing Audio cue
    if (!/\bAudio\s*:/i.test(motion)) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'missing_audio_cue',
        message: 'Flow Motion prompt is missing its Audio: line.',
      });
    }

    // 4. Leftover motion wording inside frozen Start Frame
    if (START_FRAME_MOTION_LEAK_RE.test(startFrameVisual)) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'motion_in_start_frame',
        message: 'Start Frame contains motion words; keep it 100% frozen.',
      });
    }

    // 5. 3+ consecutive clips repeating identical location, shotType, and cameraAngle (spans scene boundaries)
    if (i >= 2) {
      const p1 = flatBeats[i - 1].beat;
      const p2 = flatBeats[i - 2].beat;
      if (
        b.locationId === p1.locationId &&
        p1.locationId === p2.locationId &&
        (b.shotType || '').toLowerCase() === (p1.shotType || '').toLowerCase() &&
        (p1.shotType || '').toLowerCase() === (p2.shotType || '').toLowerCase() &&
        (b.cameraAngle || '').toLowerCase() === (p1.cameraAngle || '').toLowerCase() &&
        (p1.cameraAngle || '').toLowerCase() === (p2.cameraAngle || '').toLowerCase()
      ) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'repeated_framing',
          message: `Repeats ${b.shotType} (${b.cameraAngle}) for 3 consecutive clips in the same location.`,
        });
      }
    }

    // 5b. Consecutive Locked-Off Static clips, Locked-Off Static on a Wide Shot, 2 consecutive identical shot+angle+cameraMovement setups, OR 3+ consecutive identical dynamic cameraMovement clips
    const curMove = (b.cameraMovement || '').trim().toLowerCase();
    const isLockedStatic = /^locked[-\s]?off\s+static$/i.test(curMove);
    if (isLockedStatic && /\bwide\b/i.test(b.shotType || '')) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'repeated_framing',
        message: 'Uses "Locked-Off Static" on a Wide Shot; reserve Locked-Off Static for tight Close-Ups and use Lateral Parallax Truck, Slow Push-In, or Crane Boom Up on Wide Shots.',
      });
    } else if (i >= 1) {
      const prevBeat = flatBeats[i - 1].beat;
      const prevMove = (prevBeat.cameraMovement || '').trim().toLowerCase();
      const sameShotAndAngle =
        Boolean(b.shotType && prevBeat.shotType) &&
        (b.shotType || '').trim().toLowerCase() === (prevBeat.shotType || '').trim().toLowerCase() &&
        (b.cameraAngle || '').trim().toLowerCase() === (prevBeat.cameraAngle || '').trim().toLowerCase();
      if (isLockedStatic && /^locked[-\s]?off\s+static$/i.test(prevMove)) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'repeated_framing',
          message: `Repeats "${b.cameraMovement}" on consecutive clips; switch this clip to a dynamic AI-safe camera movement (Slow Push-In, Lateral Parallax Truck, Subtle 30-Degree Arc, or Handheld POV).`,
        });
      } else if (curMove && curMove === prevMove && sameShotAndAngle) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'repeated_framing',
          message: `Repeats identical "${b.shotType} · ${b.cameraAngle} · ${b.cameraMovement}" back-to-back with the previous clip; vary shot size, camera angle, or camera movement.`,
        });
      } else if (i >= 2 && curMove && curMove !== 'static' && curMove === prevMove) {
        const prev2Move = (flatBeats[i - 2].beat.cameraMovement || '').trim().toLowerCase();
        if (curMove === prev2Move) {
          issues.push({
            sceneIndex,
            beatIndex: b.beatIndex,
            code: 'repeated_framing',
            message: `Repeats "${b.cameraMovement}" for 3 consecutive clips; switch to a contrasting camera movement.`,
          });
        }
      }
    }

    // 6. Photoreal contamination on stylized art OR retro-3D jargon on non-retro styles OR optical blur on retro-3D
    if (isStylized && (PHOTOREAL_CONTAMINATION_RE.test(startFrameVisual) || PHOTOREAL_CONTAMINATION_RE.test(motionVisual))) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'style_contamination',
        message: 'Photoreal lens or skin term clashes with the locked stylized art mode.',
      });
    }
    const isRetro3DStyle = RETRO_3D_STYLE_RE.test(
      `${bible.styleTag || ''} ${bible.worldStyle || ''} ${bible.styleFamily || ''}`
    );
    if (!isRetro3DStyle) {
      const retroMatch = `${startFrameVisual} ${motionVisual}`.match(RETRO_3D_CONTAMINATION_RE);
      if (retroMatch) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'style_contamination',
          message: `Retro-3D term "${retroMatch[0]}" clashes with "${bible.worldStyle || bible.styleFamily}"; use style-native surface wording.`,
        });
      }
    } else {
      const blurMatch = `${startFrameVisual} ${motionVisual}`.match(RETRO_3D_BLUR_CONTAMINATION_RE);
      if (blurMatch) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'style_contamination',
          message: `Optical blur phrase "${blurMatch[0]}" clashes with crisp retro low-poly 3D rendering; keep edges sharp and faceted.`,
        });
      }
    }

    // 6b. Missing locked character appearance specifics on Wide/Medium Start Frames & locked prop color drift
    for (const msg of findMissingCharacterAppearanceMessages(startFrameVisual, b.shotType, sceneIndex, bible, b.cameraAngle)) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'missing_character_appearance',
        message: msg,
      });
    }
    for (const msg of findPropColorDriftMessages(`${startFrameVisual} ${motionVisual}`, bible)) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'prop_color_drift',
        message: msg,
      });
    }

    // 7. Raw snake_case ID leak
    const snakeMatch = `${startFrameVisual} ${motionVisual}`.match(SNAKE_CASE_LEAK_RE);
    if (snakeMatch) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'snake_case_leak',
        message: `Raw identifier "${snakeMatch[0]}" leaked into the prompt.`,
      });
    }

    const parentScene = scenes.find((s) => s.index === sceneIndex);
    const parentNarr = parentScene?.narratorLine || '';

    // 8. Unfilmable abstractions & visual-prose audio leaks inside Start Frame or Flow Motion prose (excluding literal embedded subtitle text)
    const absMatch = `${startFrameVisual} ${motionVisual}`.match(
      /\b(?:memory\s+of\s+the\s+[a-z]+|to\s+signify\b|signif(?:y|ies|ying)\b|holding\s+the\s+legacy\s+together|highlighting\s+the\b|capturing\s+a\s+moment\s+of\b|structural\s+anchors?|conveying\s+(?:[a-z]+\s+){0,2}(?:confusion|dread|fear|grief|strain|tension|emotion|feeling|panic|sorrow|despair|anxiety|disorientation)|symboliz(?:e|es|ing)\s+[^.,;!?]{1,40}|representing\s+(?:the\s+)?(?:forgotten|protection|past|sacrifices?|memory|passage|history|time|legacy)|unseen\s+(?:presence|hum)|resonates?\s+through|as\s+(?:he|she|they)\s+realizes?\b|in\s+realization\b|shutter\s+sound\b|thunder\s+vibration\b|hums?\s+with\b|(?:the\s+)?(?:sharp\s+|loud\s+|faint\s+|distant\s+)?sounds?\s+of\s+[a-z]+\b|(?:floorboards?|wood|boards?|hinges?|stairs?|beams?|timber|rafters?|hull|steel|roof|joists?|girders?|shed|barn|house|cabin|hut|building|structure|walls?)\s+(?:creak(?:s|ed|ing)?|groan(?:s|ed|ing)?)|structural\s+groaning|(?:groaning|creaking)\s+(?:[a-z-]+\s+){0,3}(?:beams?|wood|timber|rafters?|floorboards?|hull|steel|roof|joists?|girders?|support)|metallic\s+whine|(?:feeling|rush|lingering)\s+(?:of\s+)?dread|lingering\s+dread|quiet\s+ache(?:\s+of\s+[a-z]+)?|pale\s+chill\s+of\s+[a-z]+|sharp\s+jolt\s+of\s+[a-z]+|cold\s+knot\s+of\s+[a-z]+|crushing\s+burden\s+of\s+[a-z]+|aching\s+hollow\s+chest|weight\s+of\s+memory|faint\s+tremor|distant\s+rumble\s+of\s+[a-z]+|eerie\s+silence|silence\s+echo(?:ed|es|ing)?|to\s+emphasize\s+the\b|emphasizing\s+the\b|nature\s+of\s+the\b|looping\s+the\s+(?:scene|shot|frame)\s+back|start\s+of\s+the\s+journey|back\s+to\s+the\s+beginning)\b/i
    );
    if (absMatch) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'unfilmable_abstraction',
        message: `Unfilmable wording "${absMatch[0]}"; replace with concrete camera-visible action or prop detail.`,
      });
    }

    // 9. Active/flickering overhead fluorescent or harsh artificial overhead lighting during blackout/streetlight-shutoff/sunset, OR warm sunlight during an ongoing blackout
    const combinedBeatText = `${parentNarr} ${b.textSpan || ''}`;
    const isStreetlightShutoff =
      /\b(?:turned\s+off\s+the\s+streetlights?|streetlights?\s+(?:went|go|turned|shut|flicker(?:ed)?)\s+(?:out|off|dark)|extinguished\s+the\s+streetlights?)\b/i.test(
        combinedBeatText
      );
    const isActiveOverheadInBlackout =
      (/\b(?:power\s+outage|blackout|completely\s+dead)\b/i.test(combinedBeatText) || isStreetlightShutoff) &&
      /\b(?:flickering|glowing|bright|harsh|buzzing|lit)\s+(?:overhead\s+)?(?:fluorescent|artificial\s+overhead|overhead\s+artificial|streetlights?)\b|\b(?:harsh|buzzing)\s+fluorescent\s+overhead\b|\bharsh\s+artificial\s+overhead\s+lighting\b/i.test(
        `${startFrameVisual} ${motionVisual}`
      ) &&
      !/\b(?:unlit|dead|dark|off|extinguished)\s+(?:overhead\s+)?(?:fluorescent|streetlights?|lamps?)\b|\b(?:fluorescent|streetlights?)\s+(?:lights?|tubes?)?\s*(?:overhead\s+)?(?:are|is|go|went)\s+(?:dark|dead|off|unlit|extinguished)\b/i.test(
        startFrameVisual
      ) &&
      !/\b(?:before\s+(?:she|he|they)\s+replied|snap\s+off|die\s+out)\b/i.test(`${b.textSpan || ''} ${motionVisual}`);
    const isSunsetWithArtificialOverhead =
      /\b(?:by\s+sunset|at\s+sunset|during\s+sunset|dusk)\b/i.test(combinedBeatText) &&
      /\bharsh\s+artificial\s+overhead\s+lighting\b/i.test(`${startFrame} ${motionBody}`);
    const isSunlightInOngoingBlackout =
      activeBlackoutScenes.has(sceneIndex) &&
      loc?.locationType !== 'exterior' &&
      /\b(?:warm\s+sunlight|golden\s+sunlight|bright\s+sunlight|sunbeams|sun-drenched|sunlit)\b/i.test(
        `${startFrame} ${motionBody}`
      );
    if (isActiveOverheadInBlackout || isSunsetWithArtificialOverhead || isSunlightInOngoingBlackout) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'lighting_contradiction',
        message: isSunlightInOngoingBlackout
          ? 'Ongoing blackout interior scene reverted to warm/golden sunlight; keep the room dark with candle/flashlight/emergency glow.'
          : isSunsetWithArtificialOverhead
            ? 'Sunset beat uses harsh artificial overhead lighting; match warm low-angle orange/amber sunset light and long shadows.'
            : 'Blackout/streetlight-shutoff beat still lights the scene with active overhead/artificial lighting; keep lamps/tubes unlit and use candlelight, emergency glow, or darkness.',
      });
    }

    // 10. Historical prop teleported into a modern analogy room (e.g. subway bench or library shelf)
    //     Do NOT flag historical artifacts that remain preserved, exhibited, or standing today.
    const isGenuineModernAnalogy =
      /\b(?:imagine|like\s+(?:when|a|an)|just\s+like|similarly|same\s+way|modern\s+(?:day\s+)?(?:example|equivalent|analogy)|whenever\s+(?:a|an|someone)|nowadays|today\s+(?:we|you|people|someone|commuters?|students?|drivers?|workers?))\b/i.test(
        parentNarr
      );
    const isPreservedDisplayContext =
      /\b(?:museum|gallery|exhibit(?:ed|ion)?|display(?:ed)?|on\s+display|display\s+case|glass\s+case|pedestal|plinth|monument|memorial|preserved|remains|still\s+stands?|still\s+kept|kept\s+in|still\s+there|archive|vault|cellar|crypt|tomb|atrium|tower|cathedral|fortress|castle|palace|abbey|church|shrine|temple)\b/i.test(
        `${parentNarr} ${b.textSpan || ''} ${loc?.name || ''} ${startFrame}`
      );
    if (isGenuineModernAnalogy && loc && !isPreservedDisplayContext) {
      for (const prop of bible.props || []) {
        if (!prop.firstSceneIndex || prop.firstSceneIndex >= sceneIndex) continue;
        const propStop = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'one', 'two', 'old', 'new', 'big', 'red', 'dim']);
        const propWords = prop.name
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3 && !propStop.has(w));
        if (propWords.length < 2) continue;
        const headNoun = propWords[propWords.length - 1];
        const descriptors = propWords.slice(0, -1);
        const sfLow = startFrame.toLowerCase();
        const wordPresent = (w: string) => new RegExp(`\\b${w}\\b`, 'i').test(sfLow);
        if (wordPresent(headNoun) && descriptors.some((d) => wordPresent(d))) {
          issues.push({
            sceneIndex,
            beatIndex: b.beatIndex,
            code: 'teleported_prop',
            message: `Historical prop "${prop.name}" appears inside modern analogy setting "${loc.name}"; keep the frame on the modern person or cut back to its original hiding place/museum.`,
          });
          break;
        }
      }
    }
    // 10b. Age / life-stage contradiction (e.g. infant with athletic build)
    const ageMatch = `${startFrameVisual} ${motionVisual}`.match(AGE_STATE_CONTRADICTION_RE);
    if (ageMatch) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'age_state_contradiction',
        message: `Age contradiction "${ageMatch[0]}": remove mismatched adult or child traits from infant/newborn beats.`,
      });
    }

    // 10c. Aged named character anonymized without their name
    const unnamedAgedMsg = findUnnamedAgedCharacterMessage(parentNarr, startFrameVisual, sceneIndex, bible);
    if (unnamedAgedMsg) {
      issues.push({
        sceneIndex,
        beatIndex: b.beatIndex,
        code: 'unnamed_aged_character',
        message: unnamedAgedMsg,
      });
    }

    // 10d. Stray hallucinated year stamp on a beat without a 4-digit calendar year in narration
    if (!extractExplicitYearStamp(b.textSpan || '')) {
      const strayMatch = startFrameVisual.match(STRAY_LETTERING_YEAR_RE);
      if (strayMatch) {
        const strayDateLabel = strayMatch[1] || strayMatch[2] || strayMatch[0];
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'stray_year_stamp',
          message: `Hallucinated year "${strayDateLabel}" on a non-year beat; remove all date/cardboard/letterpress/title-card text.`,
        });
      }
    }
  }

  // 11. Intra-scene rapid location ping-pong (A -> B -> A -> B) or unregistered jump (A -> unknown -> A), & dropped active Character State Timeline locks
  for (const sc of scenes) {
    const scBeats = sc.beats || [];
    const flaggedWhiplashIdx = new Set<number>();
    for (let j = 2; j < scBeats.length; j++) {
      const curLoc = scBeats[j].locationId;
      const midLoc = scBeats[j - 1].locationId;
      const prevLoc = scBeats[j - 2].locationId;
      if (curLoc && midLoc && prevLoc && curLoc === prevLoc && curLoc !== midLoc) {
        if (!locById.has(midLoc)) {
          if (!flaggedWhiplashIdx.has(j - 1)) {
            flaggedWhiplashIdx.add(j - 1);
            issues.push({
              sceneIndex: sc.index,
              beatIndex: scBeats[j - 1].beatIndex,
              code: 'location_whiplash',
              message: `Location bounces through unregistered location "${midLoc}" and right back inside Scene ${sc.index}.`,
            });
          }
        } else if (j + 1 < scBeats.length && scBeats[j + 1].locationId === midLoc) {
          if (!flaggedWhiplashIdx.has(j)) {
            flaggedWhiplashIdx.add(j);
            const midName = locById.get(midLoc)?.name || midLoc;
            issues.push({
              sceneIndex: sc.index,
              beatIndex: scBeats[j].beatIndex,
              code: 'location_whiplash',
              message: `Rapid location ping-pong alternating with ${midName} inside Scene ${sc.index}.`,
            });
          }
        }
      }
    }

    for (const stIss of findOmittedStateLockIssues(sc, bible, (bt) => bt.startFramePrompt || bt.imagePrompt || '')) {
      issues.push({
        sceneIndex: stIss.sceneIndex,
        beatIndex: stIss.beatIndex,
        code: 'omitted_state_lock',
        message: stIss.message,
      });
    }
  }

  // 12. 3+ consecutive Eye-Level shots across the storyboard
  let consecutiveEyeLevel = 0;
  for (const { sceneIndex, beat: bt } of flatBeats) {
    const ang = (bt.cameraAngle || '').trim().toLowerCase();
    if (ang === 'eye-level' || ang === 'eye level') {
      consecutiveEyeLevel += 1;
      if (consecutiveEyeLevel >= 3) {
        issues.push({
          sceneIndex,
          beatIndex: bt.beatIndex,
          code: 'repeated_angle_run',
          message:
            'Three or more consecutive Eye-Level shots in a row; switch this clip to Low-Angle, High-Angle, Overhead, or Over-the-Shoulder for stronger visual variety.',
        });
        consecutiveEyeLevel = 0;
      }
    } else {
      consecutiveEyeLevel = 0;
    }
  }

  // 13. SceneStateGraph structural checks (zone_conflict, camera_contradiction, explicit wardrobe color shift)
  for (const gIss of collectStateGraphContinuityIssues(scenes, bible, 'video')) {
    issues.push({
      sceneIndex: gIss.sceneIndex,
      beatIndex: gIss.beatIndex,
      code: gIss.code,
      message: gIss.message,
    });
  }

  // 14. Missing visible beat action parity (pregnancy, birth, swallow, freed, chained)
  for (const { sceneIndex, beat: bt } of flatBeats) {
    const startVisual = (bt.startFramePrompt || bt.imagePrompt || '')
      .replace(/Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*?(?=\s*--ar\b|$)/gi, '')
      .trim();
    const motionVisual = (bt.i2vMotionPrompt || '')
      .replace(/\bAudio\s*:.*$/i, '')
      .trim();
    const missingActionMsg = findMissingBeatActionMessage(
      bt.textSpan || '',
      `${startVisual} ${motionVisual}`
    );
    if (missingActionMsg) {
      issues.push({
        sceneIndex,
        beatIndex: bt.beatIndex,
        code: 'missing_beat_action',
        message: missingActionMsg,
      });
    }
  }

  // 15. Withheld secret spoilers, irreversible prop/location state contradictions, named-entity grounding, setting/anchor locks, and flat emotion labels
  const getVidStartPrompt = (bt: Beat) => bt.startFramePrompt || bt.imagePrompt || '';
  const getVidCombinedPrompt = (bt: Beat) => {
    const startVis = (bt.startFramePrompt || bt.imagePrompt || '')
      .replace(/Embedded\s+subtitle\s+overlay\s+reading\s*"[^"]*"[\s\S]*?(?=\s*--ar\b|$)/gi, '')
      .trim();
    const motionVis = (bt.i2vMotionPrompt || '').replace(/\bAudio\s*:.*$/i, '').trim();
    return `${startVis} ${motionVis}`.trim();
  };
  for (const sIss of [
    ...findWithheldSpoilerIssues(scenes, bible, getVidStartPrompt),
    ...findPropAndLocationStateContradictions(scenes, bible, getVidStartPrompt),
    ...findMissingNamedEntityIssues(scenes, bible, getVidStartPrompt),
    ...findMissingLocationAnchorIssues(scenes, bible, getVidStartPrompt),
    ...findSceneSettingMismatchIssues(scenes, bible, getVidStartPrompt),
    ...findFlatEmotionLabelIssues(scenes, getVidCombinedPrompt),
    ...findExactReferenceNameIssues(scenes, bible, getVidStartPrompt),
    ...findEmptyEstablishingRunIssues(scenes, bible, getVidStartPrompt),
  ]) {
    issues.push({
      sceneIndex: sIss.sceneIndex,
      beatIndex: sIss.beatIndex,
      code: sIss.code,
      message: sIss.message,
    });
  }

  // Deduplicate by scene+beat+code
  const seen = new Set<string>();
  return issues.filter((iss) => {
    const key = `${iss.sceneIndex}:${iss.beatIndex}:${iss.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function stampVideoIssues(scenes: Scene[], issues: VideoContinuityIssue[]): Scene[] {
  return scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const matched = issues
        .filter((i) => i.sceneIndex === sc.index && i.beatIndex === b.beatIndex)
        .map((i) => i.message);
      return matched.length > 0
        ? { ...b, flaggedIssue: matched.join('; ') }
        : { ...b, flaggedIssue: undefined };
    }),
  }));
}

export function buildVideoPolishPrompt(
  issues: VideoContinuityIssue[],
  scenes: Scene[],
  bible: StoryBible,
  styleProfile: StyleProfile,
  aspectFlag: string,
  clipSec: number,
  subtitleSpec?: SubtitleStyleSpec,
  shotPlanByKey?: Map<string, PlannedBeatShot>
): string {
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const castById = new Map(bible.cast.map((c) => [c.id, c]));
  const byBeat = new Map<string, { sceneIndex: number; beat: Beat; messages: string[]; codes: Set<VideoContinuityIssue['code']> }>();
  for (const iss of issues) {
    const sc = scenes.find((s) => s.index === iss.sceneIndex);
    const bt = sc?.beats?.find((b) => b.beatIndex === iss.beatIndex);
    if (!sc || !bt) continue;
    const key = `${sc.index}:${bt.beatIndex}`;
    const existing = byBeat.get(key);
    if (existing) {
      existing.messages.push(iss.message);
      existing.codes.add(iss.code);
    } else {
      byBeat.set(key, { sceneIndex: sc.index, beat: bt, messages: [iss.message], codes: new Set([iss.code]) });
    }
  }

  const flaggedBlocks = Array.from(byBeat.values())
    .map(({ sceneIndex, beat, messages, codes }) => {
      const repairTargets: string[] = [];
      const plannedShot = shotPlanByKey?.get(`${sceneIndex}:${beat.beatIndex}`);
      const scenePlanEntry = (bible.scenePlan || []).find((sp) => sp.sceneIndex === sceneIndex);
      const targetLocId = plannedShot?.locationId || scenePlanEntry?.locationId || beat.locationId;
      const targetLoc = targetLocId ? locById.get(targetLocId) : undefined;
      if (
        (codes.has('scene_setting_mismatch') || codes.has('location_whiplash') || codes.has('missing_exact_reference_name')) &&
        targetLoc
      ) {
        repairTargets.push(`Target Location: "${targetLoc.name}" (id=${targetLoc.id})`);
      }
      if (codes.has('missing_exact_reference_name')) {
        const castIds =
          Array.isArray(beat.castIds) && beat.castIds.length > 0
            ? beat.castIds
            : plannedShot?.castIds || [];
        const exactCastNames = castIds
          .map((cid) => castById.get(cid)?.name)
          .filter((name): name is string => Boolean(name));
        if (exactCastNames.length > 0) {
          repairTargets.push(`Required Exact Cast Names: ${exactCastNames.map((n) => `"${n}"`).join(', ')}`);
        }
      }
      return (
        `Scene ${sceneIndex} Beat ${beat.beatIndex} (~${beat.estimatedSeconds || clipSec}s): "${beat.textSpan}"\n` +
        `  Issues: ${messages.join(' ')}\n` +
        (repairTargets.length > 0 ? `  Required Exact Continuity Sheet Targets: ${repairTargets.join(' | ')}\n` : '') +
        `  Current startFramePrompt: ${beat.startFramePrompt || ''}\n` +
        `  Current i2vMotionPrompt: ${beat.i2vMotionPrompt || ''}`
      );
    })
    .join('\n\n');

  const castLines = (bible.cast || [])
    .map((c) => `- ${c.id} (${c.name}, ${c.role}) [firstScene: ${c.firstSceneIndex || 1}]: ${c.visualLock || c.shortLock}`)
    .join('\n');

  const propLines = (bible.props || [])
    .map((p) => `- ${p.id} (${p.name}) [firstScene: ${p.firstSceneIndex || 1}]: ${p.shortLock}`)
    .join('\n');

  const locLines = bible.locations
    .map((l) => {
      const fixedNote =
        Array.isArray(l.fixedElements) && l.fixedElements.length > 0
          ? ` | Fixed landmarks: ${l.fixedElements.join('; ')}`
          : '';
      return `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}]: ${l.visualLock || l.exteriorLock || l.interiorLock}${fixedNote}`;
    })
    .join('\n');

  const cleanArtStyle = stripLightingFromArtStyle(styleProfile.artStyle) || styleProfile.artStyle;

  return [
    `Rewrite ONLY the flagged ${clipSec}s Google Flow video beats below to fix their issues. Return JSON matching { scenes: [{ sceneIndex, beats: [{ beatIndex, ... }] }] }.`,
    `Style (lighting-free): ${cleanArtStyle}. Palette: ${styleProfile.colorPalette}. Lighting: ${styleProfile.lighting}.`,
    'Rules:',
    `- startFramePrompt: Concise 100% frozen still opening frame (28-55 words), Subject-First with explicit shot framing & angle, exact Continuity Sheet names verbatim (no giant pasted cast/landmark paragraphs), optional brief 4-8 word cue when helpful, mid-action silhouette pose & anchored eye gaze, location lighting, lighting-free art style last (${cleanArtStyle}), ending with ${aspectFlag}.`,
    `- i2vMotionPrompt: Start with "(~${clipSec}s clip) ", strictly camera movement, subject action, pacing, and ambient sound (put foley in ambientSfx). ZERO --ar flags, ZERO re-described static outfits or rooms.`,
    '- Keep ambientSfx concrete foley/room tone only (no spoken words, no square brackets).',
    '- Vary shotType, cameraAngle, or cameraMovement if repeated_framing is flagged.',
    '- Fix conflicting_camera_moves by removing stacked/competing camera axes and keeping ONE single dominant AI-safe camera movement (Slow Push-In, Lateral Parallax Truck, Subtle 30-Degree Arc, Handheld POV, Crane Boom Up, Macro Penetration Push-In, Whip Pan / Impact Micro-Shake, or Locked-Off Static for subtle micro-expressions).',
    '- Fix teleported_prop by removing the historical object from the modern analogy room (subway bench, library shelf, bag) and either staying on the modern person reacting OR cutting cleanly back to the prop inside its established historical hiding place or museum.',
    '- Fix unfilmable_abstraction by replacing abstract/meta phrases ("memory of", "to signify", "highlighting the", "capturing a moment of", "conveying nervous confusion", "legacy together") with concrete visible motion or prop details.',
    '- Fix lighting_contradiction by keeping ceiling fluorescent tubes unlit/dead and omitting warm/golden sunlight during ongoing power outages and blackouts, using phone/candle/flashlight/emergency glow instead.',
    '- Fix missing_character_appearance by weaving the character\'s locked hair/face and exact garment specifics from Cast below into startFramePrompt.',
    '- Fix prop_color_drift by restoring the prop\'s exact locked color and material from Props below.',
    '- Fix location_whiplash by replacing unregistered jumps or breaking rapid A -> B -> A -> B ping-pong so the clip stays grounded in the scene\'s primary location or a clean 1-2 beat cutaway to an established Story Bible location.',
    '- Fix omitted_state_lock by visibly layering the required active character state onto their base appearance inside startFramePrompt.',
    '- Fix age_state_contradiction by removing mismatched adult or child traits from infant/newborn clips.',
    '- Fix unnamed_aged_character by keeping the character\'s real first name alongside their aged appearance.',
    '- Fix stray_year_stamp by removing hallucinated year/date/cardboard/letterpress text on non-year beats.',
    '- Fix repeated_angle_run by changing BOTH cameraAngle and startFramePrompt opening framing away from Eye-Level.',
    '- Fix zone_conflict by removing indoor-only furniture from exterior locations or exterior street framing from interior locations.',
    '- Fix camera_contradiction by picking ONE consistent camera angle (never mix Low-Angle with Overhead in the same clip).',
    '- Fix wardrobe_drift by restoring the character\'s locked garment color from Cast across consecutive clips.',
    '- Fix missing_beat_action by staging a clear PG-13 camera-visible physical action, gesture, or biological state directly depicting the beat narration.',
    '- Fix withheld_spoiler by removing any visual hint or object that reveals the withheld secret before its reveal scene.',
    '- Fix missing_named_entity by clearly depicting the named character or prop explicitly mentioned in the beat narration inside startFramePrompt.',
    '- Fix prop_state_contradiction by keeping the prop in its current irreversible physical state (broken, opened, burned, drained, unsealed).',
    '- Fix location_state_contradiction by keeping the location in its current lasting physical state (flooded, charred, wrecked, blackout).',
    '- Fix missing_location_anchor by weaving at least 2 fixed spatial landmarks from the active location\'s Fixed landmarks into startFramePrompt on Wide/Medium clips.',
    '- Fix scene_setting_mismatch by assigning the valid Story Bible locationId matching the scene narration and Planned Setting, and matching startFramePrompt to that location.',
    '- Fix flat_emotion_label by replacing generic emotion labels ("looks scared", "sad expression", "angry face", "worried look") with observable facial-muscle cues (brows, eyelids, jaw, lips, gaze target) and grounded physical motion.',
    '- Fix missing_exact_reference_name by writing the exact Continuity Sheet name verbatim for the active Cast member(s), Location (on Wide/Medium clips), or recurring Prop inside startFramePrompt instead of shortened aliases or generic synonyms.',
    '- Fix empty_establishing_run by introducing visible subjects, active military/wildlife/conflict cues, or a tighter focal detail matching the narration inside startFramePrompt instead of another empty landscape.',
    ...(subtitleSpec
      ? [
          '- Do NOT write any "Text overlay:", "Subtitle:", or embedded subtitle sentence inside startFramePrompt or i2vMotionPrompt; the pipeline appends the locked subtitle directive automatically.',
        ]
      : []),
    '',
    ...(castLines ? ['Cast:', castLines, ''] : []),
    ...(propLines ? ['Props:', propLines, ''] : []),
    'Locations:',
    locLines,
    '',
    'Flagged Beats:',
    flaggedBlocks,
  ].join('\n');
}

function buildVideoResult(params: {
  req: GenerateStoryRequest;
  title: string;
  bible: StoryBible;
  styleProfile: StyleProfile;
  archetype: StoryArchetype;
  scenes: Scene[];
  clipSec: number;
  includeVoiceover: boolean;
  timingSource: 'actual' | 'estimated';
  totalPlannedScenes: number;
  isPartial: boolean;
  stageLabel?: string;
}): StoryGenerationResult {
  const {
    req,
    title,
    bible,
    styleProfile,
    archetype,
    scenes,
    clipSec,
    includeVoiceover,
    timingSource,
    totalPlannedScenes,
    isPartial,
    stageLabel,
  } = params;
  const totalDurationSeconds =
    Math.round(scenes.reduce((sum, sc) => sum + (sc.estimatedSeconds || clipSec), 0) * 10) / 10;

  const characterSheet: Record<string, string> = {};
  for (const c of bible.cast) characterSheet[c.name] = `${c.role}: ${c.visualLock}`;

  const locationSheet: Record<string, string> = {};
  for (const l of bible.locations) {
    locationSheet[l.name] = `[${l.locationType === 'interior' ? 'Interior' : 'Exterior'}] ${l.visualLock}`;
  }

  return {
    title: sanitizeStoryTitle(title, bible.storyGist),
    totalDurationSeconds,
    styleProfile,
    characterSheet,
    locationSheet,
    scenes,
    generationMode: 'video',
    videoWorkflow: 'i2v',
    videoVoiceoverAudio: includeVoiceover,
    targetVideoDuration: clipSec,
    yearStamp: req.yearStamp ?? true,
    storyMode: req.storyMode || 'auto',
    resolvedArchetype: archetype,
    loopEndingToHook: req.loopEndingToHook || undefined,
    autoSubtitles: req.autoSubtitles || undefined,
    storyBible: bible,
    timingSource,
    ...(isPartial
      ? {
          progress: {
            completedScenes: scenes.length,
            totalPlannedScenes,
            isPartial: true,
            stageLabel,
          },
        }
      : {}),
  };
}

export function clampVideoBibleFirstScenes(
  bible: StoryBible,
  plannedScenes: PlannedClipScene[]
): StoryBible {
  if (plannedScenes.length === 0) return bible;
  const isMultiBeat = plannedScenes.some((sc) => (sc.beats?.length || 0) > 1);
  const sentenceStartByScene = new Map<number, number>();
  let currentSentenceStart = plannedScenes[0].index;
  for (let i = 0; i < plannedScenes.length; i++) {
    const sc = plannedScenes[i];
    if (isMultiBeat) {
      sentenceStartByScene.set(sc.index, sc.index);
      continue;
    }
    if (i > 0) {
      const prevLine = (plannedScenes[i - 1].narratorLine || '').trim();
      if (/[.!?]["'”’)\]]*$/.test(prevLine)) {
        currentSentenceStart = sc.index;
      }
    }
    sentenceStartByScene.set(sc.index, currentSentenceStart);
  }

  const maxIdx = plannedScenes[plannedScenes.length - 1].index;
  const scene1Text = (plannedScenes[0].narratorLine || '').toLowerCase();
  let locations = bible.locations.map((loc, idx) => {
    if (bible.locations.length === 1) {
      return { ...loc, firstSceneIndex: 1 };
    }
    if (!loc.firstSceneIndex || loc.firstSceneIndex <= 1) return loc;
    const clamped = Math.min(loc.firstSceneIndex, maxIdx);
    const snapped = sentenceStartByScene.get(clamped) ?? clamped;
    const finalIdx = idx === 0 && snapped === 1 ? 1 : snapped;
    return finalIdx !== loc.firstSceneIndex ? { ...loc, firstSceneIndex: finalIdx } : loc;
  });

  // Guarantee Scene 1 always has at least one allowed location (prevents false Scene 1 spoilers)
  if (locations.length > 0 && !locations.some((l) => !l.firstSceneIndex || l.firstSceneIndex <= 1)) {
    const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'over', 'near', 'outside', 'inside', 'main', 'front', 'back']);
    let bestIdx = 0;
    let bestScore = 0;
    locations.forEach((loc, idx) => {
      const nameLower = (loc.name || '').toLowerCase();
      let score = nameLower && scene1Text.includes(nameLower) ? 10 : 0;
      const keywords = nameLower
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !STOP.has(w));
      score += keywords.filter((kw) => scene1Text.includes(kw)).length;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    locations = locations.map((loc, idx) =>
      idx === bestIdx ? { ...loc, firstSceneIndex: 1 } : loc
    );
  }

  const cast = bible.cast.map((member) => {
    if (!member.firstSceneIndex || member.firstSceneIndex <= 1) return member;
    const clamped = Math.min(member.firstSceneIndex, maxIdx);
    const snapped = sentenceStartByScene.get(clamped) ?? clamped;
    return snapped !== member.firstSceneIndex ? { ...member, firstSceneIndex: snapped } : member;
  });

  return { ...bible, locations, cast };
}

function buildVideoShotPlanRegistry(bible: StoryBible): ShotPlanEntityRegistry {
  return {
    cast: (bible.cast || []).map((c) => ({
      id: c.id,
      name: c.name,
      cue: c.shortLock || c.role,
    })),
    locations: (bible.locations || []).map((l) => ({
      id: l.id,
      name: l.name,
      cue: l.locationType || l.moodTag,
    })),
    props: (bible.props || []).map((p) => ({
      id: p.id,
      name: p.name,
      cue: p.shortLock,
    })),
  };
}

function buildVideoShotPlanBeatInputs(
  plannedScenes: PlannedClipScene[],
  clipSec: number
): ShotPlanBeatInput[] {
  const inputs: ShotPlanBeatInput[] = [];
  let flatIdx = 1;
  for (const sc of plannedScenes) {
    for (const bt of sc.beats || []) {
      inputs.push({
        beatIndex: flatIdx++,
        sceneIndex: sc.index,
        beatInScene: bt.beatIndex,
        narrationSpan: bt.textSpan,
        durationSec: bt.estimatedSeconds || clipSec,
      });
    }
  }
  return inputs;
}

export async function executeVideoStoryboardPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  if (userSignal?.aborted) {
    throw new DOMException('Cancelled by user', 'AbortError');
  }

  const modelId = resolveGeminiModelId(req.modelQuality);
  const clipSec = resolveTargetVideoDuration(req) || 5;
  const includeVoiceover = Boolean(req.videoVoiceoverAudio);
  const aspectFlag: '--ar 9:16' | '--ar 16:9' = req.format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const subtitleSpec = req.autoSubtitles
    ? buildSubtitleStyleSpec(req.platform, aspectFlag)
    : undefined;

  onStatusMessage?.(`Splitting script into scenes & phrase-safe ${clipSec}s video beats...`);
  const plan = planNarrationClips({ ...req, generationMode: 'video', targetVideoDuration: clipSec });
  if (plan.totalWords === 0 || plan.plannedScenes.length === 0) {
    throw new Error('Story script cannot be empty.');
  }

  const checkpointKey = buildCheckpointKey(
    plan.cleanNarration,
    plan.authorNotes,
    req.format || 'short',
    'video',
    req.modelQuality || 'standard',
    req.characterStyle,
    clipSec,
    'i2v',
    includeVoiceover,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: req.yearStamp,
      storyMode: req.storyMode,
      loopEndingToHook: req.loopEndingToHook,
      platform: req.platform,
      durationMode: req.durationMode,
      durationSeconds: req.durationSeconds,
      quotaSaverMode: req.quotaSaverMode,
      autoSubtitles: req.autoSubtitles,
    }
  );

  await hydrateAllIndexedDbStorage();
  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  let bible: StoryBible;
  let styleProfile: StyleProfile;
  let title: string;
  let archetype: StoryArchetype;
  const completedScenes: Scene[] = [];

  const allowSolidBackdrop = userExplicitlyRequestsSolidBackdrop(req.characterStyle);
  const stripExteriorLocBackdrops = (b: StoryBible): StoryBible => {
    if (allowSolidBackdrop) return b;
    return {
      ...b,
      ...(b.styleTag ? { styleTag: stripSolidBackdropPhrases(b.styleTag, false) } : {}),
      ...(b.worldStyle ? { worldStyle: stripSolidBackdropPhrases(b.worldStyle, false) } : {}),
      locations: (b.locations || []).map((loc) => {
        if ((loc.locationType || 'exterior') !== 'exterior') return loc;
        return {
          ...loc,
          ...(loc.visualLock ? { visualLock: stripSolidBackdropPhrases(loc.visualLock, false) } : {}),
          ...(loc.exteriorLock ? { exteriorLock: stripSolidBackdropPhrases(loc.exteriorLock, false) } : {}),
          ...(Array.isArray(loc.fixedElements)
            ? {
                fixedElements: loc.fixedElements
                  .map((el) => stripSolidBackdropPhrases(el, false))
                  .filter(Boolean),
              }
            : {}),
        };
      }),
    };
  };

  if (existingCkpt?.bible && existingCkpt.totalWords === plan.totalWords) {
    bible = stripExteriorLocBackdrops(existingCkpt.bible);
    archetype = bible.archetype || 'character_narrative';
    title = sanitizeStoryTitle(bible.storyGist, plan.cleanNarration);
    const rawResumedStyle =
      cleanStyleDescription(req.characterStyle || '') ||
      cleanStyleDescription(bible.worldStyle || '') ||
      bible.worldStyle;
    const cleanedResumedArt = stripSolidBackdropPhrases(
      stripLightingFromArtStyle(rawResumedStyle) || rawResumedStyle,
      allowSolidBackdrop
    );
    styleProfile = {
      artStyle: cleanedResumedArt || stripLightingFromArtStyle(rawResumedStyle) || rawResumedStyle,
      styleTag: bible.styleTag ? stripSolidBackdropPhrases(bible.styleTag, allowSolidBackdrop) : bible.styleTag,
      colorPalette: bible.colorPalette,
      lighting: bible.lighting,
      era: bible.era,
      setting: bible.locations[0]?.name || 'Story setting',
      eraAndSetting: `${bible.era || 'Contemporary'} - ${bible.locations[0]?.name || 'Story setting'}`,
      styleFamily: bible.styleFamily,
    };
    if (Array.isArray(existingCkpt.completedScenes)) {
      completedScenes.push(...existingCkpt.completedScenes);
    }
    onStatusMessage?.(
      `Resuming from saved Story Bible (${completedScenes.length}/${plan.plannedScenes.length} scenes done)...`
    );
  } else {
    if (existingCkpt) clearGroundedCheckpoint(checkpointKey);
    onStatusMessage?.('Building Video Story Bible...');
    const biblePrompt = buildCompactBiblePrompt(req, plan.plannedScenes, plan.authorNotes);
    const isRecoverableOutputErr = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
    };
    let rawBible: RawBible;
    const bibleThinkingLevel = resolveThinkingLevelForStage(modelId, 'bible');
    try {
      rawBible = await executeGeminiSchemaCall<RawBible>({
        apiKey,
        prompt: biblePrompt,
        modelQuality: req.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        thinkingLevel: bibleThinkingLevel,
        maxTokens: 16384,
        maxStreamChars: 32000,
        errorContext: 'Building Video Story Bible',
        userSignal,
        onStatusMessage,
      });
    } catch (err) {
      if (!isRecoverableOutputErr(err) || userSignal?.aborted) throw err;
      onStatusMessage?.('Video Story Bible looped or hit output limit; retrying with tighter focus...');
      rawBible = await executeGeminiSchemaCall<RawBible>({
        apiKey,
        prompt: `${biblePrompt}\n\nANTI-REPETITION: Keep JSON concise and finish the object cleanly. Do NOT repeat phrases or entries.`,
        modelQuality: req.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        thinkingLevel: bibleThinkingLevel,
        maxTokens: 16384,
        maxStreamChars: 32000,
        errorContext: 'Building Video Story Bible',
        userSignal,
        onStatusMessage,
      });
    }
    const normalized = normalizeCompactBible(
      rawBible,
      req,
      plan.plannedScenes[0]?.narratorLine,
      plan.plannedScenes.map((s) => s.narratorLine)
    );
    bible = stripExteriorLocBackdrops(normalized.bible);
    const cleanedArt = stripSolidBackdropPhrases(
      stripLightingFromArtStyle(normalized.styleProfile.artStyle) || normalized.styleProfile.artStyle,
      allowSolidBackdrop
    );
    styleProfile = {
      ...normalized.styleProfile,
      artStyle: cleanedArt || stripLightingFromArtStyle(normalized.styleProfile.artStyle) || normalized.styleProfile.artStyle,
      styleTag: normalized.styleProfile.styleTag
        ? stripSolidBackdropPhrases(normalized.styleProfile.styleTag, allowSolidBackdrop)
        : normalized.styleProfile.styleTag,
    };
    title = sanitizeStoryTitle(normalized.title, req.story);
    archetype = normalized.archetype;

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      plannedScenes: plan.plannedScenes,
      completedScenes: [],
    });
  }

  bible = clampVideoBibleFirstScenes(bible, plan.plannedScenes);

  const completedIdxSet = new Set(completedScenes.map((s) => s.index));
  const remainingScenes = plan.plannedScenes.filter((s) => !completedIdxSet.has(s.index));

  // Call 2: Full-story Shot Plan (single call with checkpoint reuse & graceful fallback)
  let shotPlan: StoryShotPlan | undefined =
    existingCkpt?.shotPlan &&
    Array.isArray(existingCkpt.shotPlan.beats) &&
    existingCkpt.shotPlan.beats.length > 0
      ? existingCkpt.shotPlan
      : undefined;
  if (remainingScenes.length > 0) {
    if (shotPlan) {
      onStatusMessage?.('Resuming saved shot plan...');
    } else {
      const shotPlanRegistry = buildVideoShotPlanRegistry(bible);
      const shotPlanBeats = buildVideoShotPlanBeatInputs(plan.plannedScenes, clipSec);
      try {
        await paceGeminiStep({ apiKey, userSignal, onStatusMessage });
        onStatusMessage?.('Planning visual shots across storyboard...');
        const shotPlanPrompt = buildShotPlanPrompt({
          beats: shotPlanBeats,
          registry: shotPlanRegistry,
          mode: 'video',
          storyTitle: title,
        });
        const rawShotPlan = await executeGeminiSchemaCall<unknown>({
          apiKey,
          prompt: shotPlanPrompt,
          modelQuality: req.modelQuality,
          responseSchema: STORY_SHOT_PLAN_RESPONSE_SCHEMA,
          thinkingLevel: resolveThinkingLevelForStage(modelId, 'shotPlan'),
          maxTokens: 16384,
          maxStreamChars: Math.max(24000, shotPlanBeats.length * 1600),
          errorContext: 'Planning Video Shot Plan',
          userSignal,
          onStatusMessage,
        });
        shotPlan = enforceShotPlanDiversity(
          parseAndValidateShotPlan(rawShotPlan, shotPlanRegistry, 'video')
        );
      } catch (err) {
        if (userSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        console.warn('Video Shot Plan fell back to deterministic plan:', err);
        shotPlan = enforceShotPlanDiversity(
          buildFallbackShotPlan(shotPlanBeats, shotPlanRegistry, 'video')
        );
      }
      saveGroundedCheckpoint({
        key: checkpointKey,
        totalWords: plan.totalWords,
        updatedAt: Date.now(),
        bible,
        shotPlan,
        plannedScenes: plan.plannedScenes,
        completedScenes,
      });
    }
  }
  if (shotPlan) {
    const earliestPlanned = computeEarliestShotPlanScenes(shotPlan);
    for (const member of bible.cast) {
      const earliest = earliestPlanned.cast.get(member.id);
      if (earliest !== undefined && (!member.firstSceneIndex || earliest < member.firstSceneIndex)) {
        member.firstSceneIndex = earliest;
      }
    }
    for (const loc of bible.locations) {
      const earliest = earliestPlanned.locations.get(loc.id);
      if (earliest !== undefined && (!loc.firstSceneIndex || earliest < loc.firstSceneIndex)) {
        loc.firstSceneIndex = earliest;
      }
    }
    for (const prop of bible.props || []) {
      const earliest = earliestPlanned.props.get(prop.id);
      if (earliest !== undefined && (!prop.firstSceneIndex || earliest < prop.firstSceneIndex)) {
        prop.firstSceneIndex = earliest;
      }
    }
  }

  const batches = splitVideoScenesEvenly(remainingScenes, 12);

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    if (userSignal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
    const batch = batches[bIdx];
    const startNum = batch[0]?.index || 1;
    const endNum = batch[batch.length - 1]?.index || startNum;

    if (bIdx > 0 || existingCkpt?.bible || shotPlan) {
      await paceGeminiStep({ apiKey, userSignal, onStatusMessage });
    }

    const lastCompleted = completedScenes[completedScenes.length - 1];
    const recentCompletedBeats = completedScenes.flatMap((s) => s.beats || []).slice(-2);
    const lastBeat = recentCompletedBeats[recentCompletedBeats.length - 1];
    const recentAngles = recentCompletedBeats
      .map((bt) => bt.cameraAngle || 'Eye-Level')
      .join(' -> ');
    const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
    const activeStatesSummary = lastCompleted
      ? (bible.stateTimeline || [])
          .filter(
            (st) =>
              st.fromSceneIndex <= lastCompleted.index &&
              (!st.untilSceneIndex || lastCompleted.index <= st.untilSceneIndex)
          )
          .map((st) => `${castNameById.get(st.castId) || st.castId}: ${st.condition}`)
          .join('; ')
      : '';
    let darkActive = false;
    for (const cs of completedScenes) {
      const cn = cs.narratorLine || '';
      if (/\b(?:morning|dawn|sunrise|daybreak|next\s+day|noon|midday|years?\s+later|decades?\s+later|months?\s+later|weeks?\s+later|today|nowadays|lights?\s+(?:came|flickered)\s+back|power\s+returned)\b/i.test(cn)) {
        darkActive = false;
      }
      if (/\b(?:midnight|turned\s+off\s+the\s+streetlights?|pitch\s+dark|power\s+outage|blackout|blown\s+(?:street\s+)?fuse|went\s+dark|night\s+fell)\b/i.test(cn)) {
        darkActive = true;
      }
    }
    const priorNarration = lastCompleted?.narratorLine
      ? `Previous narration: "${lastCompleted.narratorLine}".`
      : '';
    const priorEndingSummary = lastBeat && lastCompleted
      ? [
          `Scene ${lastCompleted.index} Beat ${lastBeat.beatIndex} ended on ${lastBeat.shotType} (${lastBeat.cameraAngle})${lastBeat.cameraMovement ? ` [${lastBeat.cameraMovement}]` : ''} at ${lastBeat.locationId || 'setting'}.`,
          recentAngles ? `Recent Angles: ${recentAngles} (avoid 3+ Eye-Level in a row).` : '',
          activeStatesSummary ? `Active State Changes (layer onto locked outfit): ${activeStatesSummary}.` : '',
          darkActive ? 'Ongoing Night/Blackout State: keep lights dark/unlit (no sunlight or active overhead fluorescents).' : '',
          priorNarration,
        ]
          .filter(Boolean)
          .join(' ')
      : undefined;

    const isFinalBatch = bIdx === batches.length - 1;
    let loopOpeningHook: string | undefined;
    if (req.loopEndingToHook && isFinalBatch && plan.plannedScenes.length > 1) {
      const openingBeat = completedScenes[0]?.beats?.[0] || plan.plannedScenes[0]?.beats?.[0];
      if (openingBeat && 'startFramePrompt' in openingBeat && openingBeat.startFramePrompt) {
        const cleanedHook = openingBeat.startFramePrompt
          .replace(/\s*Embedded subtitle overlay reading\s+"[^"]*"[^.]*\.?/gi, '')
          .replace(
            /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:an?\s+)?(?:(?:crisp|clean|bold|minimal|small|subtle|black|white|dark|ivory|circular|flat)\s+)*(?:title[-\s]card(?:\s+overlay)?(?:\s+lettering)?|circle|badge|box|bar|banner|plate|band|rectangle|square)\s+(?:reads|reading|displays|displaying|with)\s+[^.!?]*?(?=,|\.|--ar|$)/gi,
            ''
          )
          .replace(/\s*--ar\s+\d+:\d+\s*$/i, '')
          .trim();
        let snippet = cleanedHook;
        if (snippet.length > 240) {
          const cut = snippet.slice(0, 240);
          const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(', '), cut.lastIndexOf(' '));
          snippet = (boundary > 100 ? cut.slice(0, boundary) : cut).replace(/[,;:\s]+$/, '');
        }
        loopOpeningHook = `${openingBeat.shotType || 'Opening shot'} - ${snippet}`;
      } else if (openingBeat) {
        loopOpeningHook = `"${openingBeat.textSpan}"`;
      } else {
        loopOpeningHook = `"${plan.plannedScenes[0]?.narratorLine}"`;
      }
    }

    const batchLabel = startNum === endNum ? `Scene ${startNum}` : `Scenes ${startNum}-${endNum}`;
    onStatusMessage?.(`Writing Google Flow video prompts (${batchLabel})...`);
    const isRecoverableBatchTruncation = (err: unknown): boolean => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
    };
    const promptWriteThinkingLevel = resolveThinkingLevelForStage(modelId, 'promptWrite');
    const runVideoBatchWithRetry = async (
      subBatch: PlannedClipScene[],
      subPriorSummary: string | undefined,
      subLoopHook: string | undefined,
      hasRetriedSingle: boolean,
      retryThinkingLevel: 'minimal' | 'low' | 'medium' | 'high' = promptWriteThinkingLevel,
      antiRepeatHint = false
    ): Promise<RawVideoBatch> => {
      const subStart = subBatch[0].index;
      const subEnd = subBatch[subBatch.length - 1].index;
      const subLabel = subStart === subEnd ? `Scene ${subStart}` : `Scenes ${subStart}-${subEnd}`;
      const subBeatCount = subBatch.reduce((sum, sc) => sum + sc.beats.length, 0);
      const maxStreamChars = Math.max(24000, subBeatCount * 4500);
      const basePrompt = buildVideoBatchPrompt({
        batchScenes: subBatch,
        allPlannedScenes: plan.plannedScenes,
        bible,
        styleProfile,
        aspectFlag,
        clipSec,
        includeVoiceover,
        priorEndingSummary: subPriorSummary,
        subtitleSpec,
        loopOpeningHook: subLoopHook,
        shotPlan,
      });
      const requestPrompt = antiRepeatHint
        ? `${basePrompt}\n\nANTI-REPETITION: Output concise valid JSON only. Do NOT repeat phrases, sentences, or clips. Finish the JSON object cleanly.`
        : basePrompt;
      const systemInstruction = buildVideoBatchSystemInstruction({
        styleProfile,
        aspectFlag,
        clipSec,
        includeVoiceover,
        bible,
        subtitleSpec,
      });
      try {
        return await executeGeminiSchemaCall<RawVideoBatch>({
          apiKey,
          prompt: requestPrompt,
          systemInstruction,
          modelQuality: req.modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          thinkingLevel: retryThinkingLevel,
          maxTokens: 16384,
          maxStreamChars,
          errorContext: `Writing Video ${subLabel}`,
          userSignal,
          onStatusMessage,
        });
      } catch (err) {
        if (!isRecoverableBatchTruncation(err) || userSignal?.aborted) {
          throw err;
        }
        if (subBatch.length > 1) {
          const mid = Math.ceil(subBatch.length / 2);
          const left = subBatch.slice(0, mid);
          const right = subBatch.slice(mid);
          onStatusMessage?.(
            `Batch ${subLabel} looped or hit output limit; splitting into smaller batches to recover...`
          );
          const leftRaw = await runVideoBatchWithRetry(
            left,
            subPriorSummary,
            undefined,
            false,
            'low',
            true
          );
          const leftLast = left[left.length - 1];
          const leftRawLastScene = Array.isArray(leftRaw?.scenes)
            ? leftRaw.scenes[leftRaw.scenes.length - 1]
            : undefined;
          const leftRawLastBeats = Array.isArray(leftRawLastScene?.beats)
            ? leftRawLastScene.beats
            : [];
          const leftLastBeat = leftRawLastBeats[leftRawLastBeats.length - 1];
          const leftLastAngles = leftRawLastBeats
            .slice(-2)
            .map((bt) => bt.cameraAngle || 'Eye-Level')
            .join(' -> ');
          const rightSummary = [
            `Scene ${leftLast.index} ended narration: "${leftLast.narratorLine}".`,
            leftLastBeat?.cameraMovement ? `Last Camera Move: ${leftLastBeat.cameraMovement}.` : '',
            leftLastAngles ? `Recent Angles: ${leftLastAngles} (vary away from 3+ Eye-Level).` : '',
            leftLastBeat?.locationId ? `Location: ${leftLastBeat.locationId}.` : '',
            'Maintain active character states and ongoing lighting continuity.',
          ]
            .filter(Boolean)
            .join(' ');
          const rightRaw = await runVideoBatchWithRetry(
            right,
            rightSummary,
            subLoopHook,
            false,
            'low',
            true
          );
          return {
            scenes: [
              ...(Array.isArray(leftRaw?.scenes) ? leftRaw.scenes : []),
              ...(Array.isArray(rightRaw?.scenes) ? rightRaw.scenes : []),
            ],
          };
        }
        if (!hasRetriedSingle) {
          onStatusMessage?.(
            `Scene ${subStart} looped or hit output limit; retrying with tighter focus...`
          );
          return runVideoBatchWithRetry(
            subBatch,
            subPriorSummary,
            subLoopHook,
            true,
            'low',
            true
          );
        }
        throw err;
      }
    };

    const rawBatch = await runVideoBatchWithRetry(
      batch,
      priorEndingSummary,
      loopOpeningHook,
      false
    );

    const shotPlanByKey = buildShotPlanLookup(shotPlan);
    const polishedBatch = validateAndPolishVideoScenes(
      Array.isArray(rawBatch?.scenes) ? rawBatch.scenes : [],
      batch,
      bible,
      styleProfile,
      aspectFlag,
      clipSec,
      includeVoiceover,
      subtitleSpec,
      shotPlanByKey
    );
    completedScenes.push(...polishedBatch);
    completedScenes.sort((a, b) => a.index - b.index);

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
      shotPlan,
      plannedScenes: plan.plannedScenes,
      completedScenes,
    });

    onPartialResult?.(
      buildVideoResult({
        req,
        title,
        bible,
        styleProfile,
        archetype,
        scenes: completedScenes,
        clipSec,
        includeVoiceover,
        timingSource: plan.timingSource,
        totalPlannedScenes: plan.plannedScenes.length,
        isPartial: completedScenes.length < plan.plannedScenes.length,
        stageLabel: `Wrote Scenes ${startNum}-${endNum}`,
      })
    );
  }

  // Offline continuity check + optional single targeted polish pass when Low-Call Mode is OFF
  let finalScenes = [...completedScenes].sort((a, b) => a.index - b.index);
  let detectedIssues = findVideoContinuityIssues(finalScenes, bible);
  const shotPlanByKey = buildShotPlanLookup(shotPlan);

  if (detectedIssues.length > 0 && !req.quotaSaverMode) {
    const polishRun = await polishFlaggedVideoScenes({
      scenes: finalScenes,
      plannedScenes: plan.plannedScenes,
      bible,
      styleProfile,
      aspectFlag,
      clipSec,
      includeVoiceover,
      subtitleSpec,
      shotPlanByKey,
      apiKey,
      modelQuality: req.modelQuality,
      initialIssues: detectedIssues,
      userSignal,
      onStatusMessage,
      throwOnAllChunksFailed: false,
      paceBeforeChunk: true,
    });
    finalScenes = polishRun.scenes;
  } else {
    finalScenes = stampVideoIssues(finalScenes, detectedIssues);
  }
  clearGroundedCheckpoint(checkpointKey);

  return buildVideoResult({
    req,
    title,
    bible,
    styleProfile,
    archetype,
    scenes: finalScenes,
    clipSec,
    includeVoiceover,
    timingSource: plan.timingSource,
    totalPlannedScenes: plan.plannedScenes.length,
    isPartial: false,
  });
}

export async function polishFlaggedVideoScenes(params: {
  scenes: Scene[];
  plannedScenes: PlannedClipScene[];
  bible: StoryBible;
  styleProfile: StyleProfile;
  aspectFlag: '--ar 9:16' | '--ar 16:9';
  clipSec: number;
  includeVoiceover: boolean;
  subtitleSpec?: SubtitleStyleSpec;
  shotPlanByKey?: Map<string, PlannedBeatShot>;
  apiKey: string;
  modelQuality?: GenerateStoryRequest['modelQuality'];
  initialIssues?: VideoContinuityIssue[];
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
  throwOnAllChunksFailed?: boolean;
  paceBeforeChunk?: boolean;
  executeCall?: (opts: {
    apiKey: string;
    prompt: string;
    systemInstruction?: string;
    modelQuality?: GenerateStoryRequest['modelQuality'];
    responseSchema: Record<string, unknown>;
    temperature?: number;
    thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
    maxTokens: number;
    maxStreamChars: number;
    errorContext: string;
    userSignal?: AbortSignal;
    onStatusMessage?: (msg: string) => void;
  }) => Promise<RawVideoBatch>;
}): Promise<{
  scenes: Scene[];
  beforeBeatCount: number;
  afterBeatCount: number;
  remainingIssuesCount: number;
}> {
  const {
    scenes,
    plannedScenes,
    bible,
    styleProfile,
    aspectFlag,
    clipSec,
    includeVoiceover,
    subtitleSpec,
    shotPlanByKey,
    apiKey,
    modelQuality,
    userSignal,
    onStatusMessage,
    throwOnAllChunksFailed = true,
    paceBeforeChunk = false,
    executeCall = executeGeminiSchemaCall,
  } = params;

  const detectedIssues = params.initialIssues ?? findVideoContinuityIssues(scenes, bible);
  const beforeBeatCount = new Set(detectedIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
  if (detectedIssues.length === 0) {
    return {
      scenes: stampVideoIssues(scenes, []),
      beforeBeatCount: 0,
      afterBeatCount: 0,
      remainingIssuesCount: 0,
    };
  }

  let finalScenes = scenes;
  const issuesByBeat = new Map<string, VideoContinuityIssue[]>();
  for (const iss of detectedIssues) {
    const key = `${iss.sceneIndex}:${iss.beatIndex}`;
    const list = issuesByBeat.get(key);
    if (list) list.push(iss);
    else issuesByBeat.set(key, [iss]);
  }
  const beatKeys = Array.from(issuesByBeat.keys());
  const POLISH_CHUNK_SIZE = 12;
  const chunks: VideoContinuityIssue[][] = [];
  for (let i = 0; i < beatKeys.length; i += POLISH_CHUNK_SIZE) {
    const chunkIssues: VideoContinuityIssue[] = [];
    for (const k of beatKeys.slice(i, i + POLISH_CHUNK_SIZE)) {
      chunkIssues.push(...(issuesByBeat.get(k) || []));
    }
    if (chunkIssues.length > 0) chunks.push(chunkIssues);
  }

  const isRecoverablePolishErr = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /truncated at the output token limit|runaway repetition loop|exceeded \d+ characters/i.test(msg);
  };

  let succeededChunks = 0;
  let lastError: unknown = null;
  const judgeThinkingLevel = resolveThinkingLevelForStage(resolveGeminiModelId(modelQuality), 'judge');

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    if (userSignal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
    const chunkIssues = chunks[cIdx];
    const chunkBeatCount = new Set(chunkIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
    const chunkMaxStreamChars = Math.max(24000, chunkBeatCount * 4500);
    const chunkLabel =
      chunks.length > 1
        ? `Polishing ${chunkBeatCount} flagged video beat(s) (${cIdx + 1}/${chunks.length})...`
        : `Polishing ${chunkBeatCount} flagged video beat(s)...`;
    try {
      if (paceBeforeChunk) {
        await paceGeminiStep({ apiKey, userSignal, onStatusMessage });
      }
      onStatusMessage?.(chunkLabel);
      const polishPrompt = buildVideoPolishPrompt(
        chunkIssues,
        finalScenes,
        bible,
        styleProfile,
        aspectFlag,
        clipSec,
        subtitleSpec,
        shotPlanByKey
      );
      const polishSystemInstruction = buildVideoBatchSystemInstruction({
        styleProfile,
        aspectFlag,
        clipSec,
        includeVoiceover,
        bible,
        subtitleSpec,
      });
      let rawPolish: RawVideoBatch;
      try {
        rawPolish = await executeCall({
          apiKey,
          prompt: polishPrompt,
          systemInstruction: polishSystemInstruction,
          modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          thinkingLevel: judgeThinkingLevel,
          maxTokens: 16384,
          maxStreamChars: chunkMaxStreamChars,
          errorContext: 'Polishing Flagged Video Beats',
          userSignal,
          onStatusMessage,
        });
      } catch (innerErr) {
        if (!isRecoverablePolishErr(innerErr) || userSignal?.aborted) throw innerErr;
        onStatusMessage?.(`Polish chunk ${cIdx + 1}/${chunks.length} looped or hit output limit; retrying tightly...`);
        rawPolish = await executeCall({
          apiKey,
          prompt: polishPrompt,
          systemInstruction: polishSystemInstruction,
          modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          thinkingLevel: judgeThinkingLevel,
          maxTokens: 16384,
          maxStreamChars: chunkMaxStreamChars,
          errorContext: 'Polishing Flagged Video Beats',
          userSignal,
          onStatusMessage,
        });
      }

      const polishItems = Array.isArray(rawPolish?.scenes) ? rawPolish.scenes : [];
      if (polishItems.length > 0) {
        const flaggedBeatKeys = new Set(chunkIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`));
        const polishSceneIdxSet = new Set(polishItems.map((p) => p.sceneIndex).filter(Boolean));
        const plannedToPolish = plannedScenes.filter((s) => polishSceneIdxSet.has(s.index));
        const repolished = validateAndPolishVideoScenes(
          polishItems,
          plannedToPolish,
          bible,
          styleProfile,
          aspectFlag,
          clipSec,
          includeVoiceover,
          subtitleSpec,
          shotPlanByKey
        );
        const rawPolishBeatKeys = new Set<string>();
        for (const pScene of polishItems) {
          for (const pBeat of pScene.beats || []) {
            if (pScene.sceneIndex && pBeat.beatIndex) {
              const key = `${pScene.sceneIndex}:${pBeat.beatIndex}`;
              if (flaggedBeatKeys.has(key)) rawPolishBeatKeys.add(key);
            }
          }
        }
        const repolishedByScene = new Map(repolished.map((s) => [s.index, s]));
        finalScenes = finalScenes.map((existingScene) => {
          const repScene = repolishedByScene.get(existingScene.index);
          if (!repScene) return existingScene;
          const mergedBeats = existingScene.beats.map((existingBeat) => {
            const key = `${existingScene.index}:${existingBeat.beatIndex}`;
            if (!rawPolishBeatKeys.has(key)) return existingBeat;
            const replacement = repScene.beats.find((rb) => rb.beatIndex === existingBeat.beatIndex);
            return replacement || existingBeat;
          });
          return {
            ...existingScene,
            beats: mergedBeats,
          };
        });
      }
      succeededChunks++;
    } catch (err) {
      if (userSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      lastError = err;
      console.warn(`Video polish chunk ${cIdx + 1}/${chunks.length} skipped after error:`, err);
    }
  }

  if (succeededChunks === 0 && lastError && throwOnAllChunksFailed) {
    throw lastError;
  }

  const remainingIssues = findVideoContinuityIssues(finalScenes, bible);
  finalScenes = stampVideoIssues(finalScenes, remainingIssues);
  const afterBeatCount = new Set(remainingIssues.map((iss) => `${iss.sceneIndex}:${iss.beatIndex}`)).size;
  return {
    scenes: finalScenes,
    beforeBeatCount,
    afterBeatCount,
    remainingIssuesCount: remainingIssues.length,
  };
}

export async function polishFlaggedVideoStoryboard(params: {
  result: StoryGenerationResult;
  format: 'short' | 'long';
  platform: string;
  apiKey: string;
  modelQuality?: GenerateStoryRequest['modelQuality'];
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}): Promise<{
  scenes: Scene[];
  beforeBeatCount: number;
  afterBeatCount: number;
  remainingIssuesCount: number;
}> {
  const { result, format, platform, apiKey, modelQuality, userSignal, onStatusMessage } = params;
  if (!result.storyBible) {
    throw new Error('This storyboard does not include a Story Bible to check against.');
  }
  const aspectFlag: '--ar 9:16' | '--ar 16:9' = format === 'long' ? '--ar 16:9' : '--ar 9:16';
  const clipSec = result.targetVideoDuration || 5;
  const includeVoiceover = Boolean(result.videoVoiceoverAudio);
  const subtitleSpec = result.autoSubtitles ? buildSubtitleStyleSpec(platform, aspectFlag) : undefined;
  const plannedScenes: PlannedClipScene[] = (result.scenes || []).map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine,
    estimatedSeconds: sc.estimatedSeconds,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan,
      estimatedSeconds: b.estimatedSeconds,
    })),
  }));

  return polishFlaggedVideoScenes({
    scenes: result.scenes,
    plannedScenes,
    bible: result.storyBible,
    styleProfile: result.styleProfile,
    aspectFlag,
    clipSec,
    includeVoiceover,
    subtitleSpec,
    apiKey,
    modelQuality,
    userSignal,
    onStatusMessage,
    throwOnAllChunksFailed: true,
    paceBeforeChunk: false,
  });
}
