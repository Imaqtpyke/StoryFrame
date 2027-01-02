import { z } from 'zod';

/**
 * Shared 1-call full-story Shot Plan module for both Text-to-Image and Text-to-Video pipelines.
 * Zero legacy dependencies. Keeps total API calls compact (1 Bible + 1 Shot Plan + batched
 * Prompt Writing + 0-1 Judge/Repair).
 */

export type ShotPlanMode = 'image' | 'video';

export interface ShotPlanEntityItem {
  id: string;
  name: string;
  aliases?: string[];
  cue?: string;
}

export interface ShotPlanEntityRegistry {
  cast: ShotPlanEntityItem[];
  locations: ShotPlanEntityItem[];
  props: ShotPlanEntityItem[];
}

export interface ShotPlanBeatInput {
  beatIndex: number;
  sceneIndex: number;
  beatInScene: number;
  narrationSpan: string;
  durationSec?: number;
}

export interface PlannedBeatShot {
  beatIndex: number;
  sceneIndex: number;
  beatInScene: number;
  narrationSpan: string;
  locationId: string | null;
  castIds: string[];
  propIds: string[];
  shotSize: string;
  cameraAngle: string;
  cameraMove?: string | null;
  visualProof: string;
  stateNotes: string | null;
}

export interface StoryShotPlan {
  beats: PlannedBeatShot[];
  diversityAdjustments: string[];
}

/**
 * Flat, minimal Gemini responseSchema for the full-story Shot Plan call.
 * ZERO maxItems / minItems constraints to avoid grammar-state-explosion HTTP 400 errors.
 * Every property is listed in required (nullable where empty).
 */
export const STORY_SHOT_PLAN_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    beats: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          beatIndex: { type: 'integer' },
          sceneIndex: { type: 'integer' },
          beatInScene: { type: 'integer' },
          narrationSpan: { type: 'string' },
          locationId: { type: 'string', nullable: true },
          castIds: { type: 'array', items: { type: 'string' } },
          propIds: { type: 'array', items: { type: 'string' } },
          shotSize: { type: 'string' },
          cameraAngle: { type: 'string' },
          cameraMove: { type: 'string', nullable: true },
          visualProof: { type: 'string' },
          stateNotes: { type: 'string', nullable: true },
        },
        required: [
          'beatIndex',
          'sceneIndex',
          'beatInScene',
          'narrationSpan',
          'locationId',
          'castIds',
          'propIds',
          'shotSize',
          'cameraAngle',
          'cameraMove',
          'visualProof',
          'stateNotes',
        ],
      },
    },
  },
  required: ['beats'],
};

const RawPlannedBeatShotSchema = z.looseObject({
  beatIndex: z.union([z.number(), z.string()]).transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : 0;
  }),
  sceneIndex: z.union([z.number(), z.string()]).transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : 1;
  }),
  beatInScene: z.union([z.number(), z.string()]).transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : 1;
  }),
  narrationSpan: z.string().default(''),
  locationId: z.string().nullable().optional().default(null),
  castIds: z.array(z.string()).optional().default([]),
  propIds: z.array(z.string()).optional().default([]),
  shotSize: z.string().optional().default('Medium'),
  cameraAngle: z.string().optional().default('eye-level'),
  cameraMove: z.string().nullable().optional().default(null),
  visualProof: z.string().optional().default(''),
  stateNotes: z.string().nullable().optional().default(null),
});

const RawStoryShotPlanSchema = z.looseObject({
  beats: z.array(RawPlannedBeatShotSchema),
});

function formatRegistrySection(label: string, items: ShotPlanEntityItem[]): string {
  if (!items || items.length === 0) return `${label}: (none)`;
  const lines = items.map((item) => {
    const aliasText = item.aliases && item.aliases.length > 0 ? ` [aliases: ${item.aliases.join(', ')}]` : '';
    const cueText = item.cue && item.cue.trim() ? ` — ${item.cue.trim()}` : '';
    return `- ${item.id}: ${item.name}${aliasText}${cueText}`;
  });
  return `${label}:\n${lines.join('\n')}`;
}

/**
 * Builds the concise 1-call full-story Shot Plan prompt.
 * Intentionally does NOT dictate JSON key order.
 */
