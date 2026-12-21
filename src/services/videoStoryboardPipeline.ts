import {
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
  cleanStyleDescription,
  cleanText,
  COMPACT_BIBLE_SCHEMA,
  deduplicateSentences,
  extractExplicitYearStamp,
  NON_PHOTOREAL_FAMILIES,
  normalizeCompactBible,
  PHOTOREAL_CONTAMINATION_RE,
  RawBible,
  SNAKE_CASE_LEAK_RE,
  stripPhotorealContamination,
  stripPromptBuzzwords,
  stripPromptMetaLeaksAndIds,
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
        required: ['sceneIndex', 'shotType', 'cameraAngle', 'cameraMovement', 'startFramePrompt', 'i2vMotionPrompt'],
      },
    },
  },
  required: ['scenes'],
};

interface RawVideoScene {
  sceneIndex?: number;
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
    | 'snake_case_leak';
  message: string;
}

const CAMERA_MOVE_VERB_RE =
  /\b(?:push(?:es|ing)?[\s-]?in|pull(?:s|ing)?[\s-]?back|zoom(?:s|ing)?|pan(?:s|ning)?|tilt(?:s|ing)?|dolly|track(?:s|ing)?|drift(?:s|ing)?|glide(?:s|ing)?|orbit(?:s|ing)?|arc(?:s|ing)?|crane(?:s|ing)?|rise(?:s|ing)?|descend(?:s|ing)?|hold(?:s|ing)?\s+steady|camera\s+(?:is|remains?|stays?)\s+(?:completely\s+|entirely\s+|perfectly\s+)?(?:static|still|locked|steady|motionless|fixed)|static\s+(?:locked|frame|camera|shot)|locked[\s-]off|still\s+camera|motionless\s+camera|handheld\s+drift)\b/i;

const ACTION_VERB_RE =
  /\b(?:walk(?:s|ing)?|step(?:s|ping)?|turn(?:s|ing)?|look(?:s|ing)?|glanc(?:e|es|ing)|blink(?:s|ing)?|breathe(?:s|ing)?|lean(?:s|ing)?|reach(?:es|ing)?|pick(?:s|ing)?|lift(?:s|ing)?|set(?:s|ting)?|pour(?:s|ing)?|stir(?:s|ring)?|peel(?:s|ing)?|press(?:es|ing)?|stick(?:s|ing)?|tug(?:s|ging)?|pull(?:s|ing)?|brush(?:es|ing)?|examin(?:e|es|ing)|adjust(?:s|ing)?|nod(?:s|ding)?|smil(?:e|es|ing)|frown(?:s|ing)?|squint(?:s|ing)?|writ(?:e|es|ing)|plac(?:e|es|ing)|slid(?:e|es|ing)|open(?:s|ing)?|clos(?:e|es|ing)|sway(?:s|ing)?|rippl(?:e|es|ing)|shimmer(?:s|ing)?|flutter(?:s|ing)?|swirl(?:s|ing)?|flow(?:s|ing)?|pool(?:s|ing)?|spread(?:s|ing)?|snag(?:s|ging)?|cling(?:s|ing)?|roll(?:s|ing)?|fall(?:s|ing)?|drift(?:s|ing)?|shift(?:s|ing)?|mov(?:e|es|ing))\b/i;

const START_FRAME_MOTION_LEAK_RE =
  /\b(?:capturing\s+the\s+moment\s+of\s+[^.,;]{1,40}\s+with\s+smooth\s+motion|with\s+smooth\s+motion|camera\s+(?:slowly\s+)?(?:pans?|tilts?|zooms?|pushes?\s+in|pulls?\s+back|tracks?|dollies?|glides?)|in\s+slow\s+motion|motion\s+blur|smooth\s+push[\s-]in|slow\s+pan|gentle\s+drift)\b/i;

