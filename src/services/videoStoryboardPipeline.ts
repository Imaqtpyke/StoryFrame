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
import { executeGeminiSchemaCall, paceGeminiStep } from './geminiApi';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  getGroundedCheckpoint,
  PlannedClipScene,
  saveGroundedCheckpoint,
} from './groundedCheckpoint';
import {
  buildCompactBiblePrompt,
  buildStyleNativeSurfaceGuidance,
  buildSubtitleStyleSpec,
  cleanStyleDescription,
  cleanText,
  COMPACT_BIBLE_SCHEMA,
  deduplicateSentences,
  extractExplicitYearStamp,
  findMissingCharacterAppearanceMessages,
  findPropColorDriftMessages,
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
  stripModelSubtitleDuplicates,
  stripPhotorealContamination,
  stripPromptBuzzwords,
  stripPromptMetaLeaksAndIds,
  SubtitleStyleSpec,
} from './imageStoryboardPipeline';
import { escapeRegExp, planNarrationClips, resolveTargetVideoDuration } from './pipeline/lockSanitizers';
import { sanitizeMotionForStillFrame } from './textSanitizers';

const VIDEO_BATCH_SCHEMA: Record<string, unknown> = {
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
                shotType: { type: 'STRING' },
                cameraAngle: { type: 'STRING' },
                cameraMovement: { type: 'STRING' },
                locationId: { type: 'STRING' },
                castIds: { type: 'ARRAY', items: { type: 'STRING' } },
                yearStamp: { type: 'STRING' },
                visualJob: { type: 'STRING' },
                startFramePrompt: { type: 'STRING' },
                i2vMotionPrompt: { type: 'STRING' },
                ambientSfx: { type: 'STRING' },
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
    | 'prop_color_drift';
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
}): string {
  const {
    batchScenes,
    bible,
    styleProfile,
    aspectFlag,
    clipSec,
    includeVoiceover,
    priorEndingSummary,
    subtitleSpec,
    loopOpeningHook,
  } = params;

  const castLines =
    bible.cast.length > 0
      ? bible.cast
          .map((c) => {
            const fullLock = c.visualLock || c.shortLock;
            const briefLock = c.shortLock && c.shortLock !== fullLock ? ` (short lock: ${c.shortLock})` : '';
            return `- ${c.id} (${c.name}, ${c.role}) [firstScene: ${c.firstSceneIndex || 1}]: ${fullLock}${briefLock}`;
          })
          .join('\n')
      : '- (none)';

  const locLines = bible.locations
    .map(
      (l) =>
        `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}] [firstScene: ${l.firstSceneIndex || 1}]: ${l.visualLock || l.exteriorLock || l.interiorLock}`
    )
    .join('\n');

  const propLines =
    (bible.props || []).length > 0
      ? (bible.props || [])
          .map((p) => `- ${p.id} (${p.name}) [firstScene: ${p.firstSceneIndex || 1}]: ${p.shortLock}`)
          .join('\n')
      : '';

  const stateLines = (bible.stateTimeline || [])
    .map(
      (s) =>
        `- ${s.castId} from Scene ${s.fromSceneIndex}${s.untilSceneIndex ? ` through Scene ${s.untilSceneIndex}` : ' onward'}: ${s.condition}`
    )
    .join('\n');

  const typoText = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif title-card lettering';

  const castNameById = new Map(bible.cast.map((c) => [c.id, c.name]));
  const sceneLines = batchScenes
    .map((sc) => {
      const totalSec = sc.estimatedSeconds || (sc.beats.length || 1) * clipSec;
      const activeForScene = (bible.stateTimeline || []).filter(
        (st) => sc.index >= st.fromSceneIndex && (!st.untilSceneIndex || sc.index <= st.untilSceneIndex)
      );
      const stateTag = activeForScene.length
        ? ` [Active states: ${activeForScene
            .map((st) => `${castNameById.get(st.castId) || st.castId}: ${st.condition}`)
            .join('; ')}]`
        : '';
      const header = `Scene ${sc.index}${stateTag} (~${totalSec}s total, ${sc.beats.length} beat${sc.beats.length === 1 ? '' : 's'}): "${sc.narratorLine}"`;
      const beatLines = sc.beats.map((bt, bIdx) => {
        const line = `  Beat ${bt.beatIndex} (~${bt.estimatedSeconds || clipSec}s clip): "${bt.textSpan}"`;
        const nextBeat = sc.beats[bIdx + 1];
        if (nextBeat) {
          return `${line}\n    (Read-only next beat in Scene ${sc.index} - use ONLY to avoid inventing wrong props, do NOT depict its future action early: "${nextBeat.textSpan}")`;
        }
        return line;
      });
      return [header, ...beatLines].join('\n');
    })
    .join('\n');

  return [
    `Write paired Google Flow Image-to-Video prompts for every Beat inside every Scene below (each Beat is one ${clipSec}-second video clip). Return JSON matching { scenes: [{ sceneIndex, beats: [{ beatIndex, ... }] }] }.`,
    `Locked Art Style: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Global Lighting: ${styleProfile.lighting}.`,
    ...(subtitleSpec
      ? [
          `SUBTITLE SAFE ZONE: Embedded subtitles will be placed automatically along the lower safe zone (${subtitleSpec.styleLine}). Keep key visual action and subjects framed comfortably above the bottom subtitle area, and do NOT write your own subtitle text inside startFramePrompt or i2vMotionPrompt (the pipeline appends the exact locked subtitle directive).`,
        ]
      : []),
    '',
    'CAST (never show before firstScene):',
    castLines,
    '',
    'LOCATIONS (respect interior/exterior, keep wall/floor/furniture anchors locked per room, and never invent outdoor daylight inside an interior):',
    locLines,
    ...(propLines
      ? [
          '',
          'PROPS (lock exact color, material, and hardware across every beat; never flip a brown diary to black or a black piano to brown wood):',
          propLines,
        ]
      : []),
    ...(stateLines
      ? [
          '',
          'ACTIVE STATE CHANGES (layer onto base outfit; NEVER carry a defeated/injured/previous-era state past a time jump like "Nine years later" or "After World War II" unless that clip explicitly restates it):',
          stateLines,
        ]
      : []),
    ...(priorEndingSummary ? ['', `PREVIOUS SCENE HANDOFF: ${priorEndingSummary}`] : []),
    '',
    'CRITICAL RULES:',
    `1. startFramePrompt (100% FROZEN STILL OPENING KEYFRAME, 50-75 words, consistent across all clips): Open Subject-First with Shot Framing + Camera Angle + Subject caught mid-action in a clear, mobile-readable silhouette pose with an explicit eye-gaze anchor (e.g. "Wide eye-level shot of...", "Macro close-up, high-angle shot of...", "Medium low-angle shot of..." - never repeat "Wide Shot, High-Angle shot of"). On EVERY Wide, Medium, and Medium Close-Up beat naming a cast member, restate their locked hair/face AND exact garment specifics from CAST (never write a bare character name alone, and never swap a locked white hospital shirt into a hospital gown), weave 2+ fixed wall, floor, or furniture details from the active location in LOCATIONS (never let hospital walls bleed into a home study or rotate stools/chairs/tables), and keep every recurring prop's exact locked color and material from PROPS. Add natural foreground depth/parallax framing when fitting (doorway edge, drifting dust motes, smoke wisps, foliage, silhouettes), then Setting & Lighting (let explicit narration time-of-day or lighting cues like noon, sunset, overcast sky, bright afternoon sun, turned-off streetlights, or candles OVERRIDE the location's baseline light), and place the exact style name ONCE at the very end (${styleProfile.artStyle}), followed by ${aspectFlag}. Match surface materials to ${styleProfile.artStyle} (${buildStyleNativeSurfaceGuidance(styleProfile.artStyle, styleProfile.styleFamily)}). Never echo the style's color/lighting phrases mid-sentence before repeating it, never write "locked art style", and never substitute a different style phrase (like "hyper-realistic photography"). Zero motion words (never "swirling actively", "expression shifting from", or "dragging aggressively across"), zero optical background or foreground blur on retro low-poly 3D, zero camera movement verbs, zero audio cues, zero meta labels like "Details:" or "Palette:".${bible.archetype === 'science_anatomy_explainer' ? ' SCIENCE/ANATOMY CUTAWAY RULE: Whenever narration describes an internal organ, pathogen, virus, or biological/mechanical process (such as a virus destroying the hippocampus), stage a clear 3D anatomical cross-section or macro cutaway rendered in the locked art style paired with "Macro Penetration Push-In" instead of a generic CRT monitor or plastic table model.' : ''}`,
    `2. i2vMotionPrompt (ACTION-FIRST CONTINUOUS ${clipSec}s MOTION, 30-45 words, consistent across all clips): Always start with "(~${clipSec}s clip) " and focus purely on what MOVES next — do NOT waste words re-describing static outfits, wall textures, or base room layouts already locked in startFramePrompt. Stage clear physical cause-and-effect motion evolving directly from the exact prop and character in startFramePrompt, keep the frame alive with restrained micro-life and foreground parallax motion (steady breath, fabric shift, pulsing glow, tiny floating cells, dust motes, smoke, sparks, rain, or shadows crossing the lens — NEVER write "remains static" or "remains perfectly still" for the main subject, anatomical model, or prop), favor broad silhouette-clear gestures and single clean hand-object contacts (avoid intricate multi-finger choreography), and pair with ONE single dominant AI-safe camera move written inside a full natural sentence paced for ${clipSec} seconds (never a bare fragment like "Static." or "Slow Push-In."). Use high-speed/slow-motion physics wording on split-second impacts, strikes, or shatters. Keep lighting consistent. Do NOT write "Audio:" or "Ambient:" inside i2vMotionPrompt (put foley strictly in the ambientSfx JSON field; the pipeline appends Audio and ${aspectFlag} automatically). Always use real character names (never turn cast IDs like nora_young into fake surnames like "Nora Young").`,
    '3. SINGLE DOMINANT AI-SAFE CAMERA MOVE (NEVER STACK OR CONTRADICT): Choose ONE primary camera move matched to the beat\'s emotional role and NEVER combine competing camera axes OR opposite directions on the same axis (never "pulls back in a slow push-in", never "tracks laterally mimicking handheld POV", never "pan left while zooming in and orbiting"). NEVER repeat the same cameraMovement label on two consecutive clips. Options: Slow Push-In / Dolly-In (tension, dread, psychological focus, reveal); Lateral Parallax Truck (streets, crowds, interiors with foreground/background depth); Subtle 30-Degree Arc (hero subject or key prop isolation); Handheld POV with subtle breathing sway (first-person dread, historical immersion, dark-rule tension - spell "POV", never "PPV"); Crane Boom Up or Pedestal Down (scale reveal, dramatic shift); Macro Penetration Push-In (anatomy, physics, mechanism cutaways); Whip Pan or brief Impact Micro-Shake (physical hits, shock reveals, sudden turns); or Locked-Off Static strictly for tight facial/object Close-Ups (never Wide shots of sweeping action).',
    `4. ambientSfx: 4-10 concrete words describing realistic foley/room tone ONLY (no spoken words, no square brackets). ${includeVoiceover ? 'The pipeline automatically appends the exact spoken Voiceover line.' : 'No spoken dialogue.'}`,
    '5. EXACT VISUAL MATCH: Every visual detail MUST fit the shot size (do NOT claim microscopic hooks are visible in a wide shot across a room). Never show future inventions or unintroduced characters before their firstScene. Always match the exact prop in the beat line (and read-only next beat context when provided).',
    '6. HEADER SYNC: shotType and cameraAngle MUST match the opening framing words of startFramePrompt exactly. Always use valid cameraAngle labels (Eye-Level, Low-Angle, High-Angle, Overhead, Over-the-Shoulder) - never put "macro" or "tracking" in cameraAngle, and never duplicate Over-the-Shoulder in both shotType and cameraAngle (use Eye-Level when no tilt is stated). Keep background walls and palette consistent across batches unless the location changes. Vary shotType and cameraAngle across consecutive beats (within and across scenes) so no 3 clips in a row repeat the same static framing.',
    `7. YEAR STAMP: ONLY when a beat's own textSpan explicitly contains a 4-digit year (e.g. 1941, 1968), set yearStamp and include crisp foreground graphic title-card overlay lettering placed flat in the upper frame (never carved or displayed on radios, monitors, screens, dials, stone, walls, or props "at bottom") reading that exact year in ${typoText} inside startFramePrompt. NEVER add year bars, black rectangular plates, monospace pixel dates, or title cards on beats without an explicit 4-digit year in their own line (even after phrases like "Nine years later").`,
    '8. Keep brand/alphanumeric names intact (e.g. "3M", never "3 M"). Never use photoreal lens/skin terms (85mm, bokeh, DSLR, film grain, skin pores) on stylized art modes. Format the cameraMovement JSON field in Title Case with ONE primary move (e.g. "Slow Push-In", "Lateral Parallax Truck", "Subtle 30-Degree Arc", "Handheld POV", "Crane Boom Up", "Locked-Off Static"), while keeping camera wording natural lowercase inside i2vMotionPrompt prose.',
    '9. SPEAKER & EMOTION TRACKING: Keep short follow-up dialogue quotes (like "Why?" or a sharp reply) on the actual speaker implied by the previous scene and narration; do NOT switch speakers arbitrarily. Match facial expressions and body reactions strictly to who actually won, lost, or reacted in the story. Keep iconic character anatomy and gear accurate (e.g. no chest optic iris on a character whose glowing eye sits on their face; no invented capes on capeless speedsters). EXPRESSION TRANSITIONS & ANCHORED EYE GAZE: Instead of static emotion adjectives ("looks scared"), describe a restrained physical expression transition over the clip (e.g. neutral gaze shifting to widening eyes, parting lips, tightening jaw, or slight eyebrow raise) plus an explicit gaze anchor (locked into lens, tracking off-frame left/right, or cast downward then lifting chin). ZERO audio leaks or meta-commentary words in visual/motion prose (never write "shutter sound", "thunder vibration", "hums with", "as he realizes", "in realization", "signifying", "to emphasize the", "emphasizing the", or "nature of the").',
    '10. IDIOMATIC ACTIONS & PROP STATES: Interpret idiomatic phrases by their real meaning (for example, "pays for 12 eggs" means paying coins or money for eggs, NOT handing back 12 physical eggs). Preserve explicitly stated prop states across subsequent scenes (for example, "boiled beans" stay boiled or steaming, never "dried beans"). When a lock is picked open or unshackled, show it springing OPEN or falling loose (NEVER "clicking into place"). NEVER write unfilmable abstractions in startFramePrompt or i2vMotionPrompt (no "contrasted with the memory of", "to signify a hidden strength", "holding the legacy together").',
    '11. LOCATION CONTINUITY: Keep consecutive resolution or dialogue beats inside the same active location unless the narration explicitly moves somewhere else. TIME-OF-DAY LIGHTING OVERRIDE: whenever a beat names a specific time of day or lighting shift ("At noon", "By sunset", "clouds stay thick", "bright afternoon sun", "turned off the streetlights", "candles"), let THAT narration cue override the location baseline lighting (never paint a sunset or streetlight-shutoff scene with "harsh artificial overhead lighting"). Once a room or street goes dark during a night blackout, streetlight shutoff, air-raid, or storm, keep it DARK in subsequent scenes of that same night (candlelight, emergency glow, dead/unlit lamps or fluorescent tubes): NEVER revert to earlier daytime "warm sunlight" until dawn or a new era. Use dedicated vignette locations for modern moral analogies ("Today, whenever a...") instead of forcing modern passengers/students into historical rooms; NEVER teleport a historical hidden object (such as a brass token, amber bottle, or tape reel) onto a modern subway bench, library shelf, or bag: keep the frame on the modern person reacting OR cut cleanly back to the prop inside its actual historical hiding place or museum.',
    ...(loopOpeningHook
      ? [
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
  subtitleSpec?: SubtitleStyleSpec
): Scene[] {
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const fallbackLoc = bible.locations[0];
  const typoDesc = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif lettering';

  return plannedScenes.map((planned, sIdx) => {
    const rawScene =
      generatedScenes.find((g) => g.sceneIndex === planned.index) ||
      generatedScenes[sIdx];
    const rawBeats = Array.isArray(rawScene?.beats) ? rawScene.beats : [];

    let sceneLighting = styleProfile.lighting;

    const beats: Beat[] = planned.beats.map((pb, bIdx) => {
      const beatClipSec = pb.estimatedSeconds || clipSec;
      const raw =
        rawBeats.find((g) => g.beatIndex === pb.beatIndex) ||
        rawBeats[bIdx];
      const loc = (raw?.locationId && locById.get(raw.locationId)) || fallbackLoc;
      const locType = loc?.locationType || 'exterior';
      if (bIdx === 0 && loc?.moodTag) {
        sceneLighting = loc.moodTag;
      }

      // 1. Clean frozen Start Frame prompt
      let startFrame = stripVideoMotionLeaksFromStartFrame(raw?.startFramePrompt || '');
      startFrame = startFrame.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
      startFrame = stripPromptMetaLeaksAndIds(startFrame, bible);
      startFrame = stripPromptBuzzwords(startFrame, bible.styleFamily);
      startFrame = stripPhotorealContamination(startFrame, bible.styleFamily);
      startFrame = startFrame.replace(/\bDetails\s*:.*$/i, '').trim();
      startFrame = startFrame.replace(/\blocked\s+art\s+style\s*(?::\s*)?/gi, '').replace(/\s{2,}/g, ' ').trim();
      if (subtitleSpec) {
        startFrame = stripModelSubtitleDuplicates(startFrame);
      }

      if (!startFrame) {
        const placeClause = loc
          ? `${locType === 'interior' ? 'inside' : 'at'} ${loc.visualLock}`
          : `at ${styleProfile.setting}`;
        startFrame = `Medium eye-level shot depicting ${pb.textSpan} ${placeClause} under ${loc?.moodTag || styleProfile.lighting}, rendered in ${styleProfile.artStyle}.`;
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
      const fullArtStyle = (styleProfile.artStyle || '').trim();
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
      const subtitleStartDirective = subtitleSpec ? ` ${subtitleSpec.imageDirective(pb.textSpan)}` : '';
      startFrame = `${startFrame}.${subtitleStartDirective} ${aspectFlag}`;

      // 2. Sync shotType and cameraAngle directly from the Start Frame opening text
      const syncedMeta = syncShotMetadataWithStartFrame(
        startFrame,
        raw?.shotType,
        raw?.cameraAngle
      );
      const shotType = formatCameraMovementTitleCase(syncedMeta.shotType).replace(/\bOver-The-Shoulder\b/g, 'Over-the-Shoulder');
      const cameraAngle = syncedMeta.cameraAngle;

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
      const i2vMotionPrompt = `(~${beatClipSec}s clip) ${motionBody.replace(/[.,;:\s]+$/, '')}.${subtitleMotionDirective} ${audioLine} ${aspectFlag}`;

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
        locationId: loc?.id,
        castIds: Array.isArray(raw?.castIds) ? raw.castIds : [],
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
      if (m && m.firstSceneIndex && sceneIndex < m.firstSceneIndex) {
        issues.push({
          sceneIndex,
          beatIndex: b.beatIndex,
          code: 'early_cast_spoiler',
          message: `${m.name} appears before Scene ${m.firstSceneIndex}.`,
        });
      }
    }
    const loc = b.locationId ? locById.get(b.locationId) : undefined;
    if (loc && loc.firstSceneIndex && sceneIndex < loc.firstSceneIndex) {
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
    if (
      /\b(?:today|nowadays|whenever\s+(?:a|an|someone))\b/i.test(parentNarr) &&
      loc &&
      !/\b(?:museum|gallery|exhibit|archive|vault|cellar|crypt|tomb|atrium)\b/i.test(loc.name || '') &&
      !/\b(?:museum|gallery|exhibit|display\s+case|floorboard|tile|cavity|drain|cabinet|panel|granite\s+stone|niche|plinth)\b/i.test(
        startFrame
      )
    ) {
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
  }

  return issues;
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
  subtitleSpec?: SubtitleStyleSpec
): string {
  const byBeat = new Map<string, { sceneIndex: number; beat: Beat; messages: string[] }>();
  for (const iss of issues) {
    const sc = scenes.find((s) => s.index === iss.sceneIndex);
    const bt = sc?.beats?.find((b) => b.beatIndex === iss.beatIndex);
    if (!sc || !bt) continue;
    const key = `${sc.index}:${bt.beatIndex}`;
    const existing = byBeat.get(key);
    if (existing) existing.messages.push(iss.message);
    else byBeat.set(key, { sceneIndex: sc.index, beat: bt, messages: [iss.message] });
  }

  const flaggedBlocks = Array.from(byBeat.values())
    .map(
      ({ sceneIndex, beat, messages }) =>
        `Scene ${sceneIndex} Beat ${beat.beatIndex} (~${beat.estimatedSeconds || clipSec}s): "${beat.textSpan}"\n` +
        `  Issues: ${messages.join(' ')}\n` +
        `  Current startFramePrompt: ${beat.startFramePrompt || ''}\n` +
        `  Current i2vMotionPrompt: ${beat.i2vMotionPrompt || ''}`
    )
    .join('\n\n');

  const castLines = (bible.cast || [])
    .map((c) => `- ${c.id} (${c.name}, ${c.role}) [firstScene: ${c.firstSceneIndex || 1}]: ${c.visualLock || c.shortLock}`)
    .join('\n');

  const propLines = (bible.props || [])
    .map((p) => `- ${p.id} (${p.name}) [firstScene: ${p.firstSceneIndex || 1}]: ${p.shortLock}`)
    .join('\n');

  const locLines = bible.locations
    .map(
      (l) =>
        `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}]: ${l.visualLock || l.exteriorLock || l.interiorLock}`
    )
    .join('\n');

  return [
    `Rewrite ONLY the flagged ${clipSec}s Google Flow video beats below to fix their issues. Return JSON matching { scenes: [{ sceneIndex, beats: [{ beatIndex, ... }] }] }.`,
    `Style: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Lighting: ${styleProfile.lighting}.`,
    'Rules:',
    `- startFramePrompt: 100% frozen still opening frame (50-75 words), Subject-First with explicit shot framing & angle, locked character hair/face and exact garment specifics from Cast, 2+ fixed wall, floor, or furniture details from Locations, locked prop colors/materials from Props, mid-action silhouette pose & anchored eye gaze, location lighting, art style last (${styleProfile.artStyle}), ending with ${aspectFlag}.`,
    `- i2vMotionPrompt: Start with "(~${clipSec}s clip) ", action-first continuous physical motion evolving from startFramePrompt (do not re-describe static outfits/backgrounds) + restrained expression transition/micro-life + ONE single dominant AI-safe camera move fitting ${clipSec}s, ending with ${aspectFlag}.`,
    '- Keep ambientSfx concrete foley/room tone only (no spoken words, no square brackets).',
    '- Vary shotType, cameraAngle, or cameraMovement if repeated_framing is flagged.',
    '- Fix conflicting_camera_moves by removing stacked/competing camera axes and keeping ONE single dominant AI-safe camera movement (Slow Push-In, Lateral Parallax Truck, Subtle 30-Degree Arc, Handheld POV, Crane Boom Up, Macro Penetration Push-In, Whip Pan / Impact Micro-Shake, or Locked-Off Static for subtle micro-expressions).',
    '- Fix teleported_prop by removing the historical object from the modern analogy room (subway bench, library shelf, bag) and either staying on the modern person reacting OR cutting cleanly back to the prop inside its established historical hiding place or museum.',
    '- Fix unfilmable_abstraction by replacing abstract/meta phrases ("memory of", "to signify", "highlighting the", "capturing a moment of", "conveying nervous confusion", "legacy together") with concrete visible motion or prop details.',
    '- Fix lighting_contradiction by keeping ceiling fluorescent tubes unlit/dead and omitting warm/golden sunlight during ongoing power outages and blackouts, using phone/candle/flashlight/emergency glow instead.',
    '- Fix missing_character_appearance by weaving the character\'s locked hair/face and exact garment specifics from Cast below into startFramePrompt.',
    '- Fix prop_color_drift by restoring the prop\'s exact locked color and material from Props below.',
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
    title,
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

  const existingCkpt = getGroundedCheckpoint(checkpointKey);
  let bible: StoryBible;
  let styleProfile: StyleProfile;
  let title: string;
  let archetype: StoryArchetype;
  const completedScenes: Scene[] = [];

  if (existingCkpt?.bible && existingCkpt.totalWords === plan.totalWords) {
    bible = existingCkpt.bible;
    archetype = bible.archetype || 'character_narrative';
    title = bible.storyGist || 'Untitled Video Story';
    styleProfile = {
      artStyle:
        cleanStyleDescription(req.characterStyle || '') ||
        cleanStyleDescription(bible.worldStyle || '') ||
        bible.worldStyle,
      styleTag: bible.styleTag,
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
    try {
      rawBible = await executeGeminiSchemaCall<RawBible>({
        apiKey,
        prompt: biblePrompt,
        modelQuality: req.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        temperature: 0.25,
        thinkingLevel: 'low',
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
        prompt: biblePrompt,
        modelQuality: req.modelQuality,
        responseSchema: COMPACT_BIBLE_SCHEMA,
        temperature: 0.15,
        thinkingLevel: 'low',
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
    bible = normalized.bible;
    styleProfile = normalized.styleProfile;
    title = normalized.title;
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
  const batches = splitVideoScenesEvenly(remainingScenes, 8);

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    if (userSignal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
    const batch = batches[bIdx];
    const startNum = batch[0]?.index || 1;
    const endNum = batch[batch.length - 1]?.index || startNum;

    if (bIdx > 0 || existingCkpt?.bible) {
      await paceGeminiStep({ apiKey, userSignal, onStatusMessage });
    }

    const lastCompleted = completedScenes[completedScenes.length - 1];
    const lastBeat =
      lastCompleted?.beats && lastCompleted.beats.length > 0
        ? lastCompleted.beats[lastCompleted.beats.length - 1]
        : undefined;
    const priorNarration = lastCompleted?.narratorLine
      ? ` Previous narration: "${lastCompleted.narratorLine}".`
      : '';
    const priorEndingSummary = lastBeat
      ? `Scene ${lastCompleted.index} Beat ${lastBeat.beatIndex} ended on ${lastBeat.shotType} (${lastBeat.cameraAngle}) at ${lastBeat.locationId || 'setting'}.${priorNarration}`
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
    const runVideoBatchWithRetry = async (
      subBatch: PlannedClipScene[],
      subPriorSummary: string | undefined,
      subLoopHook: string | undefined,
      temp: number,
      hasRetriedSingle: boolean
    ): Promise<RawVideoBatch> => {
      const subStart = subBatch[0].index;
      const subEnd = subBatch[subBatch.length - 1].index;
      const subLabel = subStart === subEnd ? `Scene ${subStart}` : `Scenes ${subStart}-${subEnd}`;
      const subBeatCount = subBatch.reduce((sum, sc) => sum + sc.beats.length, 0);
      const maxStreamChars = Math.max(24000, subBeatCount * 4500);
      try {
        return await executeGeminiSchemaCall<RawVideoBatch>({
          apiKey,
          prompt: buildVideoBatchPrompt({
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
          }),
          modelQuality: req.modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          temperature: temp,
          thinkingLevel: 'low',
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
          const leftRaw = await runVideoBatchWithRetry(left, subPriorSummary, undefined, 0.2, false);
          const leftLast = left[left.length - 1];
          const rightSummary = `Scene ${leftLast.index} ended narration: "${leftLast.narratorLine}".`;
          const rightRaw = await runVideoBatchWithRetry(right, rightSummary, subLoopHook, 0.2, false);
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
          return runVideoBatchWithRetry(subBatch, subPriorSummary, subLoopHook, 0.15, true);
        }
        throw err;
      }
    };

    const rawBatch = await runVideoBatchWithRetry(
      batch,
      priorEndingSummary,
      loopOpeningHook,
      0.3,
      false
    );

    const polishedBatch = validateAndPolishVideoScenes(
      Array.isArray(rawBatch?.scenes) ? rawBatch.scenes : [],
      batch,
      bible,
      styleProfile,
      aspectFlag,
      clipSec,
      includeVoiceover,
      subtitleSpec
    );
    completedScenes.push(...polishedBatch);
    completedScenes.sort((a, b) => a.index - b.index);

    saveGroundedCheckpoint({
      key: checkpointKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible,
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
    modelQuality?: GenerateStoryRequest['modelQuality'];
    responseSchema: Record<string, unknown>;
    temperature: number;
    thinkingLevel: 'low';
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
        subtitleSpec
      );
      let rawPolish: RawVideoBatch;
      try {
        rawPolish = await executeCall({
          apiKey,
          prompt: polishPrompt,
          modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          temperature: 0.25,
          thinkingLevel: 'low',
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
          modelQuality,
          responseSchema: VIDEO_BATCH_SCHEMA,
          temperature: 0.15,
          thinkingLevel: 'low',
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
          subtitleSpec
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
