import { z } from 'zod';
import {
  StoryBible,
  StoryBibleCastMember,
  StoryBibleLocation,
} from '../types';

const CastMemberSchema = z.object({
  id: z.string().trim().min(1).default('character'),
  role: z.string().trim().default('Lead figure'),
  visualLock: z.string().trim().default(''),
  permanentAnatomy: z.string().trim().optional(),
  eraWardrobe: z.string().trim().optional(),
  surfacePatterns: z.string().trim().optional(),
  blockingDefault: z.string().trim().optional(),
});

const LocationStateSchema = z.object({
  phase: z.string().trim().default('Opening'),
  stateDescription: z.string().trim().default(''),
});

const LocationSchema = z.object({
  id: z.string().trim().min(1).default('setting'),
  visualLock: z.string().trim().default(''),
  spatialPlacement: z.string().trim().optional(),
  surfacePatterns: z.string().trim().optional(),
  stateTimeline: z.array(LocationStateSchema).optional(),
});

const LightingPhaseSchema = z.object({
  phase: z.string().trim().default('Main'),
  timeOfDay: z.string().trim().default('Daylight'),
  lightingDescription: z.string().trim().default('Natural atmospheric directional light'),
});

export const StoryBibleZodSchema = z.object({
  cast: z.array(CastMemberSchema).default([]),
  threat: z
    .object({
      canonicalLook: z.string().trim().default('none'),
      allowedVariants: z.array(z.string().trim()).default([]),
    })
    .default({ canonicalLook: 'none', allowedVariants: [] }),
  locations: z.array(LocationSchema).default([]),
  motifs: z
    .array(
      z.object({
        id: z.string().trim().default('motif'),
        description: z.string().trim().default(''),
      })
    )
    .default([]),
  events: z.array(z.string().trim()).default([]),
  referents: z
    .array(
      z.object({
        phrase: z.string().trim().default(''),
        concreteEntity: z.string().trim().default(''),
        visualDepiction: z.string().trim().default(''),
      })
    )
    .default([]),
  withheld: z.array(z.string().trim()).default([]),
  forbidden: z.array(z.string().trim()).default([]),
  worldStyle: z.string().trim().default('Cohesive cinematic visual style'),
  styleFamily: z
    .enum(['photoreal', 'stylized_3d', 'stop_motion', 'illustration_2d', 'minimalist_flat'])
    .optional(),
  spatialMap: z.string().trim().optional(),
  lightingArc: z.array(LightingPhaseSchema).optional(),
  parallelCast: z
    .array(
      z.object({
        sourceId: z.string().trim().default(''),
        parallelId: z.string().trim().default(''),
        continuityBridge: z.string().trim().default(''),
      })
    )
    .optional(),
  assumptions: z.array(z.string().trim()).default([]),
  thumbnailHook: z
    .object({
      heroMoment: z.string().trim().optional(),
      expression: z.string().trim().optional(),
      hookText: z.string().trim().optional(),
      alternateHooks: z.array(z.string().trim()).optional(),
    })
    .optional(),
});

export const Stage2BeatZodSchema = z.object({
  startWordIndex: z.coerce.number().int().min(0).default(0),
  endWordIndex: z.coerce.number().int().min(0).default(0),
  depicts: z.string().trim().default(''),
  kind: z.enum(['literal', 'figurative', 'withheld-effect']).default('literal'),
  referentId: z.string().trim().optional(),
  intensity: z.enum(['low', 'medium', 'high']).default('medium'),
  subjectIds: z.array(z.string().trim()).default([]),
  shotSize: z
    .enum(['wide', 'medium', 'close-up', 'extreme close-up', 'over-the-shoulder'])
    .default('medium'),
  angle: z.enum(['eye level', 'high', 'low', 'overhead', 'dutch tilt']).default('eye level'),
  shotRole: z
    .enum(['story_action', 'dialogue_acting', 'explainer_cutaway', 'visual_simile', 'match_cut_pair'])
    .optional(),
  transitionHint: z.string().trim().optional(),
  blockingCue: z.string().trim().optional(),
  newInfo: z.string().trim().default(''),
  overlayText: z.string().trim().optional(),
});

