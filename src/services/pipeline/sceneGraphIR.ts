import { z } from 'zod';
import {
  Beat,
  BeatViewMode,
  Scene,
  StoryBible,
  StoryBibleCastMember,
  StoryBibleLocation,
  StoryBibleProp,
} from '../../types';
import { inferLocationType, isSentenceBrokenOrCutoff } from './lockSanitizers';

export interface SceneGraphSubjectNode {
  castId: string;
  pose: string;
  gaze: string;
  wearingPropIds?: string[];
  holdingPropIds?: string[];
}

export interface SceneGraphPropNode {
  propId: string;
  placement: string;
  state?: string;
}

export interface BeatSceneGraphIR {
  sceneIndex: number;
  beatIndex: number;
  setting: {
    locationId: string;
    zone: BeatViewMode;
    lightMood: string;
  };
  camera: {
    shotType: string;
    cameraAngle:
      | 'eye-level'
      | 'low-angle'
      | 'high-angle'
      | 'overhead'
      | 'dutch-angle'
      | 'over-the-shoulder';
    framingTarget?: string;
  };
  subjects: SceneGraphSubjectNode[];
  props: SceneGraphPropNode[];
  environmentAction: string;
}

export interface CastStateSnapshot {
  castId: string;
  locationId?: string;
  zone?: 'interior' | 'exterior';
  wearingPropIds: string[];
  holdingPropIds: string[];
}

export interface CumulativeStateLedger {
  lastSceneIndex: number;
  currentLocationId?: string;
  currentZone?: 'interior' | 'exterior';
  currentLight?: string;
  castStates: CastStateSnapshot[];
}

export interface IRInvariantViolation {
  code:
    | 'invalid_location_id'
    | 'invalid_cast_id'
    | 'invalid_prop_id'
    | 'inanimate_ots_angle'
    | 'exterior_indoor_light'
    | 'missing_suited_prop'
    | 'impossible_ecu_framing'
    | 'fragment_environment_action';
  sceneIndex: number;
  beatIndex: number;
  message: string;
}

export const BeatSceneGraphIRSchema = z.object({
  sceneIndex: z.number().int().positive(),
  beatIndex: z.number().int().positive(),
  setting: z.object({
    locationId: z.string().min(1),
    zone: z.enum(['interior', 'exterior', 'detail']),
    lightMood: z.string().min(1),
  }),
  camera: z.object({
    shotType: z.string().min(1),
    cameraAngle: z.enum([
      'eye-level',
      'low-angle',
      'high-angle',
      'overhead',
      'dutch-angle',
      'over-the-shoulder',
    ]),
    framingTarget: z.string().optional(),
  }),
  subjects: z.array(
    z.object({
      castId: z.string().min(1),
      pose: z.string().min(1),
      gaze: z.string().min(1),
      wearingPropIds: z.array(z.string()).optional(),
      holdingPropIds: z.array(z.string()).optional(),
    })
  ),
  props: z.array(
    z.object({
      propId: z.string().min(1),
      placement: z.string().min(1),
      state: z.string().optional(),
    })
  ),
  environmentAction: z.string().min(1),
});