export function buildShotPlanPrompt(params: {
  beats: ShotPlanBeatInput[];
  registry: ShotPlanEntityRegistry;
  mode: ShotPlanMode;
  storyTitle?: string;
}): string {
  const { beats, registry, mode, storyTitle } = params;
  const header = storyTitle ? `Story: ${storyTitle}` : 'Story Shot Plan';
  const modeLine =
    mode === 'video'
      ? 'Mode: Text-to-Video (include one dominant cameraMove per beat, e.g. Static, Slow Push-In, Tracking, Gentle Pan, Crane Down; omit cameraMove only if unnecessary).'
      : 'Mode: Text-to-Image (set cameraMove to null).';

  const beatsText = beats
    .map((b) => {
      const dur = typeof b.durationSec === 'number' && b.durationSec > 0 ? ` (${b.durationSec.toFixed(1)}s)` : '';
      return `[beat ${b.beatIndex} | S${b.sceneIndex}.B${b.beatInScene}${dur}] ${b.narrationSpan}`;
    })
    .join('\n');

  return [
    header,
    modeLine,
    '',
    'Plan one cohesive shot per narration beat using only the registered entity IDs below.',
    'Rules:',
    '- Return one planned entry for every listed beat, keeping beatIndex, sceneIndex, beatInScene, and narrationSpan exact.',
    '- Use exact entity IDs for locationId, castIds, and propIds (null or [] when none apply).',
    '- Location cutaways: treat each scene\'s primary locationId as its default, not a rigid lock. You may make 1–2 beat documentary cutaways to another registered Story Bible location (or exterior cutaway) when a beat\'s narration explicitly shifts subject or action.',
    '- Owner-aware props: only attach character-owned props in propIds on beats where that owner or the scene context actually brings the prop onto screen.',
    '- Vary shotSize (Wide Establishing, Wide, Medium Wide, Medium, Medium Close-Up, Close-Up, Detail Insert, Over-the-Shoulder) and cameraAngle (eye-level, low-angle, high-angle, dutch-angle, overhead, worm-eye) across consecutive beats; avoid starting with a generic Wide Establishing eye-level shot when a stronger visual hook fits.',
    '- Never repeat the same shotSize or cameraAngle 3 times in a row.',
    '- Cold-open visual hook: when beat 1 introduces the headline phenomenon (for example "The Dancing Plague"), stage a high-impact visual hook (such as hundreds of people in motion in a period setting with the main subject highlighted in the foreground) before beat 2 anchors the origin, year, or location.',
    '- visualProof: write one crisp line of concrete visual evidence that proves the narration claim on screen.',
    '- Strict chronological alignment: each beat\'s visualProof and focal detail must depict the specific event in THAT beat\'s narrationSpan in sequence — never reveal a later beat\'s payoff early, and never skip a concrete noun, event, or location transition mentioned in that beat\'s line.',
    '- Distinct visual moments: consecutive beats within the same scene must show genuinely distinct visual moments or focal subjects, not merely a different shot size on the exact same action.',
    '- stateNotes: record temporary active states with explicit end boundaries (for example "exhausted through beat 4; standing again beat 5") so states never bleed into later unrelated beats. Once a street, square, or exterior fills with a dense crowd ("dozens", "hundreds", "packed"), carry that dense background crowd forward in stateNotes across every subsequent scene in that area until the narration explicitly says the crowd disperses, even when the foreground focuses on 1-2 subjects or officials on a stage. Use null when no temporary state is active.',
    '- Natural exterior skies: for exterior scenes, assume real sky and horizon depth matching the locked art style (never flat blank walls or solid-color skies) unless the user explicitly requested a flat/solid-backdrop style.',
    '',
    'Entity Registry:',
    formatRegistrySection('Cast', registry.cast),
    formatRegistrySection('Locations', registry.locations),
    formatRegistrySection('Props', registry.props),
    '',
    'Script Beats:',
    beatsText,
  ].join('\n');
}

function buildEntityLookup(items: ShotPlanEntityItem[]): Map<string, string> {
  const map = new Map<string, string>();
  const register = (key: string | undefined, canonicalId: string) => {
    if (!key) return;
    const norm = key.trim().toLowerCase().replace(/\s+/g, ' ');
    if (norm && !map.has(norm)) {
      map.set(norm, canonicalId);
    }
  };
  for (const item of items || []) {
    const id = item.id.trim();
    if (!id) continue;
    register(id, id);
    register(item.name, id);
    register(item.name.replace(/^(?:the|a|an)\s+/i, ''), id);
    for (const alias of item.aliases || []) {
      register(alias, id);
      register(alias.replace(/^(?:the|a|an)\s+/i, ''), id);
    }
  }
  return map;
}