export const Stage2PlanZodSchema = z.object({
  scenes: z
    .array(
      z.object({
        index: z.coerce.number().int().min(1).default(1),
        narratorLine: z.string().trim().default(''),
        timeOfDay: z.string().trim().optional(),
        lightingState: z.string().trim().optional(),
        beats: z.array(Stage2BeatZodSchema).default([]),
      })
    )
    .default([]),
});

export const Stage3PromptItemZodSchema = z.object({
  beatIndex: z.coerce.number().int().min(1),
  imagePrompt: z.string().trim().default(''),
});

export const Stage3SceneZodSchema = z.object({
  sceneIndex: z.coerce.number().int().min(1).default(1),
  prompts: z.array(Stage3PromptItemZodSchema).default([]),
});

function clampWordsAtBoundary(text: string, maxWords: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const words = clean.split(' ').filter(Boolean);
  if (words.length <= maxWords) return clean;
  const sliced = words.slice(0, maxWords).join(' ');
  const lastBreak = Math.max(sliced.lastIndexOf(','), sliced.lastIndexOf(';'), sliced.lastIndexOf('.'));
  if (lastBreak > Math.floor(sliced.length * 0.65)) {
    return sliced.slice(0, lastBreak).replace(/[,;\s]+$/, '').trim();
  }
  return sliced.replace(/[,;\s]+$/, '').trim();
}

function mergeNonDuplicateClauses(segments: Array<string | undefined>, maxWords: number): string {
  const seen = new Set<string>();
  const kept: string[] = [];

  for (const seg of segments) {
    if (!seg || !seg.trim()) continue;
    const cleanedSeg = seg
      .replace(/\bThe\s+entire\s+character\s+model\s+features\s+/gi, '')
      .replace(/\bFootwear\s+consists\s+of\s+/gi, '')
      .replace(/\bHeadgear\s+consists\s+of\s+/gi, '');
    const parts = cleanedSeg
      .split(/(?<=[.;])\s+|\s*,\s*(?=[A-Z])/)
      .map((p) => p.replace(/[.;]+$/, '').trim())
      .filter(Boolean);

    for (const part of parts) {
      const tokens = part
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3);
      if (tokens.length === 0) continue;
      const overlapCount = tokens.filter((t) => seen.has(t)).length;
      if (kept.length > 0 && overlapCount / tokens.length >= 0.72) {
        continue;
      }
      tokens.forEach((t) => seen.add(t));
      if (kept.length > 0 && /^(?:He|She|They|His|Her|Their|Its|All|The|Solid|Sharp|Thick|Sparse)\b/.test(part)) {
        kept.push(part.charAt(0).toLowerCase() + part.slice(1));
      } else {
        kept.push(part);
      }
    }
  }

  return clampWordsAtBoundary(kept.join(', '), maxWords);
}

/**
 * Merges visualLock, permanentAnatomy, eraWardrobe, and surfacePatterns into one
 * cohesive 60-to-80 word canonical Character Blueprint (capped cleanly at 80 words).
 */
export function composeDenseCharacterLock(member: StoryBibleCastMember, maxWords = 80): string {
  const merged = mergeNonDuplicateClauses(
    [member.visualLock, member.permanentAnatomy, member.eraWardrobe, member.surfacePatterns],
    maxWords
  );
  return merged || clampWordsAtBoundary(member.visualLock || member.role || '', maxWords);
}

/**
 * Merges visualLock, spatialPlacement, and surfacePatterns into one cohesive
 * 60-to-80 word canonical Environment & Pattern Blueprint (capped cleanly at 80 words).
 */
export function composeDenseLocationLock(loc: StoryBibleLocation, maxWords = 80): string {
  const merged = mergeNonDuplicateClauses(
    [loc.visualLock, loc.surfacePatterns, loc.spatialPlacement],
    maxWords
  );
  return merged || clampWordsAtBoundary(loc.visualLock || '', maxWords);
}