export const SCENE_GRAPH_IR_JSON_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    sceneIndex: { type: 'INTEGER' },
    beatIndex: { type: 'INTEGER' },
    setting: {
      type: 'OBJECT',
      properties: {
        locationId: { type: 'STRING' },
        zone: { type: 'STRING', enum: ['interior', 'exterior', 'detail'] },
        lightMood: { type: 'STRING' },
      },
      required: ['locationId', 'zone', 'lightMood'],
    },
    camera: {
      type: 'OBJECT',
      properties: {
        shotType: { type: 'STRING' },
        cameraAngle: {
          type: 'STRING',
          enum: [
            'eye-level',
            'low-angle',
            'high-angle',
            'overhead',
            'dutch-angle',
            'over-the-shoulder',
          ],
        },
        framingTarget: { type: 'STRING' },
      },
      required: ['shotType', 'cameraAngle'],
    },
    subjects: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          castId: { type: 'STRING' },
          pose: { type: 'STRING' },
          gaze: { type: 'STRING' },
          wearingPropIds: { type: 'ARRAY', items: { type: 'STRING' } },
          holdingPropIds: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['castId', 'pose', 'gaze'],
      },
    },
    props: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          propId: { type: 'STRING' },
          placement: { type: 'STRING' },
          state: { type: 'STRING' },
        },
        required: ['propId', 'placement'],
      },
    },
    environmentAction: { type: 'STRING' },
  },
  required: [
    'sceneIndex',
    'beatIndex',
    'setting',
    'camera',
    'subjects',
    'props',
    'environmentAction',
  ],
};

const SUIT_PROP_RE = /\b(?:suit|glider\s+suit|spacesuit|diving\s+suit|flight\s+suit|exosuit)\b/i;

function escapeIrRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findDeclaredSuitProp(bible: StoryBible): StoryBibleProp | undefined {
  return (bible.props || []).find((p) => SUIT_PROP_RE.test(p.name));
}

function normalizeCameraAngle(
  rawAngle?: string
): BeatSceneGraphIR['camera']['cameraAngle'] {
  const low = (rawAngle || '').toLowerCase().trim();
  if (low === 'low-angle') return 'low-angle';
  if (low === 'high-angle') return 'high-angle';
  if (low === 'overhead' || low === 'top-down' || low === "bird's-eye") return 'overhead';
  if (low === 'dutch-angle') return 'dutch-angle';
  if (low === 'over-the-shoulder') return 'over-the-shoulder';
  return 'eye-level';
}

function normalizeVerbatimIdentityBlock(member: StoryBibleCastMember, zone: BeatViewMode): string {
  const raw =
    (zone === 'exterior' ? member.exteriorLock : zone === 'interior' ? member.interiorLock : member.detailLock) ||
    member.shortLock ||
    member.visualLock ||
    '';
  return raw.replace(/[.]+$/, '').replace(/\s+/g, ' ').trim();
}

function selectImmutableLocationLock(loc: StoryBibleLocation, zone: BeatViewMode): string {
  const raw =
    (zone === 'exterior'
      ? loc.exteriorLock || loc.visualLock
      : zone === 'interior'
        ? loc.interiorLock || loc.visualLock
        : loc.detailLock && loc.detailLock.trim().split(/\s+/).length >= 3
          ? loc.detailLock
          : loc.interiorLock || loc.exteriorLock || loc.visualLock) || '';
  return raw.replace(/[.]+$/, '').replace(/\s+/g, ' ').trim();
}

function selectImmutablePropLock(prop: StoryBibleProp, state?: string): string {
  if (state && prop.stateVariants && prop.stateVariants.length > 0) {
    const target = state.trim().toLowerCase();
    const matched = prop.stateVariants.find((v) => v.state.trim().toLowerCase() === target);
    if (matched?.lock) {
      return matched.lock.replace(/[.]+$/, '').replace(/\s+/g, ' ').trim();
    }
  }
  const raw = prop.shortLock || prop.detailLock || prop.exteriorLock || prop.interiorLock || '';
  return raw.replace(/[.]+$/, '').replace(/\s+/g, ' ').trim();
}

/**
 * Builds a compact StoryEngine-style Cumulative State Ledger from completed scenes.
 * Passed between micro-batches (0 extra API calls) so downstream scenes preserve
 * location, zone, lighting, and active suit/prop continuity.
 */