function resolveEntityId(raw: string | null | undefined, lookup: Map<string, string>): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(?:none|null|n\/a|-)$/i.test(trimmed)) return null;
  const norm = trimmed.toLowerCase().replace(/\s+/g, ' ');
  return (
    lookup.get(norm) ||
    lookup.get(norm.replace(/^(?:the|a|an)\s+/i, '')) ||
    null
  );
}

/**
 * Validates raw JSON from the Shot Plan call with Zod and deterministically resolves
 * aliases / casing in locationId, castIds, and propIds back to canonical registry IDs.
 */
export function parseAndValidateShotPlan(
  rawPayload: unknown,
  registry: ShotPlanEntityRegistry,
  mode: ShotPlanMode
): StoryShotPlan {
  const parsed = RawStoryShotPlanSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.length ? first.path.join('.') : 'root';
    throw new Error(`Malformed Shot Plan payload at "${path}": ${first?.message || 'invalid structure'}`);
  }

  const castLookup = buildEntityLookup(registry.cast);
  const locationLookup = buildEntityLookup(registry.locations);
  const propLookup = buildEntityLookup(registry.props);

  const beats: PlannedBeatShot[] = parsed.data.beats.map((b) => {
    const castIds: string[] = [];
    for (const rawId of b.castIds) {
      const resolved = resolveEntityId(rawId, castLookup);
      if (resolved && !castIds.includes(resolved)) castIds.push(resolved);
    }
    const propIds: string[] = [];
    for (const rawId of b.propIds) {
      const resolved = resolveEntityId(rawId, propLookup);
      if (resolved && !propIds.includes(resolved)) propIds.push(resolved);
    }

    const cleanShotSize = b.shotSize.trim() || 'Medium';
    const cleanAngle = b.cameraAngle.trim() || 'eye-level';
    const cleanMove =
      mode === 'video'
        ? (b.cameraMove && b.cameraMove.trim() ? b.cameraMove.trim() : 'Static')
        : null;
    const cleanProof = b.visualProof.trim() || b.narrationSpan.trim();
    const cleanStateNotes =
      b.stateNotes && b.stateNotes.trim() && !/^(?:none|null|n\/a)$/i.test(b.stateNotes.trim())
        ? b.stateNotes.trim()
        : null;

    return {
      beatIndex: b.beatIndex,
      sceneIndex: b.sceneIndex,
      beatInScene: b.beatInScene,
      narrationSpan: b.narrationSpan.trim(),
      locationId: resolveEntityId(b.locationId, locationLookup),
      castIds,
      propIds,
      shotSize: cleanShotSize,
      cameraAngle: cleanAngle,
      cameraMove: cleanMove,
      visualProof: cleanProof,
      stateNotes: cleanStateNotes,
    };
  });

  return {
    beats,
    diversityAdjustments: [],
  };
}

const SHOT_SIZE_ROTATION = [
  'Medium Close-Up',
  'Close-Up',
  'Medium',
  'Detail Insert',
  'Medium Wide',
  'Over-the-Shoulder',
  'Wide',
];

const CAMERA_ANGLE_ROTATION = [
  'low-angle',
  'eye-level',
  'high-angle',
  'overhead',
  'dutch-angle',
];