function stripVideoMotionLeaksFromStartFrame(prompt: string): string {
  return sanitizeMotionForStillFrame(prompt)
    .replace(
      /,?\s*capturing\s+the\s+moment\s+of\s+[^.,;]{1,40}\s+with\s+smooth\s+motion/gi,
      ''
    )
    .replace(/,?\s*with\s+(?:smooth|fluid|gentle|slow)\s+motion\b/gi, '')
    .replace(/,?\s*\b(?:slowly\s+)?(?:pushing[\s-]in|pulling[\s-]back|zooming[\s-](?:in|out)|panning\s+(?:left|right)|tilting\s+(?:up|down))\b/gi, '')
    .replace(/,?\s*\bAudio\s*:.*$/i, '')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function splitVideoScenesEvenly(
  scenes: PlannedClipScene[],
  maxPerBatch = 8
): PlannedClipScene[][] {
  if (scenes.length === 0) return [];
  const batchCount = Math.ceil(scenes.length / maxPerBatch);
  const baseSize = Math.floor(scenes.length / batchCount);
  const remainder = scenes.length % batchCount;
  const batches: PlannedClipScene[][] = [];
  let cursor = 0;
  for (let i = 0; i < batchCount; i++) {
    const size = baseSize + (i < remainder ? 1 : 0);
    batches.push(scenes.slice(cursor, cursor + size));
    cursor += size;
  }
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
  const raw = cleanText(value, 'Slow Push-In');
  return raw
    .split(/\s+/)
    .map((word) =>
      word
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part))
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
    /\b(?:macro\s+(?:close[- ]up|shot|view|eye[- ]level|high[- ]angle|low[- ]angle)|microscopic\s+(?:close[- ]up|view|shot))\b/.test(framingClause)
  ) {
    shotType = 'Macro Close-Up';
  } else if (/\bextreme\s+close[- ]up\b/.test(framingClause)) {
    shotType = 'Extreme Close-Up';
  } else if (/\bmedium\s+close[- ]up\b/.test(framingClause)) {
    shotType = 'Medium Close-Up';
  } else if (/\bclose[- ]up\b/.test(framingClause)) {
    shotType = 'Close-Up';
  } else if (/\bover[- ]the[- ]shoulder\b/.test(framingClause)) {
    shotType = 'Over-the-Shoulder';
  } else if (/\bwide\s+establishing\b/.test(framingClause)) {
    shotType = 'Wide Establishing';
  } else if (/\b(?:wide|full)\s+(?:[a-z-]+\s+){0,2}shot\b/.test(framingClause)) {
    shotType = 'Wide Shot';
  } else if (/\bmedium\s+(?:[a-z-]+\s+){0,2}shot\b/.test(framingClause)) {
    shotType = 'Medium Shot';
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
  const bodyWithoutAudio = (audioSplit ? rawMotion.slice(0, audioSplit.index) : rawMotion)
    .replace(/\s*\[[^\]]{1,40}\]\s*/g, ' ')
    .replace(/[.,;:\s]+$/, '')
    .trim();

  const rawAudioTail = audioSplit ? audioSplit[1] : '';
  const cleanedSfx = cleanText(
    ambientSfx ||
      rawAudioTail
        .replace(/voiceover\s*(?:says|reads)?\s*:\s*["“]?[^"”]*["”]?[.;]?\s*/gi, '')
        .replace(/["“][^"”]{10,}["”][.;]?\s*/g, '')
        .replace(/\bno\s+(?:spoken\s+)?dialogue\.?/gi, '')
        .replace(/\bambient\s*:\s*/gi, '')
        .replace(/\[|\]/g, '')
        .replace(/^[.,;:\s]+|[.,;:\s]+$/g, ''),
    'subtle natural room tone and soft movement foley'
  );

  if (includeVoiceover) {
    const exactLine = narratorLine.trim();
    return {
      bodyWithoutAudio,
      audioLine: `Audio: Voiceover says: "${exactLine}". Ambient: ${cleanedSfx.replace(/\.+$/, '')}.`,
    };
  }
  return {
    bodyWithoutAudio,
    audioLine: `Audio: ${cleanedSfx.replace(/\.+$/, '')}, no spoken dialogue.`,
  };
}

function buildVideoBatchPrompt(params: {
  batchScenes: PlannedClipScene[];
  allPlannedScenes?: PlannedClipScene[];
  bible: StoryBible;
  styleProfile: StyleProfile;
  aspectFlag: string;
  clipSec: number;
  includeVoiceover: boolean;
  priorEndingSummary?: string;
}): string {
  const { batchScenes, allPlannedScenes, bible, styleProfile, aspectFlag, clipSec, includeVoiceover, priorEndingSummary } = params;
  const fullList = allPlannedScenes && allPlannedScenes.length > 0 ? allPlannedScenes : batchScenes;

  const castLines =
    bible.cast.length > 0
      ? bible.cast
          .map(
            (c) =>
              `- ${c.id} (${c.name}, ${c.role}) [firstScene: ${c.firstSceneIndex || 1}]: ${c.shortLock || c.visualLock}`
          )
          .join('\n')
      : '- (none)';

  const locLines = bible.locations
    .map(
      (l) =>
        `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}] [firstScene: ${l.firstSceneIndex || 1}]: ${l.exteriorLock || l.interiorLock || l.visualLock}`
    )
    .join('\n');

  const stateLines = (bible.stateTimeline || [])
    .map(
      (s) =>
        `- ${s.castId} from Scene ${s.fromSceneIndex}${s.untilSceneIndex ? ` through Scene ${s.untilSceneIndex}` : ' onward'}: ${s.condition}`
    )
    .join('\n');

  const typoText = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif title-card lettering';

  const sceneLines = batchScenes
    .map((sc) => {
      const base = `Scene ${sc.index} (~${clipSec}s clip): "${sc.narratorLine}"`;
      const endsSentence = /[.!?]["'”’)\]]*$/.test(sc.narratorLine.trim());
      if (!endsSentence) {
        const nextScene = fullList.find((candidate) => candidate.index === sc.index + 1);
        if (nextScene) {
          return `${base}\n  (Read-only sentence continuation in Scene ${nextScene.index} - use ONLY to avoid inventing wrong props, do NOT narrate or depict its future action early: "${nextScene.narratorLine}")`;
        }
      }
      return base;
    })
    .join('\n');

  return [
    `Write paired Google Flow Image-to-Video prompts for every ${clipSec}-second clip below.`,
    `Locked Art Style: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Global Lighting: ${styleProfile.lighting}.`,
    '',
    'CAST (never show before firstScene):',
    castLines,
    '',
    'LOCATIONS (respect interior/exterior and never invent outdoor daylight inside an interior):',
    locLines,
    ...(stateLines
      ? [
          '',
          'ACTIVE STATE CHANGES (layer onto base outfit; NEVER carry a defeated/injured/previous-era state past a time jump like "Nine years later" or "After World War II" unless that clip explicitly restates it):',
          stateLines,
        ]
      : []),
    ...(priorEndingSummary ? ['', `PREVIOUS CLIP HANDOFF: ${priorEndingSummary}`] : []),
    '',
    'CRITICAL RULES:',
    `1. startFramePrompt (100% FROZEN STILL OPENING KEYFRAME, 40-55 words, consistent across all clips): Open Subject-First with Shot Framing + Camera Angle + Subject & Starting Pose (e.g. "Wide eye-level shot of...", "Macro close-up, high-angle shot of...", "Medium low-angle shot of..."), then Setting & that location's locked Lighting, then reuse the exact Locked Art Style wording LAST (${styleProfile.artStyle}), ending with ${aspectFlag}. Never substitute a different style phrase (like "hyper-realistic photography"). Zero motion words, zero camera movement verbs, zero audio cues, zero meta labels like "Details:" or "Palette:".`,
    `2. i2vMotionPrompt (CONTINUOUS ${clipSec}s MOTION, 30-45 words, consistent across all clips): Always start with "(~${clipSec}s clip) " and describe continuous physical action evolving directly from the exact prop, character, outfit, and setting in startFramePrompt, PLUS one smooth camera movement written inside a full natural sentence paced for ${clipSec} seconds (never a bare fragment like "Static." or "Slow Push-In."). Keep lighting consistent. Do NOT write an Audio: line inside i2vMotionPrompt if you fill ambientSfx, or write a clean ambient-only SFX. The pipeline appends the Audio line and ${aspectFlag}.`,
    `3. ambientSfx: 4-10 concrete words describing realistic foley/room tone ONLY (no spoken words, no square brackets). ${includeVoiceover ? 'The pipeline automatically appends the exact spoken Voiceover line.' : 'No spoken dialogue.'}`,
    '4. EXACT VISUAL MATCH: Every visual detail MUST fit the shot size (do NOT claim microscopic hooks are visible in a wide shot across a room). Never show future inventions or unintroduced characters before their firstScene. Always match the exact prop in the narration (and continuation context when provided).',
    '5. HEADER SYNC: shotType and cameraAngle MUST match the opening framing words of startFramePrompt exactly. Always use valid cameraAngle labels (Eye-Level, Low-Angle, High-Angle, Overhead, Over-the-Shoulder) - never put "macro" or "tracking" in cameraAngle, and never duplicate Over-the-Shoulder in both shotType and cameraAngle (use Eye-Level when no tilt is stated). Keep background walls and palette consistent across batches unless the location changes. Vary shotType and cameraAngle across consecutive clips so no 3 clips in a row repeat the same static framing.',
    `6. YEAR STAMP: ONLY when a clip's own narration line explicitly contains a 4-digit year (e.g. 1941, 1968), set yearStamp and include crisp foreground title-card overlay lettering (never painted on background walls) reading that exact year in ${typoText} inside startFramePrompt. NEVER add year bars, black rectangular plates, monospace pixel dates, or title cards on clips without an explicit 4-digit year in their own line (even after phrases like "Nine years later").`,
    '7. Keep brand/alphanumeric names intact (e.g. "3M", never "3 M"). Never use photoreal lens/skin terms (85mm, bokeh, DSLR, film grain, skin pores) on stylized art modes. Format cameraMovement in Title Case (e.g. "Slow Push-In", "Static").',
    '',
    'CLIPS TO WRITE:',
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
  includeVoiceover: boolean
): Scene[] {
  const locById = new Map(bible.locations.map((l) => [l.id, l]));
  const fallbackLoc = bible.locations[0];
  const typoDesc = bible.yearStampTypography
    ? `${bible.yearStampTypography.fontStyle} in ${bible.yearStampTypography.color} (${bible.yearStampTypography.plate})`
    : 'clean bold ivory serif lettering';

  return plannedScenes.map((planned, sIdx) => {
    const raw =
      generatedScenes.find((g) => g.sceneIndex === planned.index) ||
      generatedScenes[sIdx];
    const loc = (raw?.locationId && locById.get(raw.locationId)) || fallbackLoc;
    const locType = loc?.locationType || 'exterior';

    // 1. Clean frozen Start Frame prompt
    let startFrame = stripVideoMotionLeaksFromStartFrame(raw?.startFramePrompt || '');
    startFrame = startFrame.replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
    startFrame = stripPromptMetaLeaksAndIds(startFrame, bible);
    startFrame = stripPromptBuzzwords(startFrame, bible.styleFamily);
    startFrame = stripPhotorealContamination(startFrame, bible.styleFamily);
    startFrame = startFrame.replace(/\bDetails\s*:.*$/i, '').trim();

    if (!startFrame) {
      const placeClause = loc
        ? `${locType === 'interior' ? 'inside' : 'at'} ${loc.visualLock}`
        : `at ${styleProfile.setting}`;
      startFrame = `Medium eye-level shot depicting ${planned.narratorLine} ${placeClause} under ${loc?.moodTag || styleProfile.lighting}, rendered in ${styleProfile.artStyle}.`;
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

    // 4-digit Year Stamp enforcement & non-year title-card stripping (ignores model numbers like IBM 1401)
    const finalYearStamp = extractExplicitYearStamp(planned.narratorLine);
    if (finalYearStamp && !new RegExp(escapeRegExp(finalYearStamp), 'i').test(startFrame)) {
      startFrame = `${startFrame.replace(/[.,;:\s]+$/, '')}. Title-card lettering reads "${finalYearStamp}" in ${typoDesc}.`;
    } else if (!finalYearStamp) {
      if (
        /(?:digital\s+)?title[-\s]card(?:\s+lettering)?\s+(?:reads|reading|displays|displaying|shows|showing)\b|title[-\s]card\s+lettering/i.test(
          startFrame
        )
      ) {
        startFrame = startFrame
          .replace(
            /,?\s*(?:(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?,?\s*)?(?:(?:featuring|displaying|showing|with|and\s+showing)\s+)?(?:an?\s+)?(?:small\s+|subtle\s+|crisp\s+|clean\s+|minimal\s+)?(?:digital\s+)?title[-\s]card(?:\s+lettering)?\b[^.!?]*?(?=,\s*(?:rendered|depicted|styled|captured|shown|built|modeled)\s+in\b|[.!?]|$)/gi,
            ''
          )
          .replace(
            /(^|[.!?]\s+)(?:in|at|near|along)\s+the\s+(?:bottom|top|upper|lower)(?:[-\s](?:left|right|center))?(?:\s+(?:corner|edge|frame|margin))?\s*[.,;:]?(?=\s|$)/gi,
            '$1'
          );
      }
      // Also strip stray non-year monospace/pixel year bars (e.g. "white 1951 text in monospace pixel font on a black rectangular bar")
      if (/\b(?:monospace\s+pixel|pixel\s+font|black\s+rectangular\s+(?:background\s+)?bar)\b/i.test(startFrame)) {
        startFrame = startFrame
          .replace(
            /,?\s*(?:(?:with|featuring|showing|displaying)\s+)?(?:a\s+)?(?:bright\s+|bold\s+|crisp\s+)?(?:white|ivory|yellow|amber|black)?\s*["“]?\d{4}["”]?\s*(?:text\s+)?(?:in\s+)?(?:monospace\s+|retro\s+)?(?:pixel\s+)?font\s+(?:on|over)\s+(?:a\s+)?black\s+rectangular(?:\s+background)?\s+bar(?:\s+(?:at|in|near)\s+the\s+(?:bottom|top|upper|lower)(?:\s+(?:corner|edge|frame))?)?/gi,
            ''
          )
          .replace(
            /\.?\s*(?:Bright\s+)?(?:White|Ivory|Yellow|Amber)?\s*["“]?\d{4}["”]?\s+text\s+in\s+(?:monospace\s+)?pixel\s+font[^.!?]*[.!?]?/gi,
            ''
          );
      }
      startFrame = startFrame
        .replace(/([.!?])\s*[.!?]+/g, '$1')
        .replace(/,\s*\./g, '.')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    startFrame = deduplicateSentences(startFrame).replace(/[.,;:\s]+$/, '').trim();
    startFrame = `${startFrame}. ${aspectFlag}`;

    // 2. Sync shotType and cameraAngle directly from the Start Frame opening text
    const { shotType, cameraAngle } = syncShotMetadataWithStartFrame(
      startFrame,
      raw?.shotType,
      raw?.cameraAngle
    );

    // 3. Clean & structure Flow Motion prompt
    let motionRaw = (raw?.i2vMotionPrompt || '').replace(/\s*--ar\s+\d+:\d+\b/gi, '').trim();
    motionRaw = stripPromptMetaLeaksAndIds(motionRaw, bible);
    motionRaw = stripPromptBuzzwords(motionRaw, bible.styleFamily);
    motionRaw = stripPhotorealContamination(motionRaw, bible.styleFamily);
    motionRaw = motionRaw.replace(/^\(\s*~?\s*\d+\s*s(?:\s+clip)?\s*\)\s*/i, '').trim();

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
      narratorLine: planned.narratorLine,
      includeVoiceover,
    });

    const cameraMovement = formatCameraMovementTitleCase(raw?.cameraMovement);
    let motionBody = deduplicateSentences(bodyWithoutAudio).trim();
    if (!motionBody) {
      motionBody = /\b(?:static|locked[\s-]?off|still|hold\s+steady)\b/i.test(cameraMovement)
        ? `Subtle continuous movement unfolds across the frame while the camera holds steady for ${clipSec} seconds.`
        : `Subtle continuous movement unfolds across the frame with a ${cameraMovement.toLowerCase()} while lighting remains steady.`;
    } else if (!CAMERA_MOVE_VERB_RE.test(motionBody)) {
      motionBody = /\b(?:static|locked[\s-]?off|still|hold\s+steady)\b/i.test(cameraMovement)
        ? `${motionBody.replace(/[.,;:\s]+$/, '')}. The camera holds steady for ${clipSec} seconds.`
        : `${motionBody.replace(/[.,;:\s]+$/, '')}. Camera performs a ${cameraMovement.toLowerCase()} over ${clipSec} seconds.`;
    }

    const i2vMotionPrompt = `(~${clipSec}s clip) ${motionBody.replace(/[.,;:\s]+$/, '')}. ${audioLine} ${aspectFlag}`;

    return {
      index: planned.index,
      narratorLine: planned.narratorLine,
      estimatedSeconds: clipSec,
      lightingState: loc?.moodTag || styleProfile.lighting,
      beats: [
        {
          beatIndex: 1,
          textSpan: planned.narratorLine,
          startFramePrompt: startFrame,
          i2vMotionPrompt,
          imagePrompt: i2vMotionPrompt,
          estimatedSeconds: clipSec,
          shotType,
          cameraAngle,
          cameraMovement,
          locationId: loc?.id,
          castIds: Array.isArray(raw?.castIds) ? raw.castIds : [],
          view: locType === 'interior' ? 'interior' : 'exterior',
          ...(raw?.visualJob ? { visualJob: cleanText(raw.visualJob) } : {}),
          ...(finalYearStamp ? { yearStamp: finalYearStamp } : {}),
        },
      ],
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

  for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
    const sc = scenes[sIdx];
    const b = sc.beats?.[0];
    if (!b) continue;
    const startFrame = b.startFramePrompt || '';
    const motion = b.i2vMotionPrompt || '';
    const motionBody = motion
      .replace(/^\(\s*~?\s*\d+\s*s(?:\s+clip)?\s*\)\s*/i, '')
      .replace(/\bAudio\s*:.*$/i, '')
      .trim();

    // 1. Spoilers before firstSceneIndex
    for (const cid of b.castIds || []) {
      const m = castById.get(cid);
      if (m && m.firstSceneIndex && sc.index < m.firstSceneIndex) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'early_cast_spoiler',
          message: `${m.name} appears before Scene ${m.firstSceneIndex}.`,
        });
      }
    }
    const loc = b.locationId ? locById.get(b.locationId) : undefined;
    if (loc && loc.firstSceneIndex && sc.index < loc.firstSceneIndex) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'early_location_spoiler',
        message: `${loc.name} appears before Scene ${loc.firstSceneIndex}.`,
      });
    }

    // 2. Empty/static Flow Motion prompt
    const wordCount = motionBody.split(/\s+/).filter(Boolean).length;
    if (wordCount < 10 || (!ACTION_VERB_RE.test(motionBody) && !CAMERA_MOVE_VERB_RE.test(motionBody))) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'static_motion_prompt',
        message: 'Flow Motion prompt lacks continuous physical action or camera movement.',
      });
    }

    // 3. Missing Audio cue
    if (!/\bAudio\s*:/i.test(motion)) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'missing_audio_cue',
        message: 'Flow Motion prompt is missing its Audio: line.',
      });
    }

    // 4. Leftover motion wording inside frozen Start Frame
    if (START_FRAME_MOTION_LEAK_RE.test(startFrame)) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'motion_in_start_frame',
        message: 'Start Frame contains motion words; keep it 100% frozen.',
      });
    }

    // 5. 3+ consecutive clips repeating identical location, shotType, and cameraAngle
    if (sIdx >= 2) {
      const p1 = scenes[sIdx - 1]?.beats?.[0];
      const p2 = scenes[sIdx - 2]?.beats?.[0];
      if (
        p1 &&
        p2 &&
        b.locationId === p1.locationId &&
        p1.locationId === p2.locationId &&
        (b.shotType || '').toLowerCase() === (p1.shotType || '').toLowerCase() &&
        (p1.shotType || '').toLowerCase() === (p2.shotType || '').toLowerCase() &&
        (b.cameraAngle || '').toLowerCase() === (p1.cameraAngle || '').toLowerCase() &&
        (p1.cameraAngle || '').toLowerCase() === (p2.cameraAngle || '').toLowerCase()
      ) {
        issues.push({
          sceneIndex: sc.index,
          beatIndex: b.beatIndex,
          code: 'repeated_framing',
          message: `Repeats ${b.shotType} (${b.cameraAngle}) for 3 consecutive clips in the same location.`,
        });
      }
    }

    // 6. Photoreal contamination on stylized art
    if (isStylized && (PHOTOREAL_CONTAMINATION_RE.test(startFrame) || PHOTOREAL_CONTAMINATION_RE.test(motion))) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'style_contamination',
        message: 'Photoreal lens or skin term clashes with the locked stylized art mode.',
      });
    }

    // 7. Raw snake_case ID leak
    const snakeMatch = `${startFrame} ${motion}`.match(SNAKE_CASE_LEAK_RE);
    if (snakeMatch) {
      issues.push({
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        code: 'snake_case_leak',
        message: `Raw identifier "${snakeMatch[0]}" leaked into the prompt.`,
      });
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
  clipSec: number
): string {
  const byScene = new Map<number, { scene: Scene; messages: string[] }>();
  for (const iss of issues) {
    const sc = scenes.find((s) => s.index === iss.sceneIndex);
    if (!sc) continue;
    const existing = byScene.get(sc.index);
    if (existing) existing.messages.push(iss.message);
    else byScene.set(sc.index, { scene: sc, messages: [iss.message] });
  }

  const flaggedBlocks = Array.from(byScene.values())
    .map(({ scene, messages }) => {
      const b = scene.beats?.[0];
      return (
        `Scene ${scene.index} (~${clipSec}s): "${scene.narratorLine}"\n` +
        `  Issues: ${messages.join(' ')}\n` +
        `  Current startFramePrompt: ${b?.startFramePrompt || ''}\n` +
        `  Current i2vMotionPrompt: ${b?.i2vMotionPrompt || ''}`
      );
    })
    .join('\n\n');

  const locLines = bible.locations
    .map((l) => `- ${l.id} (${l.name}) [${(l.locationType || 'exterior').toUpperCase()}] [lighting: ${l.moodTag || styleProfile.lighting}]`)
    .join('\n');

  return [
    `Rewrite ONLY the flagged ${clipSec}s Google Flow video clips below to fix their issues.`,
    `Style: ${styleProfile.artStyle}. Palette: ${styleProfile.colorPalette}. Lighting: ${styleProfile.lighting}.`,
    'Rules:',
    `- startFramePrompt: 100% frozen still opening frame, Subject-First with explicit shot framing & angle, location lighting, art style last (${styleProfile.artStyle}), ending with ${aspectFlag}.`,
    `- i2vMotionPrompt: Start with "(~${clipSec}s clip) ", describe continuous physical action evolving from startFramePrompt + one smooth camera move fitting ${clipSec}s, ending with ${aspectFlag}.`,
    '- Keep ambientSfx concrete foley/room tone only (no spoken words, no square brackets).',
    '- Vary shotType and cameraAngle if repeated_framing is flagged.',
    '',
    'Locations:',
    locLines,
    '',
    'Flagged Clips:',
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
  const sentenceStartByScene = new Map<number, number>();
  let currentSentenceStart = plannedScenes[0].index;
  for (let i = 0; i < plannedScenes.length; i++) {
    const sc = plannedScenes[i];
    if (i > 0) {
      const prevLine = (plannedScenes[i - 1].narratorLine || '').trim();
      if (/[.!?]["'”’)\]]*$/.test(prevLine)) {
        currentSentenceStart = sc.index;
      }
    }
    sentenceStartByScene.set(sc.index, currentSentenceStart);
  }

  const locations = bible.locations.map((loc, idx) => {
    if (bible.locations.length === 1) {
      return { ...loc, firstSceneIndex: 1 };
    }
    if (!loc.firstSceneIndex || loc.firstSceneIndex <= 1) return loc;
    const snapped = sentenceStartByScene.get(loc.firstSceneIndex) ?? loc.firstSceneIndex;
    const finalIdx = idx === 0 && snapped === 1 ? 1 : snapped;
    return finalIdx !== loc.firstSceneIndex ? { ...loc, firstSceneIndex: finalIdx } : loc;
  });

  const cast = bible.cast.map((member) => {
    if (!member.firstSceneIndex || member.firstSceneIndex <= 1) return member;
    const snapped = sentenceStartByScene.get(member.firstSceneIndex) ?? member.firstSceneIndex;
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

  onStatusMessage?.(`Splitting script into phrase-safe ${clipSec}s video clips...`);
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
      `Resuming from saved Story Bible (${completedScenes.length}/${plan.plannedScenes.length} clips done)...`
    );
  } else {
    if (existingCkpt) clearGroundedCheckpoint(checkpointKey);
    onStatusMessage?.('Building Video Story Bible...');
    const rawBible = await executeGeminiSchemaCall<RawBible>({
      apiKey,
      prompt: buildCompactBiblePrompt(req, plan.plannedScenes, plan.authorNotes),
      modelQuality: req.modelQuality,
      responseSchema: COMPACT_BIBLE_SCHEMA,
      temperature: 0.25,
      thinkingLevel: 'low',
      errorContext: 'Building Video Story Bible',
      userSignal,
      onStatusMessage,
    });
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
    const priorEndingSummary = lastCompleted?.beats?.[0]
      ? `Scene ${lastCompleted.index} ended on ${lastCompleted.beats[0].shotType} (${lastCompleted.beats[0].cameraAngle}) at ${lastCompleted.beats[0].locationId || 'setting'}.`
      : undefined;

    onStatusMessage?.(`Writing Google Flow video prompts (Clips ${startNum}-${endNum})...`);
    const rawBatch = await executeGeminiSchemaCall<RawVideoBatch>({
      apiKey,
      prompt: buildVideoBatchPrompt({
        batchScenes: batch,
        allPlannedScenes: plan.plannedScenes,
        bible,
        styleProfile,
        aspectFlag,
        clipSec,
        includeVoiceover,
        priorEndingSummary,
      }),
      modelQuality: req.modelQuality,
      responseSchema: VIDEO_BATCH_SCHEMA,
      temperature: 0.3,
      thinkingLevel: 'low',
      errorContext: `Writing Video Clips ${startNum}-${endNum}`,
      userSignal,
      onStatusMessage,
    });

    const polishedBatch = validateAndPolishVideoScenes(
      Array.isArray(rawBatch?.scenes) ? rawBatch.scenes : [],
      batch,
      bible,
      styleProfile,
      aspectFlag,
      clipSec,
      includeVoiceover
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
        stageLabel: `Wrote Clips ${startNum}-${endNum}`,
      })
    );
  }

  // Offline continuity check + optional single targeted polish pass when Low-Call Mode is OFF
  let finalScenes = [...completedScenes].sort((a, b) => a.index - b.index);
  let detectedIssues = findVideoContinuityIssues(finalScenes, bible);

  if (detectedIssues.length > 0 && !req.quotaSaverMode) {
    try {
      await paceGeminiStep({ apiKey, userSignal, onStatusMessage });
      onStatusMessage?.(`Polishing ${detectedIssues.length} flagged video clip(s)...`);
      const rawPolish = await executeGeminiSchemaCall<RawVideoBatch>({
        apiKey,
        prompt: buildVideoPolishPrompt(
          detectedIssues,
          finalScenes,
          bible,
          styleProfile,
          aspectFlag,
          clipSec
        ),
        modelQuality: req.modelQuality,
        responseSchema: VIDEO_BATCH_SCHEMA,
        temperature: 0.25,
        thinkingLevel: 'low',
        errorContext: 'Polishing Flagged Video Clips',
        userSignal,
        onStatusMessage,
      });

      const polishItems = Array.isArray(rawPolish?.scenes) ? rawPolish.scenes : [];
      if (polishItems.length > 0) {
        const polishSceneIdxSet = new Set(polishItems.map((p) => p.sceneIndex).filter(Boolean));
        const plannedToPolish = plan.plannedScenes.filter((s) => polishSceneIdxSet.has(s.index));
        const repolished = validateAndPolishVideoScenes(
          polishItems,
          plannedToPolish,
          bible,
          styleProfile,
          aspectFlag,
          clipSec,
          includeVoiceover
        );
        const byIndex = new Map(repolished.map((s) => [s.index, s]));
        finalScenes = finalScenes.map((s) => byIndex.get(s.index) || s);
        detectedIssues = findVideoContinuityIssues(finalScenes, bible);
      }
    } catch (err) {
      if (userSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      console.warn('Video polish pass skipped after error:', err);
    }
  }

  finalScenes = stampVideoIssues(finalScenes, detectedIssues);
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