export function buildCumulativeStateLedger(
  completedScenes: Scene[],
  bible: StoryBible
): CumulativeStateLedger {
  const locById = new Map((bible.locations || []).map((l) => [l.id, l]));
  const castStateMap = new Map<string, CastStateSnapshot>();
  const suitProp = findDeclaredSuitProp(bible);

  let lastSceneIndex = 0;
  let currentLocationId: string | undefined;
  let currentZone: 'interior' | 'exterior' | undefined;
  let currentLight: string | undefined;

  for (const sc of completedScenes) {
    lastSceneIndex = sc.index;
    const wbEntries = (bible.whereabouts || []).filter((w) => w.sceneIndex === sc.index);
    for (const wb of wbEntries) {
      if (!wb.castId) continue;
      const existing = castStateMap.get(wb.castId) || {
        castId: wb.castId,
        wearingPropIds: [],
        holdingPropIds: [],
      };
      existing.locationId = wb.locationId || existing.locationId;
      existing.zone =
        wb.insideOutside === 'outside'
          ? 'exterior'
          : wb.insideOutside === 'inside'
            ? 'interior'
            : existing.zone;
      if (wb.suited === 'suited' && suitProp && !existing.wearingPropIds.includes(suitProp.id)) {
        existing.wearingPropIds = [...existing.wearingPropIds, suitProp.id];
      } else if (wb.suited === 'unsuited' && suitProp) {
        existing.wearingPropIds = existing.wearingPropIds.filter((id) => id !== suitProp.id);
      }
      castStateMap.set(wb.castId, existing);
    }

    for (const beat of sc.beats || []) {
      if (beat.locationId && locById.has(beat.locationId)) {
        currentLocationId = beat.locationId;
        if (beat.view === 'exterior' || beat.view === 'interior') {
          currentZone = beat.view;
        } else {
          currentZone = inferLocationType(locById.get(beat.locationId)!, bible);
        }
      }
      if (beat.lighting) currentLight = beat.lighting;

      for (const cid of beat.castIds || []) {
        const existing = castStateMap.get(cid) || {
          castId: cid,
          wearingPropIds: [],
          holdingPropIds: [],
        };
        if (beat.locationId) existing.locationId = beat.locationId;
        if (beat.view === 'exterior' || beat.view === 'interior') {
          existing.zone = beat.view;
        }
        const promptText = beat.imagePrompt || '';
        const visibleProps = (beat.visibleIds || []).filter((id) =>
          (bible.props || []).some((p) => p.id === id)
        );
        if (suitProp && SUIT_PROP_RE.test(promptText) && !existing.wearingPropIds.includes(suitProp.id)) {
          existing.wearingPropIds = [...existing.wearingPropIds, suitProp.id];
        }
        if (visibleProps.length > 0) {
          existing.holdingPropIds = visibleProps.slice(0, 3);
        }
        castStateMap.set(cid, existing);
      }
    }
  }

  return {
    lastSceneIndex,
    currentLocationId,
    currentZone,
    currentLight,
    castStates: Array.from(castStateMap.values()),
  };
}

/**
 * Formats the Cumulative State Ledger as a tight 4-6 line JSON snapshot
 * injected into the next batch prompt (0 extra API calls).
 */
export function formatStateLedgerForPrompt(
  ledger: CumulativeStateLedger | undefined,
  bible: StoryBible
): string {
  if (!ledger || ledger.lastSceneIndex <= 0) return '';
  const locName = ledger.currentLocationId
    ? bible.locations.find((l) => l.id === ledger.currentLocationId)?.name
    : undefined;
  const castLines = ledger.castStates.slice(0, 4).map((cs) => {
    const cName = bible.cast.find((c) => c.id === cs.castId)?.name || cs.castId;
    const wearing = cs.wearingPropIds
      .map((id) => bible.props?.find((p) => p.id === id)?.name || id)
      .join(', ');
    const holding = cs.holdingPropIds
      .map((id) => bible.props?.find((p) => p.id === id)?.name || id)
      .join(', ');
    return `{cast:"${cName}", zone:"${cs.zone || 'unknown'}"${wearing ? `, wearing:[${wearing}]` : ''}${holding ? `, props:[${holding}]` : ''}}`;
  });
  return [
    `STATE LEDGER AFTER SCENE ${ledger.lastSceneIndex} (carry forward unless narration explicitly changes state):`,
    `- location: "${locName || ledger.currentLocationId || 'unknown'}" (${ledger.currentZone || 'unknown'}), light: "${ledger.currentLight || 'natural'}"`,
    ...(castLines.length > 0 ? [`- castStates: ${castLines.join('; ')}`] : []),
  ].join('\n');
}