function isSameShotValue(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function pickNextValue(current: string, previous: string | undefined, palette: string[]): string {
  for (const candidate of palette) {
    if (!isSameShotValue(candidate, current) && (!previous || !isSameShotValue(candidate, previous))) {
      return candidate;
    }
  }
  return palette[0];
}

/**
 * Deterministic diversity pass:
 * 1. Prevents opening "Wide Establishing" + "eye-level" monotony when beats >= 2.
 * 2. Breaks any run of 3+ consecutive identical shotSize or cameraAngle values.
 * 3. Records each change in `diversityAdjustments` for diagnostics and tests.
 */
export function enforceShotPlanDiversity(plan: StoryShotPlan): StoryShotPlan {
  const adjustments = [...(plan.diversityAdjustments || [])];
  const beats: PlannedBeatShot[] = plan.beats.map((b) => ({
    ...b,
    castIds: [...b.castIds],
    propIds: [...b.propIds],
  }));

  if (beats.length === 0) {
    return { beats, diversityAdjustments: adjustments };
  }

  // 1. Break flat opening hook monotony (Wide Establishing + eye-level)
  const first = beats[0];
  const isWideEstablishing = /\bwide\s+establishing\b/i.test(first.shotSize);
  const isEyeLevel = /\beye[\s-]*level\b/i.test(first.cameraAngle);
  if (beats.length >= 2 && isWideEstablishing && isEyeLevel) {
    const hasSubjectOrProp = first.castIds.length > 0 || first.propIds.length > 0;
    const newSize = hasSubjectOrProp ? 'Medium Close-Up' : 'Wide';
    const newAngle = 'low-angle';
    adjustments.push(
      `beat ${first.beatIndex}: opening ${first.shotSize} / ${first.cameraAngle} -> ${newSize} / ${newAngle}`
    );
    first.shotSize = newSize;
    first.cameraAngle = newAngle;
  }

  // 2. Break 3+ consecutive identical shotSize or cameraAngle (across scene boundaries too)
  let eyeLevelAltToggle = 0;
  for (let i = 2; i < beats.length; i++) {
    const b0 = beats[i - 2];
    const b1 = beats[i - 1];
    const b2 = beats[i];

    if (isSameShotValue(b0.shotSize, b1.shotSize) && isSameShotValue(b1.shotSize, b2.shotSize)) {
      const nextBeat = beats[i + 1];
      const replacement = pickNextValue(b2.shotSize, nextBeat?.shotSize, SHOT_SIZE_ROTATION);
      adjustments.push(`beat ${b2.beatIndex}: shotSize run "${b2.shotSize}" -> "${replacement}"`);
      b2.shotSize = replacement;
    }

    if (isSameShotValue(b0.cameraAngle, b1.cameraAngle) && isSameShotValue(b1.cameraAngle, b2.cameraAngle)) {
      const nextBeat = beats[i + 1];
      let replacement: string;
      if (/\beye[\s-]*level\b/i.test(b2.cameraAngle)) {
        const primary = eyeLevelAltToggle % 2 === 0 ? 'low-angle' : 'high-angle';
        const fallback = primary === 'low-angle' ? 'high-angle' : 'low-angle';
        replacement = nextBeat && isSameShotValue(primary, nextBeat.cameraAngle) ? fallback : primary;
        eyeLevelAltToggle++;
      } else {
        replacement = pickNextValue(b2.cameraAngle, nextBeat?.cameraAngle, CAMERA_ANGLE_ROTATION);
      }
      adjustments.push(`beat ${b2.beatIndex}: cameraAngle run "${b2.cameraAngle}" -> "${replacement}"`);
      b2.cameraAngle = replacement;
    }
  }

  return {
    beats,
    diversityAdjustments: adjustments,
  };
}

function normalizePlannedAngleDisplay(raw: string): string {
  const low = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^low[\s-]*angle$/.test(low)) return 'Low-Angle';
  if (/^high[\s-]*angle$/.test(low)) return 'High-Angle';
  if (/^overhead$/.test(low)) return 'Overhead';
  if (/^dutch[\s-]*angle$/.test(low)) return 'Dutch Angle';
  if (/^over[\s-]*the[\s-]*shoulder$/.test(low)) return 'Over-the-Shoulder';
  if (/^worm'?s?[\s-]*eye$/.test(low)) return "Worm's-Eye";
  return 'Eye-Level';
}

/**
 * If the model drifted back to "eye-level" on a beat whose Stage 2 Shot Plan
 * explicitly assigned a non-Eye-Level angle, sync both the opening prompt
 * phrase and cameraAngle metadata back to the planned angle.
 */
export function syncEyeLevelOpeningToPlannedAngle(
  prompt: string,
  actualAngle: string,
  plannedAngle?: string
): { prompt: string; cameraAngle: string } {
  const isActualEyeLevel = !actualAngle || /^eye[\s-]*level$/i.test(actualAngle.trim());
  const isPlannedEyeLevel = !plannedAngle || /^eye[\s-]*level$/i.test(plannedAngle.trim());
  if (!isActualEyeLevel || isPlannedEyeLevel) {
    return { prompt, cameraAngle: actualAngle };
  }
  const displayAngle = normalizePlannedAngleDisplay(plannedAngle!);
  if (displayAngle === 'Eye-Level') {
    return { prompt, cameraAngle: actualAngle };
  }
  const inlineAngle = displayAngle.toLowerCase();
  const lead = prompt.slice(0, 72);
  const eyeRe = /\beye[\s-]*level\b/i;
  let updatedPrompt = prompt;
  if (eyeRe.test(lead)) {
    const replacedLead = lead.replace(eyeRe, (m) =>
      m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? displayAngle : inlineAngle
    );
    updatedPrompt = replacedLead + prompt.slice(72);
  } else {
    const shotLeadRe = /^((?:extreme\s+wide|wide\s+establishing|medium\s+wide|medium\s+close[\s-]*up|extreme\s+close[\s-]*up|close[\s-]*up|wide|medium|macro|insert|detail)(?:\s+shot)?)\s+(of\b)/i;
    if (shotLeadRe.test(prompt)) {
      updatedPrompt = prompt.replace(shotLeadRe, `$1 ${inlineAngle} $2`);
    }
  }
  return { prompt: updatedPrompt, cameraAngle: displayAngle };
}

function matchMentionedIds(text: string, items: ShotPlanEntityItem[]): string[] {
  const low = (text || '').toLowerCase();
  const matched: string[] = [];
  for (const item of items || []) {
    const candidates = [item.name, ...(item.aliases || [])]
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 3);
    if (candidates.some((name) => low.includes(name))) {
      if (!matched.includes(item.id)) matched.push(item.id);
    }
  }
  return matched;
}