export function validateStoryBibleWithZod(raw: unknown): StoryBible {
  const parsed = StoryBibleZodSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data as StoryBible;
  }
  const fallback = StoryBibleZodSchema.parse({});
  const rawObj = typeof raw === 'object' && raw !== null ? (raw as Record<string, any>) : {};
  return {
    ...fallback,
    ...rawObj,
    cast: Array.isArray(rawObj.cast) ? rawObj.cast : fallback.cast,
    locations: Array.isArray(rawObj.locations) ? rawObj.locations : fallback.locations,
    events: Array.isArray(rawObj.events) ? rawObj.events : fallback.events,
    motifs: Array.isArray(rawObj.motifs) ? rawObj.motifs : fallback.motifs,
    referents: Array.isArray(rawObj.referents) ? rawObj.referents : fallback.referents,
    withheld: Array.isArray(rawObj.withheld) ? rawObj.withheld : fallback.withheld,
    forbidden: Array.isArray(rawObj.forbidden) ? rawObj.forbidden : fallback.forbidden,
    assumptions: Array.isArray(rawObj.assumptions) ? rawObj.assumptions : fallback.assumptions,
    lightingArc: Array.isArray(rawObj.lightingArc) ? rawObj.lightingArc : fallback.lightingArc,
    parallelCast: Array.isArray(rawObj.parallelCast) ? rawObj.parallelCast : fallback.parallelCast,
    threat: typeof rawObj.threat === 'object' && rawObj.threat !== null ? rawObj.threat : fallback.threat,
  };
}

export function validateStage2PlanWithZod(raw: unknown) {
  const parsed = Stage2PlanZodSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  const rawScenes =
    typeof raw === 'object' && raw !== null && Array.isArray((raw as any).scenes)
      ? ((raw as any).scenes as any[])
      : [];
  const rescuedScenes = rawScenes
    .map((sc, scIdx) => {
      if (!sc || typeof sc !== 'object') return null;
      const rawBeats = Array.isArray(sc.beats) ? (sc.beats as any[]) : [];
      const rescuedBeats = rawBeats
        .map((b) => {
          const res = Stage2BeatZodSchema.safeParse(b);
          if (res.success) return res.data;
          if (!b || typeof b !== 'object') return null;
          return {
            ...Stage2BeatZodSchema.parse({}),
            ...(typeof b.startWordIndex === 'number' ? { startWordIndex: Math.max(0, Math.floor(b.startWordIndex)) } : {}),
            ...(typeof b.endWordIndex === 'number' ? { endWordIndex: Math.max(0, Math.floor(b.endWordIndex)) } : {}),
            ...(typeof b.depicts === 'string' ? { depicts: b.depicts.trim() } : {}),
            ...(Array.isArray(b.subjectIds)
              ? { subjectIds: b.subjectIds.filter((s: unknown): s is string => typeof s === 'string').map((s: string) => s.trim()) }
              : {}),
            ...(typeof b.newInfo === 'string' ? { newInfo: b.newInfo.trim() } : {}),
          };
        })
        .filter((b): b is NonNullable<typeof b> => Boolean(b));
      return {
        index: typeof sc.index === 'number' && sc.index >= 1 ? Math.floor(sc.index) : scIdx + 1,
        narratorLine: typeof sc.narratorLine === 'string' ? sc.narratorLine.trim() : '',
        ...(typeof sc.timeOfDay === 'string' ? { timeOfDay: sc.timeOfDay.trim() } : {}),
        ...(typeof sc.lightingState === 'string' ? { lightingState: sc.lightingState.trim() } : {}),
        beats: rescuedBeats,
      };
    })
    .filter((sc): sc is NonNullable<typeof sc> => Boolean(sc));

  return { scenes: rescuedScenes };
}

export function validateStage3SceneWithZod(raw: unknown) {
  const parsed = Stage3SceneZodSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  const obj = typeof raw === 'object' && raw !== null ? (raw as any) : {};
  const rawPrompts = Array.isArray(obj.prompts) ? (obj.prompts as any[]) : [];
  const rescuedPrompts = rawPrompts
    .map((p) => {
      const res = Stage3PromptItemZodSchema.safeParse(p);
      return res.success ? res.data : null;
    })
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  return {
    sceneIndex: typeof obj.sceneIndex === 'number' && obj.sceneIndex >= 1 ? Math.floor(obj.sceneIndex) : 1,
    prompts: rescuedPrompts,
  };
}