/**
 * Hard DSPy.Assert-style deterministic invariant checker over a typed Scene-Graph IR.
 * Operates strictly on structured IR nodes to eliminate English regex false positives.
 */
export function assertSceneGraphIRInvariants(
  ir: BeatSceneGraphIR,
  bible: StoryBible,
  stateLedger?: CumulativeStateLedger
): IRInvariantViolation[] {
  const violations: IRInvariantViolation[] = [];
  const locIds = new Set((bible.locations || []).map((l) => l.id));
  const castIds = new Set((bible.cast || []).map((c) => c.id));
  const propIds = new Set((bible.props || []).map((p) => p.id));

  if (!locIds.has(ir.setting.locationId)) {
    violations.push({
      code: 'invalid_location_id',
      sceneIndex: ir.sceneIndex,
      beatIndex: ir.beatIndex,
      message: `Unknown locationId "${ir.setting.locationId}"`,
    });
  }

  for (const subj of ir.subjects) {
    if (!castIds.has(subj.castId)) {
      violations.push({
        code: 'invalid_cast_id',
        sceneIndex: ir.sceneIndex,
        beatIndex: ir.beatIndex,
        message: `Unknown castId "${subj.castId}"`,
      });
    }
    for (const pid of [...(subj.wearingPropIds || []), ...(subj.holdingPropIds || [])]) {
      if (!propIds.has(pid)) {
        violations.push({
          code: 'invalid_prop_id',
          sceneIndex: ir.sceneIndex,
          beatIndex: ir.beatIndex,
          message: `Unknown subject propId "${pid}"`,
        });
      }
    }
  }

  for (const prop of ir.props) {
    if (!propIds.has(prop.propId)) {
      violations.push({
        code: 'invalid_prop_id',
        sceneIndex: ir.sceneIndex,
        beatIndex: ir.beatIndex,
        message: `Unknown propId "${prop.propId}"`,
      });
    }
  }

  if (ir.subjects.length === 0 && ir.camera.cameraAngle === 'over-the-shoulder') {
    violations.push({
      code: 'inanimate_ots_angle',
      sceneIndex: ir.sceneIndex,
      beatIndex: ir.beatIndex,
      message: 'over-the-shoulder camera angle requires at least one visible subject',
    });
  }

  if (ir.setting.zone === 'exterior' && /\bindoor\s+light(?:ing)?\b/i.test(ir.setting.lightMood)) {
    violations.push({
      code: 'exterior_indoor_light',
      sceneIndex: ir.sceneIndex,
      beatIndex: ir.beatIndex,
      message: 'Exterior zone cannot use indoor light',
    });
  }

  const suitProp = findDeclaredSuitProp(bible);
  if (suitProp && ir.subjects.length > 0) {
    for (const subj of ir.subjects) {
      const wb = (bible.whereabouts || []).find(
        (w) => w.sceneIndex === ir.sceneIndex && w.castId === subj.castId
      );
      const ledgerSuit = stateLedger?.castStates
        .find((c) => c.castId === subj.castId)
        ?.wearingPropIds.includes(suitProp.id);
      const mustWearSuit = wb?.suited === 'suited' || (wb?.suited !== 'unsuited' && ledgerSuit);
      const isWearingSuit = (subj.wearingPropIds || []).includes(suitProp.id);
      if (mustWearSuit && !isWearingSuit) {
        violations.push({
          code: 'missing_suited_prop',
          sceneIndex: ir.sceneIndex,
          beatIndex: ir.beatIndex,
          message: `Cast "${subj.castId}" must wear "${suitProp.id}" per state ledger / whereabouts`,
        });
      }
    }
  }

  if (/^Extreme Close-Up$/i.test(ir.camera.shotType)) {
    const combinedText = [
      ir.environmentAction,
      ...ir.subjects.map((s) => `${s.pose} ${s.gaze}`),
    ].join(' ');
    const fullBodyConflict =
      /\b(?:stands?|standing|walks?|walking)\b/i.test(combinedText) &&
      /\b(?:feet|shoes|loafers|boots|floor|aisle)\b/i.test(combinedText) &&
      /\b(?:chest|shirt|book|waist|shoulders|head|jacket|coat|tunic)\b/i.test(combinedText);
    if (fullBodyConflict) {
      violations.push({
        code: 'impossible_ecu_framing',
        sceneIndex: ir.sceneIndex,
        beatIndex: ir.beatIndex,
        message: 'Extreme Close-Up cannot frame both feet/floor and chest/head',
      });
    }
  }

  if (isSentenceBrokenOrCutoff(ir.environmentAction)) {
    violations.push({
      code: 'fragment_environment_action',
      sceneIndex: ir.sceneIndex,
      beatIndex: ir.beatIndex,
      message: `Environment action looks truncated or malformed: "${ir.environmentAction}"`,
    });
  }

  return violations;
}