const FALLBACK_CAMERA_MOVES = ['Slow Push-In', 'Gentle Pan', 'Tracking', 'Static', 'Slow Pull-Back'];

/**
 * Clean deterministic fallback Shot Plan used when offline or when unit tests
 * do not mock the Shot Plan Gemini call.
 */
export function buildFallbackShotPlan(
  beats: ShotPlanBeatInput[],
  registry: ShotPlanEntityRegistry,
  mode: ShotPlanMode
): StoryShotPlan {
  const defaultLocationId = registry.locations[0]?.id ?? null;
  let lastLocationId = defaultLocationId;

  const planned: PlannedBeatShot[] = beats.map((beat, idx) => {
    const matchedLocations = matchMentionedIds(beat.narrationSpan, registry.locations);
    const locationId = matchedLocations[0] ?? lastLocationId;
    if (matchedLocations[0]) lastLocationId = matchedLocations[0];

    const castIds = matchMentionedIds(beat.narrationSpan, registry.cast);
    const propIds = matchMentionedIds(beat.narrationSpan, registry.props);

    const shotSize = SHOT_SIZE_ROTATION[idx % SHOT_SIZE_ROTATION.length];
    const cameraAngle = CAMERA_ANGLE_ROTATION[idx % CAMERA_ANGLE_ROTATION.length];
    const cameraMove =
      mode === 'video' ? FALLBACK_CAMERA_MOVES[idx % FALLBACK_CAMERA_MOVES.length] : null;

    return {
      beatIndex: beat.beatIndex,
      sceneIndex: beat.sceneIndex,
      beatInScene: beat.beatInScene,
      narrationSpan: beat.narrationSpan,
      locationId,
      castIds,
      propIds,
      shotSize,
      cameraAngle,
      cameraMove,
      visualProof: beat.narrationSpan.trim(),
      stateNotes: null,
    };
  });

  return enforceShotPlanDiversity({
    beats: planned,
    diversityAdjustments: [],
  });
}

/**
 * Computes the earliest sceneIndex where each cast member, location, and prop
 * is intentionally scheduled by the Stage 2 Shot Plan. Used to keep Stage 1
 * Story Bible `firstSceneIndex` estimates from fighting planned intro hooks
 * or cross-cutting beats.
 */
export function computeEarliestShotPlanScenes(plan: StoryShotPlan): {
  cast: Map<string, number>;
  locations: Map<string, number>;
  props: Map<string, number>;
} {
  const cast = new Map<string, number>();
  const locations = new Map<string, number>();
  const props = new Map<string, number>();
  const record = (map: Map<string, number>, id: string | null | undefined, sceneIndex: number) => {
    if (!id || !Number.isFinite(sceneIndex) || sceneIndex < 1) return;
    const prev = map.get(id);
    if (prev === undefined || sceneIndex < prev) {
      map.set(id, sceneIndex);
    }
  };
  for (const beat of plan.beats || []) {
    record(locations, beat.locationId, beat.sceneIndex);
    for (const cid of beat.castIds || []) record(cast, cid, beat.sceneIndex);
    for (const pid of beat.propIds || []) record(props, pid, beat.sceneIndex);
  }
  return { cast, locations, props };
}
