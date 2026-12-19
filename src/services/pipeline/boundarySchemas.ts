import { z } from 'zod';

/**
 * Lightweight structural validation at Gemini JSON boundaries using Zod.
 * Uses looseObject/passthrough semantics so valid extra fields from Gemini are preserved
 * while corrupt/non-object payloads fail fast with a readable message before compilation.
 */

export const RawCastMemberSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  role: z.string().optional(),
  visualLock: z.string().optional(),
});

export const RawLocationSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  visualLock: z.string().optional(),
  fixedElements: z.array(z.string()).optional(),
});

export const RawStoryBibleResponseSchema = z.looseObject({
  title: z.string().optional(),
  archetype: z.string().optional(),
  styleFamily: z.string().optional(),
  styleTag: z.string().optional(),
  cast: z.array(RawCastMemberSchema).optional(),
  locations: z.array(RawLocationSchema).optional(),
  props: z.array(z.looseObject({})).optional(),
  whereabouts: z.array(z.looseObject({})).optional(),
});

export const RawBeatSchema = z.looseObject({
  beatIndex: z
    .union([z.number(), z.string()])
    .transform((v) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    })
    .optional(),
  shotType: z.string().optional(),
  cameraAngle: z.string().optional(),
  imagePrompt: z.string().optional(),
  physicalAction: z.string().optional(),
  subjectPlacement: z.string().optional(),
});

export const RawSceneBatchResponseSchema = z.looseObject({
  scenes: z.array(
    z.looseObject({
      sceneIndex: z.union([z.number(), z.string()]).optional(),
      effectLevel: z.union([z.number(), z.string()]).optional(),
      beats: z.array(RawBeatSchema).optional(),
    })
  ),
});

export const RawLocationsResponseSchema = z.looseObject({
  locations: z.array(RawLocationSchema).optional(),
});

export function validateGeminiBoundary<T>(
  data: unknown,
  schema: z.ZodType<T>,
  context: string
): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathStr = firstIssue?.path?.length ? firstIssue.path.join('.') : 'root';
    throw new Error(
      `Malformed ${context} payload at "${pathStr}": ${firstIssue?.message || 'invalid structure'}`
    );
  }
  return parsed.data;
}