/**
 * Deterministically repairs structural IR invariant violations (0 API calls).
 */
export function applyIRInvariantAutoRepair(
  ir: BeatSceneGraphIR,
  bible: StoryBible,
  stateLedger?: CumulativeStateLedger
): BeatSceneGraphIR {
  const validLocIds = new Set((bible.locations || []).map((l) => l.id));
  const validCastIds = new Set((bible.cast || []).map((c) => c.id));
  const validPropIds = new Set((bible.props || []).map((p) => p.id));
  const suitProp = findDeclaredSuitProp(bible);

  const fallbackLocId =
    (stateLedger?.currentLocationId && validLocIds.has(stateLedger.currentLocationId)
      ? stateLedger.currentLocationId
      : bible.locations[0]?.id) || ir.setting.locationId;

  const nextLocationId = validLocIds.has(ir.setting.locationId)
    ? ir.setting.locationId
    : fallbackLocId;
  const nextLightMood =
    ir.setting.zone === 'exterior' && /\bindoor\s+light(?:ing)?\b/i.test(ir.setting.lightMood)
      ? ir.setting.lightMood.replace(/\bindoor\s+light(?:ing)?\b/gi, 'outdoor daylight')
      : ir.setting.lightMood;

  const nextSubjects = ir.subjects
    .filter((s) => validCastIds.has(s.castId))
    .map((s) => {
      let wearing = (s.wearingPropIds || []).filter((id) => validPropIds.has(id));
      const holding = (s.holdingPropIds || []).filter((id) => validPropIds.has(id));
      if (suitProp) {
        const wb = (bible.whereabouts || []).find(
          (w) => w.sceneIndex === ir.sceneIndex && w.castId === s.castId
        );
        const ledgerSuit = stateLedger?.castStates
          .find((c) => c.castId === s.castId)
          ?.wearingPropIds.includes(suitProp.id);
        const mustWearSuit = wb?.suited === 'suited' || (wb?.suited !== 'unsuited' && ledgerSuit);
        if (mustWearSuit && !wearing.includes(suitProp.id)) {
          wearing = [...wearing, suitProp.id];
        }
      }
      return {
        ...s,
        ...(wearing.length > 0 ? { wearingPropIds: wearing } : {}),
        ...(holding.length > 0 ? { holdingPropIds: holding } : {}),
      };
    });

  const nextProps = ir.props.filter((p) => validPropIds.has(p.propId));

  let nextAngle = ir.camera.cameraAngle;
  if (nextSubjects.length === 0 && nextAngle === 'over-the-shoulder') {
    nextAngle = /\blooking\s+down\b/i.test(ir.environmentAction) ? 'high-angle' : 'eye-level';
  }

  let nextShotType = ir.camera.shotType;
  if (/^Extreme Close-Up$/i.test(nextShotType)) {
    const combinedText = [
      ir.environmentAction,
      ...nextSubjects.map((s) => `${s.pose} ${s.gaze}`),
    ].join(' ');
    const fullBodyConflict =
      /\b(?:stands?|standing|walks?|walking)\b/i.test(combinedText) &&
      /\b(?:feet|shoes|loafers|boots|floor|aisle)\b/i.test(combinedText) &&
      /\b(?:chest|shirt|book|waist|shoulders|head|jacket|coat|tunic)\b/i.test(combinedText);
    if (fullBodyConflict) {
      nextShotType = 'Medium Shot';
    }
  }

  const nextEnvAction = ir.environmentAction
    .replace(/\b(focusing\s+on|gazing\s+at|watching|toward|towards)\s+The\s+([a-z])/g, '$1 the $2')
    .replace(/,\s*$/, '.')
    .trim();

  return {
    ...ir,
    setting: {
      ...ir.setting,
      locationId: nextLocationId,
      lightMood: nextLightMood,
    },
    camera: {
      ...ir.camera,
      shotType: nextShotType,
      cameraAngle: nextAngle,
    },
    subjects: nextSubjects,
    props: nextProps,
    environmentAction: nextEnvAction,
  };
}

/**
 * 100% Deterministic Scene-Graph IR -> Final Text-to-Image Prompt Compiler.
 * Follows Google Imagen / StoryDiffusion ordering:
 *   [Shot, Angle, Header] -> [Front-Loaded Verbatim Identity Block] -> [Pose/Gaze/Props] -> [Env Action] -> [Style Tag x1]
 */
export function compileBeatFromIR(
  ir: BeatSceneGraphIR,
  bible: StoryBible,
  options?: {
    aspectTail?: string;
    stateLedger?: CumulativeStateLedger;
  }
): string {
  const repaired = applyIRInvariantAutoRepair(ir, bible, options?.stateLedger);
  const loc = (bible.locations || []).find((l) => l.id === repaired.setting.locationId);
  const prep =
    repaired.setting.zone === 'exterior'
      ? 'At'
      : repaired.setting.zone === 'interior'
        ? 'Inside'
        : loc && inferLocationType(loc, bible) === 'exterior'
          ? 'At'
          : 'Inside';
  const locName = loc?.name || 'Setting';
  const lightSuffix = repaired.setting.lightMood.trim();
  const header = `${repaired.camera.shotType}, ${repaired.camera.cameraAngle}, ${prep} ${locName}${lightSuffix ? ` under ${lightSuffix}` : ''}`;

  // Front-loaded verbatim identity lock (highest diffusion/DiT attention weight)
  const subjectClauses: string[] = [];
  for (const subj of repaired.subjects) {
    const member = (bible.cast || []).find((c) => c.id === subj.castId);
    if (!member) continue;
    const identityLock = normalizeVerbatimIdentityBlock(member, repaired.setting.zone);
    const wearingLabels = (subj.wearingPropIds || [])
      .map((pid) => (bible.props || []).find((p) => p.id === pid)?.name)
      .filter((n): n is string => Boolean(n));
    const holdingLabels = (subj.holdingPropIds || [])
      .map((pid) => (bible.props || []).find((p) => p.id === pid)?.name)
      .filter((n): n is string => Boolean(n));
    const gearClause = [
      wearingLabels.length > 0 ? `wearing ${wearingLabels.join(' and ')}` : '',
      holdingLabels.length > 0 ? `holding ${holdingLabels.join(' and ')}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    subjectClauses.push(
      `${member.name}${identityLock ? ` (${identityLock})` : ''}, ${subj.pose}, ${subj.gaze}${gearClause ? `, ${gearClause}` : ''}`
    );
  }

  const propClauses: string[] = [];
  const detailEntries: string[] = [];
  for (const propNode of repaired.props) {
    const prop = (bible.props || []).find((p) => p.id === propNode.propId);
    if (!prop) continue;
    propClauses.push(`${prop.name} ${propNode.placement}`);
    const immutableLock = selectImmutablePropLock(prop, propNode.state);
    if (immutableLock) {
      detailEntries.push(`${prop.name}: ${immutableLock}`);
    }
  }
  if (loc) {
    const locLock = selectImmutableLocationLock(loc, repaired.setting.zone);
    if (locLock) detailEntries.push(`${loc.name}: ${locLock}`);
  }

  const bodyParts = [
    ...subjectClauses,
    ...propClauses,
    repaired.environmentAction.replace(/[.]+$/, ''),
  ].filter(Boolean);
  const bodySentence = `${bodyParts.join('. ')}.`;
  const detailsBlock = detailEntries.length > 0 ? ` Details: ${detailEntries.join('. ')}.` : '';
  const styleTag = (bible.styleTag || bible.worldStyle || '').replace(/[.]+$/, '').trim();
  const tail = (options?.aspectTail || 'Vertical 9:16 portrait composition. --ar 9:16').trim();

  return `${header}, ${bodySentence}${detailsBlock}${styleTag ? ` ${styleTag}.` : ''} ${tail}`.trim();
}

/**
 * Deterministically lifts an existing compiled Beat into a strict BeatSceneGraphIR
 * so every Text-to-Image beat can be audited & repaired via typed IR invariants (0 API calls).
 */
export function extractSceneGraphIRFromBeat(
  beat: Beat,
  scene: Scene,
  bible: StoryBible
): BeatSceneGraphIR {
  const prompt = beat.imagePrompt || '';
  const beforeDetails = prompt.split(/\bDetails:\s*/i)[0] || prompt;
  const headerStripped = beforeDetails
    .replace(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
      ''
    )
    .replace(/^(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*/i, '')
    .trim();

  const headerLightMatch = beforeDetails.match(/\bunder\s+([^,]+?),/i);
  const lightMood = (headerLightMatch?.[1] || beat.lighting || 'natural light').trim();
  const locId =
    beat.locationId && bible.locations.some((l) => l.id === beat.locationId)
      ? beat.locationId
      : bible.locations[0]?.id || 'unknown_loc';
  const loc = bible.locations.find((l) => l.id === locId);
  const inferredZone: BeatViewMode =
    /^At\s+/i.test(beforeDetails.replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, ''))
      ? 'exterior'
      : beat.view || (loc ? inferLocationType(loc, bible) : 'interior');

  const suitProp = findDeclaredSuitProp(bible);
  const subjects: SceneGraphSubjectNode[] = (beat.castIds || [])
    .filter((cid) => bible.cast.some((c) => c.id === cid))
    .map((cid) => {
      const wearing: string[] = [];
      if (suitProp && SUIT_PROP_RE.test(beforeDetails)) {
        wearing.push(suitProp.id);
      }
      return {
        castId: cid,
        pose: 'in frame',
        gaze: 'facing forward',
        ...(wearing.length > 0 ? { wearingPropIds: wearing } : {}),
      };
    });

  const props: SceneGraphPropNode[] = (bible.props || [])
    .filter(
      (p) =>
        (beat.visibleIds || []).includes(p.id) ||
        new RegExp(`\\b${escapeIrRegex(p.name)}\\b`, 'i').test(beforeDetails)
    )
    .map((p) => ({
      propId: p.id,
      placement: 'visible in frame',
    }));

  return {
    sceneIndex: scene.index,
    beatIndex: beat.beatIndex,
    setting: {
      locationId: locId,
      zone: inferredZone,
      lightMood,
    },
    camera: {
      shotType: beat.shotType || 'Medium Shot',
      cameraAngle: normalizeCameraAngle(beat.cameraAngle),
    },
    subjects,
    props,
    environmentAction: headerStripped || beat.textSpan || 'Static establishing frame.',
  };
}

/**
 * 0-Call Phase B IR Enforcement Pass over compiled Text-to-Image scenes.
 * Lifts every beat into BeatSceneGraphIR, checks hard typed invariants, repairs violations
 * deterministically, and patches the beat metadata + header (without stripping styleTag).
 */
export function applySceneGraphIRPass(
  scenes: Scene[],
  bible: StoryBible
): {
  scenes: Scene[];
  totalViolationsFound: number;
  totalViolationsRepaired: number;
  finalLedger: CumulativeStateLedger;
} {
  let totalViolationsFound = 0;
  let totalViolationsRepaired = 0;
  const completedSoFar: Scene[] = [];

  const updatedScenes = scenes.map((sc) => {
    const ledger = buildCumulativeStateLedger(completedSoFar, bible);
    const nextBeats = (sc.beats || []).map((beat) => {
      const ir = extractSceneGraphIRFromBeat(beat, sc, bible);
      const violations = assertSceneGraphIRInvariants(ir, bible, ledger);
      if (violations.length === 0) return beat;

      totalViolationsFound += violations.length;
      const repaired = applyIRInvariantAutoRepair(ir, bible, ledger);
      const remaining = assertSceneGraphIRInvariants(repaired, bible, ledger);
      totalViolationsRepaired += Math.max(0, violations.length - remaining.length);

      let nextPrompt = beat.imagePrompt || '';
      if (
        repaired.camera.cameraAngle !== ir.camera.cameraAngle &&
        /\bover-the-shoulder\b/i.test(nextPrompt.slice(0, 80))
      ) {
        nextPrompt = nextPrompt.replace(
          /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)over-the-shoulder(\s*,)/i,
          `$1${repaired.camera.cameraAngle}$2`
        );
      }
      if (repaired.camera.shotType !== ir.camera.shotType) {
        nextPrompt = nextPrompt.replace(
          /^(?:Extreme Close-Up|Close-Up|Medium Shot|Wide Shot|Wide Establishing)\b/i,
          repaired.camera.shotType
        );
      }
      if (repaired.setting.zone === 'exterior') {
        nextPrompt = nextPrompt.replace(
          /(\bAt\s+[^,]+?\s+under\s+[^,]*?)\bindoor\s+light(?:ing)?\b/i,
          '$1outdoor daylight'
        );
      }

      const suitProp = findDeclaredSuitProp(bible);
      let nextVisibleIds = beat.visibleIds ? [...beat.visibleIds] : undefined;
      if (
        suitProp &&
        repaired.subjects.some((s) => (s.wearingPropIds || []).includes(suitProp.id)) &&
        violations.some((v) => v.code === 'missing_suited_prop')
      ) {
        const set = new Set(nextVisibleIds || []);
        set.add(suitProp.id);
        nextVisibleIds = Array.from(set);
      }

      return {
        ...beat,
        locationId: repaired.setting.locationId,
        shotType: repaired.camera.shotType,
        cameraAngle: repaired.camera.cameraAngle,
        ...(nextVisibleIds ? { visibleIds: nextVisibleIds } : {}),
        imagePrompt: nextPrompt,
      };
    });

    const nextScene = { ...sc, beats: nextBeats };
    completedSoFar.push(nextScene);
    return nextScene;
  });

  return {
    scenes: updatedScenes,
    totalViolationsFound,
    totalViolationsRepaired,
    finalLedger: buildCumulativeStateLedger(updatedScenes, bible),
  };
}
