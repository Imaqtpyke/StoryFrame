import {
  Beat,
  GenerateStoryRequest,
  Scene,
  StoryBible,
  StoryGenerationResult,
} from "../../types";
import { executeGeminiSchemaCall } from "../geminiApi";
import {
  isConfinedSingleSettingStory,
  isDynamicMultiLocationArchetype,
} from "../storyAdapter";
import {
  ALWAYS_EXTERIOR_LOC_NAME_RE,
  inferLocationType,
  neutralizeForbiddenSceneHues,
  resolveYearStampTargets,
} from "./lockSanitizers";
import {
  compileBeatFromSlots,
  enforceGarmentColorConsistency,
  enforcePerScenePrimaryLighting,
  getPreRepairPropLock,
  inferMaxSceneEffectLevel,
  normalizeConsecutiveGroupCounts,
  POST_REPAIR_STATE_RE,
  REPAIR_NARRATION_CUE_RE,
  rewriteNegativeEvidenceToPositive,
  selectLocationLockForView,
  TITLE_CARD_SENTENCE_RE,
} from "./promptCompiler";
import { deduplicatePromptSentences } from "./promptTextUtils";
import {
  ContinuityIssueRecord,
  isErrorSeverityIssue,
  validateContinuityAndLedger,
} from "./continuityAuditor";
import {
  buildBeatRepairPrompt,
  buildScopedSceneBatchSchema,
  SCENE_BATCH_SCHEMA,
} from "./schemasAndPrompts";
import { RawSceneBatchResponseSchema } from "./boundarySchemas";
import { buildSceneStateGraph, SceneStateAnomaly } from "./sceneStateGraph";
import { z } from "zod";

type RawSceneBatch = z.infer<typeof RawSceneBatchResponseSchema>;

export function collectStateGraphErrorIssues(
  scenes: Scene[],
  bible: StoryBible,
  generationMode: 'image' | 'video' = 'image'
): ContinuityIssueRecord[] {
  const synthResult: StoryGenerationResult = {
    totalDurationSeconds: scenes.reduce((sum, s) => sum + (s.estimatedSeconds || 0), 0),
    generationMode,
    styleProfile: {
      artStyle: bible.worldStyle,
      colorPalette: bible.colorPalette,
      lighting: bible.lighting,
      eraAndSetting: bible.era || '',
    },
    characterSheet: Object.fromEntries(bible.cast.map((c) => [c.name, c.visualLock])),
    locationSheet: Object.fromEntries(bible.locations.map((l) => [l.name, l.visualLock])),
    storyBible: bible,
    scenes,
  };

  const graph = buildSceneStateGraph(synthResult);
  const codeMap: Record<SceneStateAnomaly['code'], ContinuityIssueRecord['code']> = {
    zone_conflict: 'wrong_view_lock',
    camera_contradiction: 'state_ledger_violation',
    location_whiplash: 'missing_location',
    lighting_flip: 'scene_lighting_flip',
    wardrobe_drift: 'cast_trait_contradiction',
    companion_prop_missing: 'missing_prop_setup',
    unquoted_overlay_hint: 'text_or_argument_leak',
  };

  return graph.anomalies
    .filter((a) => a.severity === 'error')
    .map((a) => ({
      sceneIndex: a.sceneIndex,
      beatIndex: a.beatIndex,
      severity: 'error',
      code: codeMap[a.code],
      message: a.message,
    }));
}

export async function repairFlaggedStoryboardBeats(
  scenes: Scene[],
  issues: ContinuityIssueRecord[],
  bible: StoryBible,
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  repairOptions?: {
    validationOptions?: Parameters<typeof validateContinuityAndLedger>[3];
    scopeSceneIndices?: Set<number>;
    includeStateGraph?: boolean;
    seenAttemptSignatures?: Set<string>;
  }
): Promise<Scene[]> {
  const initialErrors = issues.filter(isErrorSeverityIssue);
  if (initialErrors.length === 0) return scenes;
  const isI2VStartFrameRepair = req.generationMode === 'video';

  const castSummary = bible.cast
    .map(
      (c) =>
        `- [${c.id}] ${c.name} | ext: ${c.exteriorLock || c.shortLock || c.visualLock}${c.interiorLock ? ` | int: ${c.interiorLock}` : ''}${c.faceLock ? ` | face: ${c.faceLock}` : ''}${c.handsLock ? ` | hands: ${c.handsLock}` : ''}${c.bootsLock ? ` | boots: ${c.bootsLock}` : ''}${c.detailLock ? ` | detail: ${c.detailLock}` : ''}`
    )
    .join('\n');
  const propsSummary = (bible.props || [])
    .map(
      (p) =>
        `- [${p.id}] ${p.name}${p.outOfPlace ? ' [OUT-OF-PLACE: contrast material/era vs surrounding world]' : ''} | ext: ${p.exteriorLock || p.shortLock}${p.interiorLock ? ` | int: ${p.interiorLock}` : ''}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`
    )
    .join('\n');
  const locationSummary = bible.locations
    .map(
      (l) =>
        `- [${l.id}] ${l.name}: ${l.visualLock}${l.fixedElements?.length ? ` | fixedElements: [${l.fixedElements.join(', ')}]` : ''}`
    )
    .join('\n');

  let workingScenes = [...scenes];
  const format = req.format || 'short';
  const totalScenes = workingScenes.length;
  const fullStoryNarration = workingScenes.map((sc) => sc.narratorLine || '').join(' ');
  const isDynamicRepairStory =
    isDynamicMultiLocationArchetype(bible.archetype) && !isConfinedSingleSettingStory(fullStoryNarration);
  const yearTargetsMapInRepair = new Map<string, string>(
    (req.generationMode !== 'video' && req.yearStamp !== false
      ? resolveYearStampTargets(
          workingScenes.map((sc) => ({ index: sc.index, beats: sc.beats || [] })),
          true
        )
      : []
    ).map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );

  const normalizeAfterEdit = (candidate: Scene[]): Scene[] =>
    req.generationMode === 'video'
      ? candidate
      : normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(candidate, bible));

  const evaluateErrorIssues = (candidate: Scene[]): ContinuityIssueRecord[] => {
    const auditInput = isI2VStartFrameRepair
      ? candidate.map((sc) => ({
          ...sc,
          beats: (sc.beats || []).map((b) => ({
            ...b,
            imagePrompt: b.startFramePrompt || b.imagePrompt,
          })),
        }))
      : candidate;
    const allFound = validateContinuityAndLedger(
      auditInput,
      bible,
      'image',
      repairOptions?.validationOptions
    ).filter(isErrorSeverityIssue);
    if (repairOptions?.includeStateGraph !== false) {
      const seen = new Set(allFound.map((i) => `${i.sceneIndex}:${i.beatIndex}:${i.code}`));
      const graphErrors = collectStateGraphErrorIssues(auditInput, bible, 'image');
      for (const ge of graphErrors) {
        const key = `${ge.sceneIndex}:${ge.beatIndex}:${ge.code}`;
        if (!seen.has(key)) {
          seen.add(key);
          allFound.push(ge);
        }
      }
    }
    return repairOptions?.scopeSceneIndices
      ? allFound.filter((iss) => repairOptions.scopeSceneIndices!.has(iss.sceneIndex))
      : allFound;
  };

  const countBeatErrors = (errs: ContinuityIssueRecord[], sceneIndex: number, beatIndex: number): number =>
    errs.filter((e) => e.sceneIndex === sceneIndex && e.beatIndex === beatIndex).length;

  // Deterministic pre-pass: clamp scene.effectLevel and collapse duplicate light words at zero tokens
  let clampedAnyEffect = false;
  const collapseDupLightWords = (s?: string): string | undefined =>
    s
      ? s
          .replace(/\bsun\s+light\b/gi, 'sunlight')
          .replace(/\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/gi, '$1')
          .replace(/\b(pulses?|flicker|shimmer|beams?|rays?|hues?|glint|shadows?)\s+light\b/gi, '$1')
      : s;
  workingScenes = workingScenes.map((sc) => {
    const maxLvl = inferMaxSceneEffectLevel(sc, bible);
    const nextEffect =
      typeof sc.effectLevel === 'number' && sc.effectLevel > maxLvl ? maxLvl : sc.effectLevel;
    if (nextEffect !== sc.effectLevel) clampedAnyEffect = true;
    let beatsChanged = false;
    const nextBeats = (sc.beats || []).map((b) => {
      const nextImg = collapseDupLightWords(b.imagePrompt);
      const nextStart = collapseDupLightWords(b.startFramePrompt);
      const nextLight = collapseDupLightWords(b.lighting);
      if (nextImg !== b.imagePrompt || nextStart !== b.startFramePrompt || nextLight !== b.lighting) {
        beatsChanged = true;
        return {
          ...b,
          ...(nextImg !== undefined ? { imagePrompt: nextImg } : {}),
          ...(nextStart !== undefined ? { startFramePrompt: nextStart } : {}),
          ...(nextLight !== undefined ? { lighting: nextLight } : {}),
        };
      }
      return b;
    });
    if (nextEffect !== sc.effectLevel || beatsChanged) {
      if (beatsChanged) clampedAnyEffect = true;
      return { ...sc, effectLevel: nextEffect, beats: nextBeats };
    }
    return sc;
  });

  const MAX_REPAIR_PASSES = 2;
  const seenAttemptSignatures = repairOptions?.seenAttemptSignatures ?? new Set<string>();
  let currentErrors = evaluateErrorIssues(workingScenes);
  if (currentErrors.length === 0) {
    currentErrors = clampedAnyEffect ? [] : initialErrors;
  }

  for (let pass = 1; pass <= MAX_REPAIR_PASSES; pass++) {
    if (userSignal?.aborted || currentErrors.length === 0) break;

    const groupedByTarget = new Map<
      string,
      {
        sceneIndex: number;
        beatIndex: number;
        codes: Set<ContinuityIssueRecord['code']>;
        messages: string[];
      }
    >();
    for (const iss of currentErrors) {
      const key = `${iss.sceneIndex}:${iss.beatIndex}`;
      const existing = groupedByTarget.get(key) || {
        sceneIndex: iss.sceneIndex,
        beatIndex: iss.beatIndex,
        codes: new Set<ContinuityIssueRecord['code']>(),
        messages: [],
      };
      existing.codes.add(iss.code);
      if (!existing.messages.includes(iss.message)) {
        existing.messages.push(iss.message);
      }
      groupedByTarget.set(key, existing);
    }

    // Deterministic compiler formatting codes should never spend an LLM repair call on their own
    const LOCAL_FORMATTING_ONLY_CODES = new Set<ContinuityIssueRecord['code']>([
      'camel_case_leak',
      'interior_of_phrase',
      'duplicate_light_word',
      'repeated_lighting_phrase',
      'style_tag_count',
      'wrong_location_preposition',
      'invalid_label_or_style',
      'subsecond_nonclause_beat',
      'duplicate_location',
    ]);

    // One focused repair call per failing beat, with strict per-beat error-score rollback
    for (const target of groupedByTarget.values()) {
      if (userSignal?.aborted) break;

      const preBeatErrors = countBeatErrors(currentErrors, target.sceneIndex, target.beatIndex);
      if (preBeatErrors === 0) continue;
      if (Array.from(target.codes).every((code) => LOCAL_FORMATTING_ONLY_CODES.has(code))) {
        continue;
      }
      const attemptSig = `${target.sceneIndex}:${target.beatIndex}:${Array.from(target.codes).sort().join('|')}`;
      if (seenAttemptSignatures.has(attemptSig)) {
        // Oscillation guard: skip repeating the exact same failing issue set on the same beat
        continue;
      }
      seenAttemptSignatures.add(attemptSig);
      const preTotalErrors = currentErrors.length;

      const flatRefs: Array<{ scene: Scene; beat: Beat }> = [];
      for (const sc of workingScenes) {
        for (const b of sc.beats || []) {
          flatRefs.push({ scene: sc, beat: b });
        }
      }

      const pos = flatRefs.findIndex(
        (r) => r.scene.index === target.sceneIndex && r.beat.beatIndex === target.beatIndex
      );
      if (pos < 0) continue;

      const prevRef = pos > 0 ? flatRefs[pos - 1] : null;
      const currRef = flatRefs[pos];
      const nextRef = pos < flatRefs.length - 1 ? flatRefs[pos + 1] : null;
      const repairPrompt = buildBeatRepairPrompt({
        target,
        currRef,
        prevRef,
        nextRef,
        bible,
        castSummary,
        propsSummary,
        locationSummary,
        isI2VStartFrameRepair,
        isDynamicRepairStory,
      });
      try {
        const scopedRepairSchema = buildScopedSceneBatchSchema(bible, [currRef.scene], { isVideo: isI2VStartFrameRepair }) || SCENE_BATCH_SCHEMA;
        const raw = await executeGeminiSchemaCall<RawSceneBatch>({
          apiKey,
          prompt: repairPrompt,
          modelQuality: req.modelQuality || 'standard',
          responseSchema: scopedRepairSchema,
          zodSchema: RawSceneBatchResponseSchema,
          temperature: 0.25,
          thinkingLevel: 'low',
          errorContext: `Continuity ledger repair (S${target.sceneIndex}B${target.beatIndex})`,
          userSignal,
          onStatusMessage,
          timeoutMs: 90000,
        });

        const repairedScenesList = Array.isArray(raw?.scenes) ? raw.scenes : [];
        const repScene = repairedScenesList.find((rs) => Number(rs?.sceneIndex) === target.sceneIndex);
        const repBeats = Array.isArray(repScene?.beats) ? repScene.beats : [];
        const rb = repBeats.find((item) => Number(item?.beatIndex) === target.beatIndex);
        const hasRepContent = Boolean(
          rb &&
            ((typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
              (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
              (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim()))
        );
        if (!hasRepContent || !rb) continue;

        const ledgerEntry = (bible.beatLedger || []).find(
          (e) => e.sceneIndex === target.sceneIndex && e.beatIndex === target.beatIndex
        );
        const scIndex = workingScenes.findIndex((s) => s.index === target.sceneIndex);
        if (scIndex === -1) continue;
        const targetSc = workingScenes[scIndex];
        const bIndex = targetSc.beats.findIndex((b) => b.beatIndex === target.beatIndex);
        if (bIndex === -1) continue;
        const expectedYearStampForTarget =
          req.generationMode !== 'video' && req.yearStamp !== false
            ? yearTargetsMapInRepair.get(`${targetSc.index}:${currRef.beat.beatIndex}`)
            : undefined;
        const prevLocForRepair = prevRef?.beat.locationId
          ? bible.locations.find((l) => l.id === prevRef.beat.locationId)
          : undefined;

        const repairedStill = compileBeatFromSlots(
          {
            ...rb,
            beatIndex: currRef.beat.beatIndex,
            shotType: typeof rb.shotType === 'string' && rb.shotType ? rb.shotType : currRef.beat.shotType,
            cameraAngle: typeof rb.cameraAngle === 'string' && rb.cameraAngle ? rb.cameraAngle : currRef.beat.cameraAngle,
          },
          {
            beatIndex: currRef.beat.beatIndex,
            textSpan: currRef.beat.textSpan,
            estimatedSeconds: currRef.beat.estimatedSeconds,
            visualJob: currRef.beat.visualJob,
          },
          bible,
          ledgerEntry,
          {
            format,
            generationMode: 'image',
            isI2V: false,
            sceneIndex: targetSc.index,
            sceneNarration: targetSc.narratorLine,
            fullNarration: fullStoryNarration,
            yearStampEnabled: req.generationMode !== 'video' && req.yearStamp !== false,
            expectedYearStamp: expectedYearStampForTarget,
            isFinalStoryBeat: targetSc.index === totalScenes && bIndex === targetSc.beats.length - 1,
            isAbstractNarration: targetSc.isAbstractNarration,
            prevLocation: prevLocForRepair,
            visualPattern: currRef.beat.visualPattern,
          }
        );

        const updatedBeat: Beat = isI2VStartFrameRepair
          ? {
              ...currRef.beat,
              locationId: repairedStill.locationId || currRef.beat.locationId,
              focusId: repairedStill.focusId || currRef.beat.focusId,
              lighting: repairedStill.lighting || currRef.beat.lighting,
              view: repairedStill.view || currRef.beat.view,
              castIds: repairedStill.castIds || currRef.beat.castIds,
              visibleIds: repairedStill.visibleIds || currRef.beat.visibleIds,
              states: repairedStill.states || currRef.beat.states,
              actorState: repairedStill.actorState || currRef.beat.actorState,
              startFramePrompt: repairedStill.imagePrompt,
              flaggedIssue: repairedStill.flaggedIssue,
              ...(repairedStill.visualPattern ? { visualPattern: repairedStill.visualPattern } : {}),
            }
          : repairedStill;

        const nextBeats = targetSc.beats.map((orig, idx) => (idx === bIndex ? updatedBeat : orig));
        const firstStartFrame = isI2VStartFrameRepair
          ? nextBeats.find((b) => b.startFramePrompt)?.startFramePrompt
          : targetSc.startFramePrompt;

        const rawCandidateScenes = workingScenes.map((sc, idx) =>
          idx === scIndex
            ? {
                ...sc,
                ...(typeof repScene?.effectLevel === 'number' ? { effectLevel: repScene.effectLevel } : {}),
                ...(firstStartFrame ? { startFramePrompt: firstStartFrame } : {}),
                beats: nextBeats,
              }
            : sc
        );
        const candidateScenes = normalizeAfterEdit(rawCandidateScenes);
        const candidateErrors = evaluateErrorIssues(candidateScenes);
        const postBeatErrors = countBeatErrors(candidateErrors, target.sceneIndex, target.beatIndex);
        const postTotalErrors = candidateErrors.length;

        // Strict score check: keep repair only if this beat's errors drop without increasing total errors
        if (postBeatErrors < preBeatErrors && postTotalErrors <= preTotalErrors) {
          workingScenes = candidateScenes;
          currentErrors = candidateErrors;
        }
      } catch (err: unknown) {
        if (userSignal?.aborted) break;
        const message = err instanceof Error ? err.message : String(err ?? '');
        const reason = message ? message.slice(0, 120) : 'request failed';
        onStatusMessage?.(`Skipped repair on S${target.sceneIndex}B${target.beatIndex}: ${reason}`);
      }
    }

    currentErrors = evaluateErrorIssues(workingScenes);
    if (currentErrors.length === 0) break;
  }

  return normalizeAfterEdit(workingScenes);
}

const DIRECTOR_QA_PATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    patches: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          beatIndex: { type: 'INTEGER' },
          reason: { type: 'STRING' },
          beat: {
            type: 'OBJECT',
            properties: {
              shotType: { type: 'STRING' },
              cameraAngle: { type: 'STRING' },
              locationId: { type: 'STRING' },
              view: { type: 'STRING' },
              lighting: { type: 'STRING' },
              castIds: { type: 'ARRAY', items: { type: 'STRING' } },
              propIds: { type: 'ARRAY', items: { type: 'STRING' } },
              focusId: { type: 'STRING' },
              subjectPlacement: { type: 'STRING' },
              physicalAction: { type: 'STRING' },
              facialExpression: { type: 'STRING' },
              imagePrompt: { type: 'STRING' },
            },
            required: ['shotType', 'cameraAngle', 'physicalAction'],
          },
        },
        required: ['sceneIndex', 'beatIndex', 'reason', 'beat'],
      },
    },
  },
  required: ['patches'],
};

const MAX_DIRECTOR_QA_PATCHES = 6;

export async function runDirectorQaPass(
  scenes: Scene[],
  bible: StoryBible,
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  qaOptions?: {
    validationOptions?: Parameters<typeof validateContinuityAndLedger>[3];
  }
): Promise<Scene[]> {
  if (scenes.length === 0 || userSignal?.aborted) return scenes;
  const isI2VStartFrame = req.generationMode === 'video';
  const format = req.format || 'short';
  const totalScenes = scenes.length;
  const fullStoryNarration = scenes.map((sc) => sc.narratorLine || '').join(' ');

  const zod = z;
  const DirectorQaResponseSchema = zod.looseObject({
    patches: zod
      .array(
        zod.looseObject({
          sceneIndex: zod.union([zod.number(), zod.string()]),
          beatIndex: zod.union([zod.number(), zod.string()]),
          reason: zod.string().optional(),
          beat: zod.looseObject({
            shotType: zod.string().optional(),
            cameraAngle: zod.string().optional(),
            locationId: zod.string().optional(),
            view: zod.string().optional(),
            lighting: zod.string().optional(),
            castIds: zod.array(zod.string()).optional(),
            propIds: zod.array(zod.string()).optional(),
            focusId: zod.string().optional(),
            subjectPlacement: zod.string().optional(),
            physicalAction: zod.string().optional(),
            facialExpression: zod.string().optional(),
            imagePrompt: zod.string().optional(),
          }),
        })
      )
      .optional(),
  });

  const castSummary = bible.cast
    .map((c) => `- [${c.id}] ${c.name}: ${c.exteriorLock || c.shortLock || c.visualLock}`)
    .join('\n');
  const propsSummary = (bible.props || [])
    .map((p) => `- [${p.id}] ${p.name}: ${p.exteriorLock || p.shortLock}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`)
    .join('\n');
  const locationSummary = bible.locations
    .map(
      (l) =>
        `- [${l.id}] ${l.name} (${l.locationType || 'exterior'}${l.locationScale ? `, ${l.locationScale}` : ''}): ${l.visualLock}`
    )
    .join('\n');

  const compactStoryboard = scenes
    .map((sc) => {
      const lines = (sc.beats || []).map((b) => {
        const promptText = (isI2VStartFrame ? b.startFramePrompt || b.imagePrompt : b.imagePrompt) || '';
        return `  S${sc.index}B${b.beatIndex} [loc:${b.locationId || '?'} | view:${b.view || '?'} | light:${b.lighting || '?'} | cast:${(b.castIds || []).join(',') || 'none'}] "${b.textSpan}" => ${promptText}`;
      });
      return `Scene ${sc.index}: "${sc.narratorLine}"\n${lines.join('\n')}`;
    })
    .join('\n\n');

  const qaPrompt = `You are a senior storyboard Director performing ONE final QA review for text-to-image prompts.
Inspect EVERY beat against the Story Bible and narration. Return patches ONLY for REAL, high-impact visual bugs (up to ${MAX_DIRECTOR_QA_PATCHES} beats). If the storyboard looks clean, return { "patches": [] }.

CHECK STRICTLY FOR:
1. MISSING HERO ACTION: A headline moment from narration is missing (e.g., rocket launch narration shows only a desk instead of a rocket lifting off).
2. IMPOSSIBLE SCALE OR ROOM: Full-sized human inside a microscopic scene/bacteria/iron lattice cross-section; human floating in deep space without a spacesuit; Eiffel Tower or landmark placed on an orbital platform or shrunk to miniature scale; Mission Control placed inside a tiny security shed; mail slot on a bathroom door; snow falling inside a closed cafe; wrong room header over void/space prompt.
3. DIRECT CONTRADICTION: Conflicting object colors (e.g., crimson orb vs blue orb lock), sunlight streaming at midnight, CRT vs LCD mismatch, boots returning after a sneaker swap earlier in the story.
4. BROKEN GRAMMAR OR LEAKED META WORDS: Fragments ("stands of the bedroom", "under none light", "with fully outside canvas", "lands without generating on"), or literal word "proxy" inside prompt text.

Do NOT patch minor style preferences or already-solid beats.

STORY BIBLE
Art Style: ${bible.worldStyle}
Cast:
${castSummary || '- none'}
Props:
${propsSummary || '- none'}
Locations:
${locationSummary || '- none'}

STORYBOARD:
${compactStoryboard}`;

  const yearTargetsMap = new Map<string, string>(
    (req.generationMode !== 'video' && req.yearStamp !== false
      ? resolveYearStampTargets(
          scenes.map((sc) => ({ index: sc.index, beats: sc.beats || [] })),
          true
        )
      : []
    ).map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );

  const normalizeAfterEdit = (candidate: Scene[]): Scene[] =>
    req.generationMode === 'video'
      ? candidate
      : normalizeConsecutiveGroupCounts(enforcePerScenePrimaryLighting(candidate, bible));

  const evaluateErrorCount = (candidate: Scene[]): number => {
    const auditInput = isI2VStartFrame
      ? candidate.map((sc) => ({
          ...sc,
          beats: (sc.beats || []).map((b) => ({
            ...b,
            imagePrompt: b.startFramePrompt || b.imagePrompt,
          })),
        }))
      : candidate;
    return validateContinuityAndLedger(
      auditInput,
      bible,
      'image',
      qaOptions?.validationOptions
    ).filter(isErrorSeverityIssue).length;
  };

  try {
    const raw = await executeGeminiSchemaCall<z.infer<typeof DirectorQaResponseSchema>>({
      apiKey,
      prompt: qaPrompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: DIRECTOR_QA_PATCH_SCHEMA,
      zodSchema: DirectorQaResponseSchema,
      temperature: 0.2,
      thinkingLevel: 'low',
      errorContext: 'Director QA pass',
      userSignal,
      onStatusMessage,
      timeoutMs: 90000,
    });

    const patches = Array.isArray(raw?.patches) ? raw.patches.slice(0, MAX_DIRECTOR_QA_PATCHES) : [];
    if (patches.length === 0) return scenes;

    let workingScenes = [...scenes];
    const baselineErrors = evaluateErrorCount(workingScenes);
    let currentErrors = baselineErrors;

    for (const patch of patches) {
      if (userSignal?.aborted) break;
      const sIdxNum = Number(patch?.sceneIndex);
      const bIdxNum = Number(patch?.beatIndex);
      const rb = patch?.beat;
      if (!Number.isFinite(sIdxNum) || !Number.isFinite(bIdxNum) || !rb) continue;
      const hasContent = Boolean(
        (typeof rb.imagePrompt === 'string' && rb.imagePrompt.trim()) ||
          (typeof rb.physicalAction === 'string' && rb.physicalAction.trim()) ||
          (typeof rb.subjectPlacement === 'string' && rb.subjectPlacement.trim())
      );
      if (!hasContent) continue;

      const scIndex = workingScenes.findIndex((s) => s.index === sIdxNum);
      if (scIndex === -1) continue;
      const targetSc = workingScenes[scIndex];
      const bIndex = targetSc.beats.findIndex((b) => b.beatIndex === bIdxNum);
      if (bIndex === -1) continue;
      const origBeat = targetSc.beats[bIndex];
      const prevBeat =
        bIndex > 0
          ? targetSc.beats[bIndex - 1]
          : scIndex > 0
            ? workingScenes[scIndex - 1].beats[workingScenes[scIndex - 1].beats.length - 1]
            : undefined;
      const prevLoc = prevBeat?.locationId
        ? bible.locations.find((l) => l.id === prevBeat.locationId)
        : undefined;
      const ledgerEntry = (bible.beatLedger || []).find(
        (e) => e.sceneIndex === sIdxNum && e.beatIndex === bIdxNum
      );

      const validatedView =
        rb.view === 'exterior' || rb.view === 'interior' || rb.view === 'detail'
          ? rb.view
          : origBeat.view;
      const compiled = compileBeatFromSlots(
        {
          ...rb,
          view: validatedView,
          beatIndex: origBeat.beatIndex,
          shotType: typeof rb.shotType === 'string' && rb.shotType ? rb.shotType : origBeat.shotType,
          cameraAngle: typeof rb.cameraAngle === 'string' && rb.cameraAngle ? rb.cameraAngle : origBeat.cameraAngle,
        },
        {
          beatIndex: origBeat.beatIndex,
          textSpan: origBeat.textSpan,
          estimatedSeconds: origBeat.estimatedSeconds,
          visualJob: origBeat.visualJob,
        },
        bible,
        ledgerEntry,
        {
          format,
          generationMode: 'image',
          isI2V: false,
          sceneIndex: targetSc.index,
          sceneNarration: targetSc.narratorLine,
          fullNarration: fullStoryNarration,
          yearStampEnabled: req.generationMode !== 'video' && req.yearStamp !== false,
          expectedYearStamp:
            req.generationMode !== 'video' && req.yearStamp !== false
              ? yearTargetsMap.get(`${targetSc.index}:${origBeat.beatIndex}`)
              : undefined,
          isFinalStoryBeat: targetSc.index === totalScenes && bIndex === targetSc.beats.length - 1,
          isAbstractNarration: targetSc.isAbstractNarration,
          prevLocation: prevLoc,
          visualPattern: origBeat.visualPattern,
        }
      );

      if (!compiled.imagePrompt || !compiled.imagePrompt.trim()) continue;

      const updatedBeat: Beat = isI2VStartFrame
        ? {
            ...origBeat,
            locationId: compiled.locationId || origBeat.locationId,
            focusId: compiled.focusId || origBeat.focusId,
            lighting: compiled.lighting || origBeat.lighting,
            view: compiled.view || origBeat.view,
            castIds: compiled.castIds || origBeat.castIds,
            visibleIds: compiled.visibleIds || origBeat.visibleIds,
            states: compiled.states || origBeat.states,
            actorState: compiled.actorState || origBeat.actorState,
            startFramePrompt: compiled.imagePrompt,
            ...(compiled.visualPattern ? { visualPattern: compiled.visualPattern } : {}),
          }
        : compiled;

      const nextBeats = targetSc.beats.map((b, idx) => (idx === bIndex ? updatedBeat : b));
      const candidateScenes = normalizeAfterEdit(
        workingScenes.map((sc, idx) =>
          idx === scIndex
            ? {
                ...sc,
                beats: nextBeats,
                ...(isI2VStartFrame && nextBeats.find((b) => b.startFramePrompt)?.startFramePrompt
                  ? { startFramePrompt: nextBeats.find((b) => b.startFramePrompt)?.startFramePrompt }
                  : {}),
              }
            : sc
        )
      );
      const candidateErrors = evaluateErrorCount(candidateScenes);
      if (candidateErrors <= currentErrors) {
        workingScenes = candidateScenes;
        currentErrors = candidateErrors;
      }
    }

    return workingScenes;
  } catch (err: unknown) {
    if (!userSignal?.aborted) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      onStatusMessage?.(`Skipped Director QA pass: ${msg.slice(0, 120) || 'request failed'}`);
    }
    return scenes;
  }
}

function escapeHealRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SINGLE_SCENE_TRANSITION_RE =
  /\b(?:stepped\s+out|walked\s+out|went\s+to|left\s+the|returned\s+to|entered|drove\s+to|headed\s+to|meanwhile|back\s+at|arrived|reached|delivered|transferred|cut\s+to|later\s+at|now\s+at)\b/i;

const INTERIOR_FACADE_LEAK_RE =
  /\b(?:house\s+exterior|exterior\s+with\s+brick\s+walls|building\s+facade)\b/i;

const STUB_FALLBACK_PHRASE_RE =
  /\b(?:rests?\s+motionless\s+against|remains?\s+still\s+and\s+clearly\s+defined\s+across)\b/i;

const STUB_FRAGMENT_START_RE =
  /^(?:indicating|serving|reflecting|representing|displaying|marking|framing)\b|^macro\s+lens\s+on\b/i;

function splitPromptDetails(prompt: string, styleTag?: string): {
  body: string;
  hasDetails: boolean;
  detailsText: string;
  trailingStyle: string;
} {
  const detailsIdx = prompt.search(/\bDetails:\s*/);
  if (detailsIdx === -1) {
    return { body: prompt, hasDetails: false, detailsText: '', trailingStyle: '' };
  }
  const body = prompt.slice(0, detailsIdx);
  const afterMarker = prompt.slice(detailsIdx).replace(/^Details:\s*/, '');

  // Preserve explicit styleTag + aspect-ratio tail (e.g. "Gritty decayed photoreal... Vertical 9:16 ... --ar 9:16")
  const candidates: number[] = [];
  if (styleTag && styleTag.trim().length >= 8) {
    const cleanTag = styleTag.trim().replace(/\.+$/, '');
    const exactIdx = afterMarker.lastIndexOf(cleanTag);
    if (exactIdx >= 0) candidates.push(exactIdx);
    const shortTag = cleanTag.split(',')[0]?.trim();
    if (shortTag && shortTag.length >= 10) {
      const shortIdx = afterMarker.lastIndexOf(shortTag);
      if (shortIdx >= 0) candidates.push(shortIdx);
    }
  }
  const aspectTailMatch = afterMarker.match(/(?:^|\.\s+)((?:Vertical|Horizontal|Square)\s+\d+:\d+\b.*|--ar\s+\d+:\d+.*)$/i);
  if (aspectTailMatch && aspectTailMatch.index !== undefined) {
    const matchStart = aspectTailMatch.index;
    const adjust = afterMarker.slice(matchStart).startsWith('. ') ? 2 : 0;
    candidates.push(matchStart + adjust);
  }
  if (candidates.length > 0) {
    const splitAt = Math.min(...candidates);
    const rawDetails = afterMarker.slice(0, splitAt).replace(/[\s.]+$/, '');
    const sep = afterMarker.slice(rawDetails.length, splitAt);
    return {
      body,
      hasDetails: true,
      detailsText: rawDetails,
      trailingStyle: `${sep}${afterMarker.slice(splitAt)}`,
    };
  }

  return {
    body,
    hasDetails: true,
    detailsText: afterMarker,
    trailingStyle: '',
  };
}

function splitDetailsEntriesWithDelimiter(detailsText: string): {
  segments: string[];
  delimiter: string;
} {
  const hasSemi = /;\s+/.test(detailsText);
  if (hasSemi) {
    return { segments: detailsText.split(/;\s*/), delimiter: '; ' };
  }
  // promptCompiler.ts joins Details entries with ". " (each entry starts with "Label: ...")
  return {
    segments: detailsText.split(/\.\s+(?=[A-Z][^:.]*:\s*)/),
    delimiter: '. ',
  };
}

function replaceDetailsEntry(
  prompt: string,
  targetLabel: string,
  nextLabel: string,
  nextLock: string,
  styleTag?: string
): string {
  const parts = splitPromptDetails(prompt, styleTag);
  if (!parts.hasDetails) return prompt;
  const { segments, delimiter } = splitDetailsEntriesWithDelimiter(parts.detailsText);
  let foundTarget = false;
  let hasNextLabel = false;
  const nextLabelLow = nextLabel.toLowerCase();
  const targetLabelLow = targetLabel.toLowerCase();
  const updated: string[] = [];
  for (const seg of segments) {
    const colonIdx = seg.indexOf(':');
    if (colonIdx === -1) {
      if (seg.trim()) updated.push(seg.trim());
      continue;
    }
    const label = seg.slice(0, colonIdx).trim();
    const labelLow = label.toLowerCase();
    if (labelLow === nextLabelLow) {
      hasNextLabel = true;
      updated.push(seg.trim().replace(/\.+$/, ''));
    } else if (labelLow === targetLabelLow) {
      foundTarget = true;
      if (nextLock.trim()) {
        updated.push(`${nextLabel}: ${nextLock.trim().replace(/\.+$/, '')}`);
      }
    } else {
      updated.push(seg.trim().replace(/\.+$/, ''));
    }
  }
  if (!foundTarget) return prompt;
  const deduped = hasNextLabel
    ? updated.filter((seg, idx) => {
        const colonIdx = seg.indexOf(':');
        if (colonIdx === -1) return true;
        const lbl = seg.slice(0, colonIdx).trim().toLowerCase();
        if (lbl !== nextLabelLow) return true;
        return updated.findIndex((other) => other.toLowerCase().startsWith(`${nextLabelLow}:`)) === idx;
      })
    : updated;
  return `${parts.body}Details: ${deduped.join(delimiter)}${parts.trailingStyle}`;
}

const META_LOCK_TERM =
  '(?:thematic|metaphorical|abstract|symbolic|conceptual|unknown|n\\/a|none|tbd|placeholder|unspecified|generic|various)';
const META_LOC_RE = new RegExp(
  `^${META_LOCK_TERM}(?:\\s*[/,;\\-]+\\s*${META_LOCK_TERM})*\\.?$`,
  'i'
);

const STYLE_BOILERPLATE_SIGNAL_RE =
  /\b(?:low[-\s]?poly|retro|pixelated|ps1|playstation|3d\s+render(?:ing)?|cel[-\s]?shaded|watercolou?r|anime\s+style|oil\s+painting|comic\s+book|claymation|stylized|aesthetics?|graphics?|shading|vertex\s+geometry|jagged\s+geometric\s+edges|polygonal)\b/i;

const STYLE_SENTENCE_ACTION_GUARD_RE =
  /\b(?:holds?|holding|stands?|standing|walks?|walking|runs?|running|sits?|sitting|reaches?|reaching|opens?|closes?|looks?|looking|gazes?|gazing|moves?|moving|flies?|flying|falls?|falling|crashes?|glows?|glowing|pulses?|pulsing|drifts?|drifting|displays?|shows?|watches?|watching|lifts?|pulls?|pushes?|grips?|gripping|anchors?|catches?|fills?|rests?|hangs?|leans?|kneels?|spins?|turns?|emits?|fades?|begins?|starts?)\b/i;

function stripInlineDuplicateStyleSentences(prompt: string, bible: StoryBible): string {
  const detailsIdx = prompt.search(/\bDetails:\s*/);
  const styleTailAnchor = bible.styleTag?.trim().replace(/\.+$/, '');
  const lowerPrompt = prompt.toLowerCase();
  const ciStyleIdx =
    styleTailAnchor && styleTailAnchor.length >= 8
      ? lowerPrompt.lastIndexOf(styleTailAnchor.toLowerCase())
      : -1;
  const aspectIdx = prompt.search(/\b(?:Vertical|Horizontal|Square)\s+\d+:\d+\b|--ar\s+\d+:\d+/i);
  const hasDetails = detailsIdx !== -1;
  const tailIdx = hasDetails
    ? detailsIdx
    : ciStyleIdx > 0
      ? ciStyleIdx
      : aspectIdx > 0
        ? aspectIdx
        : -1;
  if (tailIdx <= 0) return prompt;

  const head = prompt.slice(0, tailIdx);
  const tail = prompt.slice(tailIdx);
  const sentences = head.match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g);
  if (!sentences || sentences.length <= 1) return prompt;

  const isPureStyleSentence = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed.split(/\s+/).length > 24) return false;
    const matchesStyleSignal =
      STYLE_BOILERPLATE_SIGNAL_RE.test(trimmed) ||
      /\b(?:sharp|flat)\s+lighting\b/i.test(trimmed);
    if (!matchesStyleSignal) return false;
    if (STYLE_SENTENCE_ACTION_GUARD_RE.test(trimmed)) return false;
    const cueCount = (
      trimmed.match(
        /\b(?:low[-\s]?poly|retro|pixelated|ps1|playstation|3d|render(?:ing)?|cel[-\s]?shaded|watercolou?r|anime|oil\s+painting|comic|claymation|stylized|aesthetics?|style|graphics?|shading|vertex|geometry|polygonal|textures?|edges?|sharp|flat|lighting)\b/gi
      ) || []
    ).length;
    return cueCount >= 2 || /\b(?:aesthetic|style|graphics|rendering)\b/i.test(trimmed);
  };

  const tailHasStyle = STYLE_BOILERPLATE_SIGNAL_RE.test(tail);
  // When neither Details: nor styleTag anchor carries the style, keep the final style sentence and strip earlier duplicates
  const lastStyleIdx = !tailHasStyle
    ? sentences.reduce((acc, s, i) => (i > 0 && isPureStyleSentence(s) ? i : acc), -1)
    : -1;
  if (!tailHasStyle && lastStyleIdx <= 0) return prompt;
  if (!tailHasStyle) {
    const styleCount = sentences.reduce(
      (acc, s, i) => acc + (i > 0 && isPureStyleSentence(s) ? 1 : 0),
      0
    );
    if (styleCount < 2) return prompt;
  }

  const cleaned = sentences.filter((raw, idx) => {
    // Never strip the opening shot/angle/location header sentence
    if (idx === 0) return true;
    if (!tailHasStyle && idx === lastStyleIdx) return true;
    return !isPureStyleSentence(raw);
  });

  if (cleaned.length === sentences.length) return prompt;
  return `${cleaned.join('').replace(/\s{2,}/g, ' ').trim()} ${tail.trimStart()}`;
}

function dedupeCanonicalDepthTags(text: string): string {
  return text
    .replace(
      /\b((?:foreground|midground|background)\s+(?:left|right|center)),\s*(?:background\s+midground|foreground\s+bottom|background\s+edges|of\s+(?:the\s+)?frame|position),\s*/gi,
      '$1, '
    )
    .replace(
      /\b(?:midground|background)\s+(?:left|right|center),\s*foreground\s+extreme,\s*/gi,
      'foreground center, '
    )
    .replace(/,\s*(?:background\s+wide|position),\s*/gi, ', ')
    .replace(
      /\b((?:foreground|midground|background)\s+(?:left|right|center)),\s*extreme\s+focusing\b/gi,
      '$1, extreme focus'
    );
}

function normalizeMidSentenceCapitalizedThe(text: string, bible: StoryBible): string {
  const roleTokens = new Set([
    'resident', 'craftsman', 'artisan', 'traveler', 'librarian', 'apprentice',
    'researcher', 'doctor', 'scientist', 'observer', 'protagonist', 'keeper',
    'worker', 'pilot', 'detective', 'baker', 'guard', 'soldier', 'astronaut',
  ]);
  for (const member of bible.cast || []) {
    for (const tok of (member.name || '').toLowerCase().split(/\s+/)) {
      if (tok.length >= 4 && tok !== 'the') roleTokens.add(tok);
    }
  }
  const rolePattern = Array.from(roleTokens).map(escapeHealRegex).join('|');
  return text
    .replace(
      /\b(focusing\s+on|focused\s+on|gazing\s+at|watching|toward|towards|and|with|by|from|into|over|under|through)\s+The\s+([a-z])/g,
      '$1 the $2'
    )
    .replace(
      new RegExp(`\\b(and|with|of|on|at|to|by|from|toward|towards)\\s+The\\s+((?:${rolePattern})(?:'s)?)\\b`, 'gi'),
      (_m, prep: string, role: string) => `${prep} the ${role}`
    )
    .replace(/\b(\d+-year-old\s+(?:male|female))\s+The\s+([A-Z])/g, '$1 $2')
    .replace(/\bglobal\s+view\s+of\s+The\b/g, 'global view as the')
    .replace(
      /\b((?:foreground|midground|background)\s+(?:left|right|center),\s+)(He|She|They)\s+([a-z])/g,
      (_m, prefix: string, pron: string, nextCh: string) =>
        `${prefix}${pron.toLowerCase()} ${nextCh}`
    );
}

const COMMA_CLAUSE_STARTERS_RE =
  /,\s*((?:Bright|Dense|Warm|Cool|Cold|Dim|Soft|Hard|Sharp|Neon|Dark|Deep|Infinite|Golden|Silver|Shimmering|Glowing|Faint|Pale|Heavy|Thin|Thick|Low|Constant|Trajectories|Shadows|Particles|Beams|Rays|Dust|Smoke|Mist)\s+[a-z][a-z\s-]{2,})/g;

function repairCommaClauseSplices(text: string): string {
  return text
    .replace(/\b(while|as|and|but),\s+([A-Z][a-z]+)/g, '. $2')
    .replace(/([a-z0-9]),\s+(He|She|They|Inside|At)\s+(?=[a-z])/g, '$1. $2 ')
    .replace(
      /(\b(?:feather|feathers|carcass|counter|table|desk|vial|blade|roast|platter|plate|tools?|tray|vat|floor|wall|door|window|chair|bed|sofa|hands?|eyes?|face|head|body|frame|screen|page|book|quill|ink|smoke|mist|fog|steam|glow|light|shadow|edge|rim|surface|glass|metal|slate|wood|stone|paper|parchment|robe|coat|shirt|suit|jacket|dress|boots?|shoes?|left|right|center|back|front|away|out|down|up)),\s+(The)\s+(?=[a-z]|[A-Z][a-z]+\s+(?:[a-z]|of\b))/g,
      '$1. $2 '
    )
    .replace(
      /\b(in\s+the\s+air|on\s+the\s+ground|across\s+the\s+floor|against\s+the\s+wall|above\s+the\s+table)\s+((?:Golden|Warm|Cool|Cold|Dim|Soft|Bright|Pale|Harsh|Morning|Afternoon|Evening)\s+[a-z]+\s+light\b)/g,
      '$1. $2'
    )
    .replace(COMMA_CLAUSE_STARTERS_RE, (full, clause: string) => {
      // Only promote to a sentence break when the starter clearly introduces an independent visual phrase (2+ lowercase tail words)
      const tailWords = clause.trim().split(/\s+/).slice(1);
      if (tailWords.length < 2) return full;
      // Do not break comma-separated noun lists that end with a bare adjective like "warm glow,"
      return `. ${clause}`;
    });
}

function cleanDuplicateModifiersAndGrammar(text: string): string {
  return text
    .replace(
      /\b(red|blue|green|yellow|orange|purple|brown|black|white|grey|gray|gold|silver|still|dark|bright|pale|cold|warm)\s+(?:and\s+)?(?:(?:perfectly|completely|totally)\s+)?\1\b/gi,
      '$1'
    )
    .replace(
      /\b((?:pale|soft|warm|cool|bright|dim)\s+(?:blue|cyan|orange|amber|red|yellow|green|purple|violet|gold))\s+((?:pale|soft|warm|cool|bright|dim)\s+(?:blue|cyan|orange|amber|red|yellow|green|purple|violet|gold))\s+(lights?|lighting|glow)\b/gi,
      '$1 and $2 $3'
    )
    .replace(/\bwith\s+([a-z][a-z\s-]{1,32}?)\s+and\s+with\s+/gi, 'with $1 and ')
    .replace(
      /\btotal\s+(relaxed|still|calm|dark|silent|empty|blank|frozen)\b/gi,
      'totally $1'
    )
    .replace(
      /\b(begins?|starts?|continues?|tries?|attempts?)\s+to\s+([a-z]{3,}at)ed\b/gi,
      '$1 to $2e'
    )
    .replace(/\b([a-z]+)\s+aesthetics\.(?=\s|$)/gi, '$1.')
    .replace(
      /\b((?:boots?|shoes?|loafers?|sneakers?|sandals?|feet|foot|ankles?)[^.]*?soles?),\s*(?:forward\s+posture,\s*)?strained\s+face\b/gi,
      '$1'
    )
    .replace(/\b(pose|stance|posture|gesture)\s+that,\s+/gi, '$1, ')
    .replace(/\b(that|which)\s+vibration\s+(faintly|slightly|softly|sharply|gently|rapidly|slowly|visibly)\b/gi, '$1 vibrate $2')
    .replace(/\bfaintly\s+steadily\b/gi, 'faintly')
    .replace(
      /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(faces?|stands?|looks?|turns?)\s+([^,.]{1,32}),\s+\1\s+(holds?|stands?|glances?|stares?|keeps?|maintains?)\b/g,
      '$1 $2 $3, and $4'
    );
}

/**
 * 0-Call deterministic post-compile auto-healer.
 * Runs in BOTH Low-Call ON and OFF modes to eliminate structural contradictions
 * (single-scene location whiplash, exterior indoor-light headers, interior facade leaks,
 * and garment color drift) without spending any API calls.
 */
export function healCompiledScenesDeterministically(
  scenes: Scene[],
  bible: StoryBible
): Scene[] {
  if (!scenes || scenes.length === 0) return scenes;
  const locById = new Map((bible.locations || []).map((l) => [l.id, l]));
  const locByNameLow = new Map((bible.locations || []).map((l) => [l.name.toLowerCase(), l]));
  const castById = new Map((bible.cast || []).map((c) => [c.id, c]));
  const contractByScene = new Map(
    (bible.sceneContracts || []).map((c) => [c.sceneIndex, c])
  );

  const cumulativeNarrationByScene = new Map<number, string>();
  let runningNarration = '';
  for (const sc of scenes) {
    runningNarration = `${runningNarration} ${sc.narratorLine || ''}`.trim();
    cumulativeNarrationByScene.set(sc.index, runningNarration);
  }

  return scenes.map((sc) => {
    const beats = sc.beats || [];
    if (beats.length === 0) return sc;

    // Determine dominant location for single-scene whiplash healing
    let dominantLocId: string | undefined;
    const allowWhiplashHeal =
      beats.length >= 3 && !SINGLE_SCENE_TRANSITION_RE.test(sc.narratorLine || '');
    if (allowWhiplashHeal) {
      const counts = new Map<string, number>();
      for (const b of beats) {
        if (b.locationId && locById.has(b.locationId)) {
          counts.set(b.locationId, (counts.get(b.locationId) || 0) + 1);
        }
      }
      if (counts.size > 1) {
        const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        if (sorted[0][1] > sorted[1][1]) {
          dominantLocId = sorted[0][0];
        } else {
          const contractLocId = contractByScene.get(sc.index)?.locationId;
          if (contractLocId && counts.has(contractLocId)) {
            dominantLocId = contractLocId;
          }
        }
      }
    }

    const domLoc = dominantLocId ? locById.get(dominantLocId) : undefined;
    const domType = domLoc ? inferLocationType(domLoc, bible) : undefined;

    // Pre-pass: content-grounded location re-anchoring within a multi-location scene with no transition cue
    // Fixes cases like Scene 3 beats labeled "Inside Dining Room" whose action bodies describe "surgical station" / "slate counter" / "kitchen walls"
    const WHIPLASH_STOPWORDS = new Set([
      'room', 'area', 'space', 'place', 'zone', 'hall', 'wall', 'walls', 'floor', 'door', 'doors',
      'window', 'windows', 'with', 'from', 'that', 'this', 'under', 'into', 'onto', 'over',
      'wide', 'long', 'high', 'dark', 'deep', 'warm', 'cool', 'soft', 'bright', 'white', 'black',
      'grey', 'gray', 'metal', 'wood', 'wooden', 'glass', 'surface', 'table', 'station', 'prep',
      'light', 'lights', 'fixed', 'elements',
    ]);
    const getLocTokens = (loc: (typeof bible.locations)[number], includeVisual: boolean): string[] => {
      const src = includeVisual ? `${loc.name} ${loc.visualLock || ''}` : loc.name;
      return Array.from(
        new Set(
          src
            .toLowerCase()
            .split(/[^a-z]+/)
            .filter((t) => t.length >= 4 && !WHIPLASH_STOPWORDS.has(t))
        )
      );
    };
    const sceneLocIds = Array.from(
      new Set(beats.map((b) => b.locationId).filter((id): id is string => Boolean(id && locById.has(id))))
    );
    const reanchoredLocIds = beats.map((b) => b.locationId);
    if (allowWhiplashHeal && sceneLocIds.length > 1) {
      for (let i = 0; i < beats.length; i++) {
        const b = beats[i];
        const currId = b.locationId;
        if (!currId || !locById.has(currId)) continue;
        const currLoc = locById.get(currId)!;
        const promptRaw = b.imagePrompt || '';
        const isStamp =
          /stamp|title/i.test(b.visualJob || '') ||
          Boolean(b.yearStamp) ||
          /\b(?:title\s+card|year\s+stamp|date\s+stamp)\b/i.test(promptRaw);
        if (isStamp) continue;
        const spanLow = (b.textSpan || '').toLowerCase();
        if (currLoc.name.length >= 3 && spanLow.includes(currLoc.name.toLowerCase())) continue;
        const bodyNoHeader = (promptRaw.split(/\bDetails:\s*/i)[0] || '')
          .replace(/^.*?\b(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*/i, '')
          .toLowerCase();
        if (!bodyNoHeader) continue;
        const currVisToks = getLocTokens(currLoc, true);
        const currHits = currVisToks.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(bodyNoHeader)).length;
        if (currHits > 0) continue;
        let bestAltId: string | undefined;
        let bestAltScore = 0;
        for (const candId of sceneLocIds) {
          if (candId === currId) continue;
          const candLoc = locById.get(candId)!;
          const nameToks = getLocTokens(candLoc, false);
          const visToks = getLocTokens(candLoc, true);
          const nameHits = nameToks.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(bodyNoHeader)).length;
          const visHits = visToks.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(bodyNoHeader)).length;
          const score = nameHits * 2 + visHits;
          if ((nameHits >= 1 || visHits >= 2) && score > bestAltScore) {
            bestAltScore = score;
            bestAltId = candId;
          }
        }
        if (bestAltId) {
          reanchoredLocIds[i] = bestAltId;
        }
      }
      // Second sandwich pass over content-grounded IDs (catches bridging beats like S3B5 between S3B4 and S3B6)
      for (let i = 1; i < reanchoredLocIds.length - 1; i++) {
        const prevId = reanchoredLocIds[i - 1];
        const nextId = reanchoredLocIds[i + 1];
        const currId = reanchoredLocIds[i];
        if (prevId && nextId && prevId === nextId && currId !== prevId && locById.has(prevId)) {
          const currLoc = currId ? locById.get(currId) : undefined;
          const spanLow = (beats[i].textSpan || '').toLowerCase();
          if (!currLoc || !(currLoc.name.length >= 3 && spanLow.includes(currLoc.name.toLowerCase()))) {
            reanchoredLocIds[i] = prevId;
          }
        }
      }
    }

    const healedBeats = beats.map((beat, beatArrIdx) => {
      let nextLighting = beat.lighting;
      let nextPrompt = beat.imagePrompt || '';
      if (!nextPrompt.trim()) return beat;

      let nextLocationId = beat.locationId;
      let nextView = beat.view;
      let nextDetailsEntries = beat.detailsEntries
        ? beat.detailsEntries.map((entry) => ({ ...entry }))
        : undefined;

      // 1. Heal single-scene location whiplash: A→B→A sandwiched blips AND content-grounded mislabeled beats
      const isStampOrTitleBeat =
        /stamp|title/i.test(beat.visualJob || '') ||
        Boolean(beat.yearStamp) ||
        /\b(?:title\s+card|year\s+stamp|date\s+stamp)\b/i.test(nextPrompt);
      const prevBeatLocId = beatArrIdx > 0 ? reanchoredLocIds[beatArrIdx - 1] : undefined;
      const nextBeatLocId =
        beatArrIdx < beats.length - 1 ? reanchoredLocIds[beatArrIdx + 1] : undefined;
      const contentTargetId = reanchoredLocIds[beatArrIdx];
      const hasContentReanchor = Boolean(
        contentTargetId && beat.locationId && contentTargetId !== beat.locationId && locById.has(contentTargetId)
      );
      const targetLocForHeal = hasContentReanchor
        ? locById.get(contentTargetId!)
        : domLoc;
      const targetTypeForHeal = targetLocForHeal
        ? inferLocationType(targetLocForHeal, bible)
        : domType;
      const isSandwichedWhiplash = Boolean(
        targetLocForHeal && prevBeatLocId === targetLocForHeal.id && nextBeatLocId === targetLocForHeal.id
      );
      if (
        !isStampOrTitleBeat &&
        (hasContentReanchor || isSandwichedWhiplash) &&
        targetLocForHeal &&
        targetTypeForHeal &&
        beat.locationId &&
        beat.locationId !== targetLocForHeal.id &&
        locById.has(beat.locationId)
      ) {
        const minLoc = locById.get(beat.locationId)!;
        const beatSpanLow = (beat.textSpan || '').toLowerCase();
        const mentionsMinLoc =
          minLoc.name.length >= 3 && beatSpanLow.includes(minLoc.name.toLowerCase());
        if (!mentionsMinLoc) {
          const domLoc = targetLocForHeal;
          const domType = targetTypeForHeal;
          nextLocationId = domLoc.id;
          if (nextView !== 'detail') {
            nextView = domType;
          }
          const headerRe = /^(Inside|At)\s+[^,]+?(?=\s+under\s+|,|$)/i;
          if (headerRe.test(nextPrompt)) {
            nextPrompt = nextPrompt.replace(
              headerRe,
              `${domType === 'interior' ? 'Inside' : 'At'} ${domLoc.name}`
            );
          } else {
            const midHeaderRe = /(,\s*)(Inside|At)\s+[^,]+?(?=\s+under\s+|,)/i;
            if (midHeaderRe.test(nextPrompt)) {
              nextPrompt = nextPrompt.replace(
                midHeaderRe,
                `$1${domType === 'interior' ? 'Inside' : 'At'} ${domLoc.name}`
              );
            }
          }
          const domLock =
            selectLocationLockForView(
              targetLocForHeal,
              nextView || targetTypeForHeal,
              beat.lighting,
              sc.index,
              beat.beatIndex,
              ''
            ) ||
            targetLocForHeal.interiorLock ||
            targetLocForHeal.visualLock ||
            '';
          const cleanDomLock = domLock.trim();
          nextPrompt = replaceDetailsEntry(
            nextPrompt,
            minLoc.name,
            targetLocForHeal.name,
            cleanDomLock,
            bible.styleTag
          );
          if (nextDetailsEntries) {
            const minNameLow = minLoc.name.toLowerCase();
            const domNameLow = targetLocForHeal.name.toLowerCase();
            const hasDom = nextDetailsEntries.some((e) => e.label.toLowerCase() === domNameLow);
            nextDetailsEntries = nextDetailsEntries
              .map((entry) => {
                if (entry.label.toLowerCase() !== minNameLow) return entry;
                if (hasDom) return null;
                return { label: targetLocForHeal.name, lock: cleanDomLock || entry.lock };
              })
              .filter((e): e is { label: string; lock: string } => Boolean(e));
          }
        }
      }

      // 2. Fix "indoor light" on exterior "At <Location>" headers
      nextPrompt = nextPrompt.replace(
        /(\bAt\s+[^,]+?\s+under\s+[^,]*?)\bindoor\s+light(?:ing)?\b/i,
        '$1outdoor daylight'
      );

      // 3. Fix interior Details: facade leaks on "Inside <Room>" beats
      const insideHeaderMatch = nextPrompt.match(/(?:^|,\s*)Inside\s+([^,]+?)(?:\s+under\s+|,)/i);
      if (insideHeaderMatch) {
        const headerLocName = insideHeaderMatch[1].trim();
        const headerLoc =
          (nextLocationId ? locById.get(nextLocationId) : undefined) ||
          locByNameLow.get(headerLocName.toLowerCase());
        const parts = splitPromptDetails(nextPrompt, bible.styleTag);
        if (
          parts.hasDetails &&
          headerLoc &&
          headerLoc.exteriorLock?.trim() &&
          headerLoc.interiorLock?.trim() &&
          headerLoc.exteriorLock.trim().toLowerCase() !== headerLoc.interiorLock.trim().toLowerCase()
        ) {
          const extTrim = headerLoc.exteriorLock.trim().replace(/\.+$/, '');
          const intTrim = headerLoc.interiorLock.trim().replace(/\.+$/, '');
          const extRx = new RegExp(
            `(${escapeHealRegex(headerLoc.name)}\\s*:\\s*)${escapeHealRegex(extTrim)}(?=\\s*(?:\\.|;|$))`,
            'i'
          );
          if (extRx.test(parts.detailsText)) {
            const fixedDet = parts.detailsText.replace(extRx, `$1${intTrim}`);
            nextPrompt = `${parts.body}Details: ${fixedDet}${parts.trailingStyle}`;
            if (nextDetailsEntries) {
              nextDetailsEntries = nextDetailsEntries.map((entry) =>
                entry.label.toLowerCase() === headerLoc.name.toLowerCase() &&
                entry.lock.trim().replace(/\.+$/, '').toLowerCase() === extTrim.toLowerCase()
                  ? { ...entry, lock: intTrim }
                  : entry
              );
            }
          }
        }
        const partsAfterExtSwap = splitPromptDetails(nextPrompt, bible.styleTag);
        if (partsAfterExtSwap.hasDetails && INTERIOR_FACADE_LEAK_RE.test(partsAfterExtSwap.detailsText)) {
          const fallbackRaw = headerLoc
            ? selectLocationLockForView(
                headerLoc,
                'interior',
                beat.lighting,
                sc.index,
                beat.beatIndex,
                ''
              ) ||
              headerLoc.interiorLock ||
              headerLoc.visualLock ||
              ''
            : '';
          const cleanFallback = fallbackRaw
            .replace(/\b(?:house\s+exterior|exterior\s+with\s+brick\s+walls|building\s+facade)\b/gi, '')
            .replace(/,\s*,/g, ',')
            .replace(/^[\s,]+|[\s,]+$/g, '')
            .trim();
          const targetLocLow = (headerLoc?.name || headerLocName).toLowerCase();
          const { segments: rawSegments, delimiter } = splitDetailsEntriesWithDelimiter(
            parts.detailsText
          );
          const segments = rawSegments.map((seg) => {
            const colonIdx = seg.indexOf(':');
            if (colonIdx === -1) return seg;
            const label = seg.slice(0, colonIdx).trim();
            const lock = seg.slice(colonIdx + 1).trim();
            if (!INTERIOR_FACADE_LEAK_RE.test(lock)) return seg;
            if (label.toLowerCase() === targetLocLow || locByNameLow.has(label.toLowerCase())) {
              const stripped = lock
                .replace(/\b(?:house\s+exterior|exterior\s+with\s+brick\s+walls|building\s+facade)\b/gi, '')
                .replace(/\s*,\s*,\s*/g, ', ')
                .replace(/^[\s,;]+|[\s,;]+$/g, '')
                .trim();
              const replacement = stripped.length >= 12 ? stripped : cleanFallback;
              return replacement ? `${label}: ${replacement}` : `${label}: interior room walls and fixtures`;
            }
            return seg;
          });
          nextPrompt = `${parts.body}Details: ${segments.join(delimiter)}${parts.trailingStyle}`;
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) => {
              if (!INTERIOR_FACADE_LEAK_RE.test(entry.lock)) return entry;
              const stripped = entry.lock
                .replace(/\b(?:house\s+exterior|exterior\s+with\s+brick\s+walls|building\s+facade)\b/gi, '')
                .replace(/\s*,\s*,\s*/g, ', ')
                .replace(/^[\s,;]+|[\s,;]+$/g, '')
                .trim();
              return {
                ...entry,
                lock: stripped.length >= 12 ? stripped : cleanFallback || 'interior room walls and fixtures',
              };
            });
          }
        }
      }

      // 4. Heal garment color drift against locked cast traits
      const activeCast = (beat.castIds || [])
        .map((id) => castById.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const matchedCast =
        activeCast.length > 0
          ? activeCast
          : (bible.cast || []).filter((member) => {
              const nameParts = member.name.trim().split(/\s+/).filter(Boolean);
              if (nameParts.length === 0) return false;
              return new RegExp(`\\b${nameParts.map((p) => escapeHealRegex(p)).join('\\s*')}\\b`, 'i').test(
                nextPrompt
              );
            });
      // Also include any other declared cast member mentioned with flexible spacing (e.g. "Sponge Bob" <-> "SpongeBob")
      const expandedMatchedCast = [...matchedCast];
      for (const member of bible.cast || []) {
        if (expandedMatchedCast.some((c) => c.id === member.id)) continue;
        const nameParts = member.name.trim().split(/\s+/).filter(Boolean);
        if (nameParts.length === 0) continue;
        if (
          new RegExp(`\\b${nameParts.map((p) => escapeHealRegex(p)).join('\\s*')}\\b`, 'i').test(
            nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt
          )
        ) {
          expandedMatchedCast.push(member);
        }
      }
      if (expandedMatchedCast.length > 0) {
        const parts = splitPromptDetails(nextPrompt, bible.styleTag);
        const castInDetailsOrBody = parts.hasDetails
          ? expandedMatchedCast.filter((member) => {
              const nameParts = member.name.trim().split(/\s+/).filter(Boolean);
              const nameRx = new RegExp(`\\b${nameParts.map((p) => escapeHealRegex(p)).join('\\s*')}\\b`, 'i');
              return nameRx.test(parts.body) || nameRx.test(parts.detailsText);
            })
          : [];
        const guardCastPool = castInDetailsOrBody.length > 0 ? castInDetailsOrBody : expandedMatchedCast;
        const healedBody = enforceGarmentColorConsistency(parts.body, guardCastPool);
        if (parts.hasDetails) {
          const { segments: rawSegments, delimiter } = splitDetailsEntriesWithDelimiter(
            parts.detailsText
          );
          const healedSegments = rawSegments.map((seg) => {
            const colonIdx = seg.indexOf(':');
            if (colonIdx === -1) return seg;
            const label = seg.slice(0, colonIdx).trim();
            const lock = seg.slice(colonIdx + 1);
            const memberMatch = expandedMatchedCast.find(
              (m) => m.name.toLowerCase().replace(/\s+/g, '') === label.toLowerCase().replace(/\s+/g, '')
            );
            if (!memberMatch) return seg;
            const healedLock = enforceGarmentColorConsistency(lock, [memberMatch]);
            return `${label}:${healedLock}`;
          });
          nextPrompt = `${healedBody}Details: ${healedSegments.join(delimiter)}${parts.trailingStyle}`;
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) => {
              const memberMatch = matchedCast.find(
                (m) => m.name.toLowerCase() === entry.label.toLowerCase()
              );
              if (!memberMatch) return entry;
              return {
                ...entry,
                lock: enforceGarmentColorConsistency(entry.lock, [memberMatch]),
              };
            });
          }
        } else {
          nextPrompt = healedBody;
        }
      }

      // 5. Flip "Inside <Loc>" -> "At <Loc>" when action body clearly shows outdoor street/sidewalk/park/storefront
      let nextShotType = beat.shotType;
      let nextCameraAngle = beat.cameraAngle;
      let nextCastIds = beat.castIds ? [...beat.castIds] : undefined;
      let nextVisibleIds = beat.visibleIds ? [...beat.visibleIds] : undefined;
      const bodyPartInitial = splitPromptDetails(nextPrompt, bible.styleTag).body;
      const OUTDOOR_STREET_PARK_RE =
        /\b(?:concrete\s+sidewalk|cracked\s+sidewalk|gritty\s+sidewalk|open\s+city\s+sidewalk|sidewalk\s+tiles?|paved\s+city\s+street|city\s+street|park\s+pathway|park\s+greenery|park\s+entrance|outside\s+the\s+[^.,;]{1,35}\b(?:entrance|door|storefront|building|shop)|before\s+the\s+[^.,;]{1,35}\bfacade|city\s+skyline)\b/i;
      const INDOOR_RACK_OR_FURNITURE_RE =
        /\b(?:clothing\s+racks?|crowded\s+clothing|checkout\s+counter|check-out\s+counter|bedroom|living\s+room|kitchen\s+counter|bed\s+frame|office\s+desk|cubicle\s+walls?)\b/i;
      const FURNITURE_SURFACE_LOC_RE =
        /\b(?:dining\s+table|prep\s+table|coffee\s+table|side\s+table|worktable|workbench|work\s+bench|counter|desk|altar|podium|bench|shelf|shelves|bed|sofa|couch|chair|stool|bar\s+counter|grill)\s*$/i;
      const ROOM_CONTAINER_LOC_RE =
        /\b(?:room|kitchen|hall|hallway|shop|store|cafe|bakery|diner|office|bedroom|bathroom|lobby|garage|attic|basement|cabin|station|house|apartment)\b/i;
      const insideOutdoorMatch = nextPrompt.match(/(?:^|,\s*)Inside\s+([^,]+?)(?=\s+under\s+|,)/i);
      if (
        insideOutdoorMatch &&
        OUTDOOR_STREET_PARK_RE.test(bodyPartInitial) &&
        !INDOOR_RACK_OR_FURNITURE_RE.test(bodyPartInitial)
      ) {
        const hdrName = insideOutdoorMatch[1].trim();
        const hdrLoc =
          (nextLocationId ? locById.get(nextLocationId) : undefined) ||
          locByNameLow.get(hdrName.toLowerCase());
        nextPrompt = nextPrompt.replace(
          /((?:^|,\s*))Inside\s+([^,]+?)(?=\s+under\s+|,)/i,
          '$1At $2'
        );
        if (nextView !== 'detail') nextView = 'exterior';
        nextPrompt = nextPrompt.replace(
          /(\bAt\s+[^,]+?\s+under\s+[^,]*?)\bindoor\s+light(?:ing)?\b/i,
          '$1outdoor daylight'
        );
        if (hdrLoc?.exteriorLock?.trim()) {
          nextPrompt = replaceDetailsEntry(
            nextPrompt,
            hdrLoc.name,
            hdrLoc.name,
            hdrLoc.exteriorLock.trim(),
            bible.styleTag
          );
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) =>
              entry.label.toLowerCase() === hdrLoc.name.toLowerCase()
                ? { ...entry, lock: hdrLoc.exteriorLock!.trim() }
                : entry
            );
          }
        }
      } else if (
        insideOutdoorMatch &&
        FURNITURE_SURFACE_LOC_RE.test(insideOutdoorMatch[1].trim()) &&
        !ROOM_CONTAINER_LOC_RE.test(insideOutdoorMatch[1].trim())
      ) {
        // Furniture/surfaces take "At", never "Inside" (e.g. "Inside Dining Table" -> "At Dining Table")
        nextPrompt = nextPrompt.replace(
          /((?:^|,\s*))Inside\s+([^,]+?)(?=\s+under\s+|,)/i,
          '$1At $2'
        );
      }

      // 6. Strip phantom unmentioned cast & prop entries from Details: (stops signature/pose false positives)
      {
        const parts = splitPromptDetails(nextPrompt, bible.styleTag);
        if (parts.hasDetails) {
          const actionText = parts.body
            .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
            .replace(/^(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*/i, '');
          const actionLow = actionText.toLowerCase();
          const hasAnyHumanCue =
            /\b(?:he|she|his|her|him|they|their|man|woman|male|female|boy|girl|figure|figures|person|people|citizens?|dwellers?|elite|soldiers?|astronauts?|protagonist|boss|shopper|worker|crew|traveler|clockmaker|hands?|fingers?|face|eyes?|feet|boots?|shoes?|kneels?|kneeling|stands?|standing|walks?|walking|sits?|sitting|holds?|holding|reaches?|reaching|gazes?|gazing|peers?|peering)\b/i.test(
              actionText
            );
          const castMatchesName = (m: (typeof bible.cast)[number]): boolean => {
            if (new RegExp(`\\b${escapeHealRegex(m.name)}\\b`, 'i').test(actionText)) return true;
            const toks = m.name
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((t) => t.length >= 4 && !/^(?:young|old|the|man|woman|male|female)$/.test(t));
            return toks.some((tok) => new RegExp(`\\b${escapeHealRegex(tok)}\\b`, 'i').test(actionLow));
          };
          const namedCastMembers = (bible.cast || []).filter(castMatchesName);
          const GENERIC_PROP_TOKENS = new Set([
            'dark', 'light', 'worn', 'faded', 'small', 'large', 'thick', 'thin', 'wooden',
            'leather', 'metal', 'iron', 'brass', 'steel', 'glass', 'old', 'new', 'ancient',
            'cracked', 'vintage', 'woven', 'heavy', 'rusted', 'brass',
          ]);
          const PROP_SYNONYM_MAP: Array<[RegExp, RegExp]> = [
            [/\bloafer|shoe/i, /\b(?:loafers?|shoes?|footwear|soles?|heels?|toes?)\b/i],
            [/\bbook\b/i, /\b(?:book|hardcover|edition|pages?|title\s+page|cover)\b/i],
            [/\bpulley|elevator\b/i, /\b(?:pulley|pulleys|elevator|crate|hoist|rope|ropes|platform\s+suspended)\b/i],
            [/\bglider|suit\b/i, /\b(?:glider|suit|wing|wings|membrane|harness|canvas)\b/i],
            [/\bmusic\s+box\b/i, /\b(?:music\s+box|lid|comb\s+teeth|key)\b/i],
            [/\bpocket\s+watch\b/i, /\b(?:watch|timepiece|gears?|dial)\b/i],
            [/\bmailbox\b/i, /\b(?:mailbox|slot|flap|letter)\b/i],
            [/\bmug\b/i, /\b(?:mug|cup|coffee|handle|stain)\b/i],
          ];
          const propAppearsInAction = (p: NonNullable<StoryBible['props']>[number]): boolean => {
            if (new RegExp(`\\b${escapeHealRegex(p.name)}\\b`, 'i').test(actionText)) return true;
            const toks = p.name
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((t) => t.length >= 4 && !GENERIC_PROP_TOKENS.has(t));
            if (toks.some((t) => new RegExp(`\\b${escapeHealRegex(t)}\\b`, 'i').test(actionLow))) {
              return true;
            }
            for (const [nameRe, synRe] of PROP_SYNONYM_MAP) {
              if (nameRe.test(p.name) && synRe.test(actionLow)) return true;
            }
            return false;
          };

          const { segments: rawSegments, delimiter } = splitDetailsEntriesWithDelimiter(
            parts.detailsText
          );
          let detailsChanged = false;
          const keptSegments: string[] = [];
          const removedCastIds = new Set<string>();
          const removedPropIds = new Set<string>();

          for (const seg of rawSegments) {
            const colonIdx = seg.indexOf(':');
            if (colonIdx === -1) {
              keptSegments.push(seg);
              continue;
            }
            const label = seg.slice(0, colonIdx).trim();
            const labelLow = label.toLowerCase();
            const lockVal = seg.slice(colonIdx + 1).trim();

            // 10. Guard 1-word truncated location Detail locks (e.g. "Root District: Rough")
            const locMatch = locByNameLow.get(labelLow);
            if (locMatch) {
              const lockWords = lockVal.replace(/[.,;]+$/, '').split(/\s+/).filter(Boolean).length;
              if (lockWords <= 1) {
                const betterLocLock = (
                  (nextView === 'exterior' ? locMatch.exteriorLock : locMatch.interiorLock) ||
                  locMatch.visualLock ||
                  ''
                )
                  .trim()
                  .replace(/\.+$/, '');
                if (betterLocLock && betterLocLock.split(/\s+/).length >= 3) {
                  keptSegments.push(`${label}: ${betterLocLock}`);
                  detailsChanged = true;
                  continue;
                }
              }
              const cleanedLightTail = lockVal
                .replace(/,\s*(?:light|glow|glare|brightness|lighting)\s*(?=[,.;!?]|$)/gi, '')
                .replace(/,\s*,+/g, ',')
                .replace(/^[\s,]+|[\s,]+$/g, '')
                .trim();
              if (cleanedLightTail && cleanedLightTail !== lockVal) {
                keptSegments.push(`${label}: ${cleanedLightTail}`);
                detailsChanged = true;
                continue;
              }
              keptSegments.push(seg);
              continue;
            }

            const castMatch = (bible.cast || []).find((m) => m.name.toLowerCase() === labelLow);
            if (castMatch) {
              const isMentioned = castMatchesName(castMatch);
              const isPhantomCast =
                !isMentioned && (!hasAnyHumanCue || namedCastMembers.length > 0);
              if (isPhantomCast) {
                removedCastIds.add(castMatch.id);
                detailsChanged = true;
                continue;
              }
              keptSegments.push(seg);
              continue;
            }

            const propMatch = (bible.props || []).find((p) => p.name.toLowerCase() === labelLow);
            if (propMatch && !propAppearsInAction(propMatch)) {
              removedPropIds.add(propMatch.id);
              detailsChanged = true;
              continue;
            }
            keptSegments.push(seg);
          }

          if (detailsChanged) {
            if (keptSegments.length > 0) {
              nextPrompt = `${parts.body}Details: ${keptSegments.join(delimiter)}${parts.trailingStyle}`;
            } else {
              nextPrompt = `${parts.body.trim()}${parts.trailingStyle.startsWith('.') ? '' : ' '}${parts.trailingStyle.trim()}`.trim();
            }
            if (nextDetailsEntries) {
              nextDetailsEntries = nextDetailsEntries.filter(
                (entry) =>
                  keptSegments.some((s) => s.toLowerCase().startsWith(`${entry.label.toLowerCase()}:`))
              );
            }
            if (removedCastIds.size > 0 && nextCastIds) {
              nextCastIds = nextCastIds.filter((id) => !removedCastIds.has(id));
            }
            if (removedPropIds.size > 0 && nextVisibleIds) {
              nextVisibleIds = nextVisibleIds.filter((id) => !removedPropIds.has(id));
            }
          }
        }
      }

      // 7. Clean "over-the-shoulder" on empty/inanimate shots + remove "over the shoulder of the <inanimate>"
      nextPrompt = nextPrompt.replace(
        /\bover\s+the\s+shoulder\s+of\s+the\s+(?:canopy|tree|sky|room|wall|ceiling|floor|branch|leaves|leaf|shaft|building|door|window|street|road|table|desk|shelf|vine)\s*,\s*/gi,
        ''
      );
      if (/\bover-the-shoulder\b/i.test(nextPrompt.slice(0, 80))) {
        const bodyNoDetails = splitPromptDetails(nextPrompt, bible.styleTag).body;
        const hasSubjectForOts =
          (nextCastIds && nextCastIds.length > 0) ||
          /\b(?:he|she|his|her|him|they|their|man|woman|male|female|protagonist|boss|dweller|elite|soldier|astronaut|clara|arthur|person|figure|citizens?)\b/i.test(
            bodyNoDetails
          );
        if (!hasSubjectForOts) {
          const replacementAngle = /\blooking\s+down\b/i.test(bodyNoDetails)
            ? 'high-angle'
            : 'eye-level';
          nextPrompt = nextPrompt.replace(
            /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*)over-the-shoulder(\s*,)/i,
            `$1${replacementAngle}$2`
          );
          if (nextCameraAngle === 'over-the-shoulder') {
            nextCameraAngle = replacementAngle;
          }
        }
      }

      // 8. Clean mid-sentence capital splices & prevLocation hallucination ("with <OtherLoc> visible beyond the open entrance")
      nextPrompt = normalizeMidSentenceCapitalizedThe(nextPrompt, bible);
      const currLocObj = nextLocationId ? locById.get(nextLocationId) : undefined;
      for (const otherLoc of bible.locations || []) {
        if (!otherLoc.name || (currLocObj && otherLoc.id === currLocObj.id)) continue;
        const leakRe = new RegExp(
          `,?\\s*\\bwith\\s+${escapeHealRegex(otherLoc.name)}\\s+visible\\s+beyond\\s+the\\s+open\\s+entrance\\b`,
          'gi'
        );
        if (leakRe.test(nextPrompt)) {
          nextPrompt = nextPrompt.replace(leakRe, '');
        }
      }

      // 9. Upgrade impossible full-body Extreme Close-Up -> Medium Shot & resolve kneels+stands-up double pose
      if (/^Extreme Close-Up\b/i.test(nextPrompt)) {
        const bodyNoDet = splitPromptDetails(nextPrompt, bible.styleTag).body;
        const hasStandingFullBody =
          /\b(?:stands?|standing|walks?|walking)\b/i.test(bodyNoDet) &&
          /\b(?:feet|shoes|loafers|boots|floor|aisle)\b/i.test(bodyNoDet) &&
          /\b(?:chest|shirt|book|waist|shoulders|head|jacket|coat|tunic)\b/i.test(bodyNoDet);
        if (hasStandingFullBody) {
          nextPrompt = nextPrompt.replace(/^Extreme Close-Up\b/i, 'Medium Shot');
          nextShotType = 'Medium Shot';
        }
      }
      if (/\bkneels?\b|\bkneeling\b/i.test(nextPrompt)) {
        nextPrompt = nextPrompt
          .replace(/\bstanding\s+upright(\s+on\b)/i, 'kneeling carefully$1')
          .replace(/\.\s*He\s+stands\s+up\s+to\s+test\s+the\s+fit,/i, ', testing the fit,');
      }

      // 10. Micro-prose & Details polish: accidental double periods, placement wall leaks, missing "against the", overlapping jacket/suit locks
      nextPrompt = nextPrompt
        .replace(/(?<!\.)\.\.(?!\.)/g, '.')
        .replace(
          /,\s*(?:on|against)\s+the\s+(?:light\s+|dark\s+)?(?:grey|gray|white|beige)\s+walls\s+(?=[a-z])/gi,
          ', '
        )
        .replace(
          /\bdirectly,\s+([a-z-]+(?:-[a-z]+)?\s+surface)\b/gi,
          'directly against the $1'
        )
        .replace(
          /\b([A-Za-z]+)\s+with\s+(glowing\s+filaments\s+in\s+pockets)\./gi,
          (_m, _name: string, state: string) => `with ${state}.`
        )
        .replace(/,\s*with\s+(glowing\s+filaments\s+in\s+pockets)\.\s+with\s+/gi, ', with ')
        .replace(
          /\b(blue\s+jacket),\s*navy\s+blue\s+suit\b/gi,
          '$1'
        )
        .replace(/\s{2,}/g, ' ');
      if (nextDetailsEntries) {
        nextDetailsEntries = nextDetailsEntries.map((entry) => ({
          ...entry,
          lock: entry.lock.replace(/\b(blue\s+jacket),\s*navy\s+blue\s+suit\b/gi, '$1'),
        }));
      }

      // 11. Fix field-order/lighting-verb collisions (e.g. "foreground left, Inside Bedroom under amber light glints off..."),
      //     exact consecutive duplicate sentences, exterior Details using interiorLock (e.g. booth on outdoor plaza),
      //     negative "with no ceiling", micro-prose duplicates, and mid-night "natural morning light" drift.
      nextPrompt = nextPrompt.replace(
        /^([^,]+,\s*[^,]+),\s*((?:foreground|midground|background)\s+(?:left|right|center)),\s*((?:Inside|At)\s+[^,]+?)\s+under\s+([a-z]+(?:\s+[a-z]+)?\s+lights?)\s+(glints?|shines?|gleams?|glows?|falls?|hits?|reflects?|streams?|flickers?|pours?|strikes?|casts?)\b/i,
        (_m, shotAngle: string, placement: string, locHdr: string, lightPhrase: string, verb: string) => {
          const capLight = lightPhrase.charAt(0).toUpperCase() + lightPhrase.slice(1);
          return `${shotAngle}, ${locHdr} under ${lightPhrase}, ${placement}, ${capLight} ${verb}`;
        }
      );
      nextPrompt = nextPrompt.replace(
        /([A-Z][^.!?\n]{12,180}[.!?])\s+\1/g,
        '$1'
      );

      if (currLocObj && nextView === 'exterior' && currLocObj.exteriorLock && currLocObj.interiorLock) {
        const extClean = currLocObj.exteriorLock.replace(/[.]+$/, '').trim();
        const intClean = currLocObj.interiorLock.replace(/[.]+$/, '').trim();
        if (extClean && intClean && extClean.toLowerCase() !== intClean.toLowerCase()) {
          const wrongIntRe = new RegExp(
            `(${escapeHealRegex(currLocObj.name)}:\\s*)${escapeHealRegex(intClean)}`,
            'gi'
          );
          if (wrongIntRe.test(nextPrompt)) {
            nextPrompt = nextPrompt.replace(wrongIntRe, `$1${extClean}`);
          }
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) =>
              entry.label.toLowerCase() === currLocObj.name.toLowerCase() &&
              entry.lock.toLowerCase().includes(intClean.toLowerCase())
                ? { ...entry, lock: extClean }
                : entry
            );
          }
        }
      }

      const fullStoryTextForNight = scenes.map((s) => s.narratorLine || '').join(' ');
      const isNightOnlyStory =
        /\b(?:sleep(?:walk|ing|er)?|somnambulism|during\s+the\s+night|midnight|moonlight)\b/i.test(
          fullStoryTextForNight
        ) &&
        !/\b(?:wake\s+up|morning|sunrise|dawn|afternoon|midday|noon)\b/i.test(
          fullStoryTextForNight
        );
      if (isNightOnlyStory) {
        nextPrompt = nextPrompt
          .replace(/\bunder\s+natural\s+morning\s+light\b/gi, 'under dim moonlight')
          .replace(/\bnatural\s+morning\s+light\b/gi, 'dim moonlight')
          .replace(/\bunder\s+natural\s+light\b/gi, 'under dim moonlight');
      }

      nextPrompt = nextPrompt
        .replace(/\s*\bwith\s+no\s+ceiling\b/gi, '')
        .replace(/\bfacing\s+forward\s+toward\s+the\s+viewer,\s*facing\s+forward\b/gi, 'facing forward toward the viewer')
        .replace(/\bpale\s+blue\s+yellow\s+light\b/gi, 'pale blue and yellow light')
        .replace(/\bgesturing\s+(a|an|the)\b/gi, 'indicating $1')
        .replace(/\bwithout\s+any\s+owner\s+connected\s+to\s+it\b/gi, 'moving independently on its own')
        .replace(/\bwithout\s+shifting\s+temperature\b/gi, 'remaining completely cool to the touch')
        .replace(/\bdevoid\s+of\s+any\s+tension(?:\s+or\s+habitual\s+fidgeting)?\b/gi, 'completely limp and motionless')
        .replace(
          /\bwithout\s+any\s+pupil\s+dilation(?:\s+or\s+subtle\s+micro-movement)?(?:,\s*illustrating\s+a\s+complete\s+absence\s+of\s+internal\s+processing)?\b/gi,
          'fixed at a constant pinpoint size, blank and glassy'
        )
        .replace(/,\s*rhythmic\./gi, '.')
        .replace(/\billuminates\s+the\s+contrasting\b/gi, 'illuminates the space, contrasting')
        .replace(/\bdrift\s+slowly\s+past\s+the\s+cold\./gi, 'drift slowly past the vent.')
        .replace(/\s{2,}/g, ' ')
        .trim();

      // 12. Stop orbital/space locations (e.g. "Earth Global Vista") from hijacking clearly underwater/microscopic beats,
      //     block "space void area" lock on marine beats, fix dark-abyss "under natural light", and strip duplicated inline style sentences.
      const underwaterLoc = (bible.locations || []).find(
        (l) =>
          /\b(?:ocean|abyss|sea|underwater|deep\s+water)\b/i.test(l.name) &&
          !/\b(?:surface|shore|coast|beach|global|orbit|space)\b/i.test(l.name)
      );
      const isOrbitalCurrLoc = Boolean(
        currLocObj &&
          /\b(?:global\s+vista|from\s+orbit|outer\s+space|orbital)\b/i.test(
            `${currLocObj.name} ${currLocObj.exteriorLock || ''} ${currLocObj.interiorLock || ''}`
          )
      );
      const beatActionForOrbitCheck = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      const hasUnderwaterSubject =
        /\b(?:plankton|jellyfish|squid|deep[-\s]?sea\s+fish|thermal\s+vent|hydrothermal|glowing\s+blue\s+lure|bioluminescent\s+lure|organism\s+core|biological\s+synapse|startling\s+illumination|flash\s+of\s+electric\s+blue\s+light|bioluminescent\s+organisms|abyssal\s+depths|oceanic\s+constellation|microscopic\s+point\s+of\s+origin)\b/i.test(
          beatActionForOrbitCheck
        );
      const hasExplicitOrbitFraming =
        /\b(?:planet(?:ary)?\s+(?:sphere|curve|curvature)|from\s+orbit|outer\s+space|seen\s+from\s+space|orbital\s+perspective|tectonic\s+ocean\s+basin)\b/i.test(
          beatActionForOrbitCheck
        );
      if (isOrbitalCurrLoc && currLocObj && underwaterLoc && hasUnderwaterSubject && !hasExplicitOrbitFraming) {
        const uwExtClean = (underwaterLoc.exteriorLock || underwaterLoc.interiorLock || 'vast dark abyssal ocean basin')
          .replace(/[.]+$/, '')
          .trim();
        nextLocationId = underwaterLoc.id;
        nextPrompt = nextPrompt.replace(
          new RegExp(`\\b(?:At|Inside)\\s+${escapeHealRegex(currLocObj.name)}\\b`, 'i'),
          `At ${underwaterLoc.name}`
        );
        nextPrompt = nextPrompt.replace(
          new RegExp(`${escapeHealRegex(currLocObj.name)}:\\s*[^.]+\\.`, 'gi'),
          `${underwaterLoc.name}: ${uwExtClean}.`
        );
        if (nextDetailsEntries) {
          nextDetailsEntries = nextDetailsEntries.map((entry) =>
            entry.label.toLowerCase() === currLocObj.name.toLowerCase()
              ? { ...entry, label: underwaterLoc.name, lock: uwExtClean }
              : entry
          );
        }
      } else if (hasUnderwaterSubject && /\bspace\s+void\s+area\b/i.test(nextPrompt)) {
        const uwFallback = (underwaterLoc?.exteriorLock || 'vast dark abyssal ocean basin')
          .replace(/[.]+$/, '')
          .trim();
        nextPrompt = nextPrompt.replace(/\bspace\s+void\s+area\b/gi, uwFallback);
        if (nextDetailsEntries) {
          nextDetailsEntries = nextDetailsEntries.map((entry) =>
            /\bspace\s+void\s+area\b/i.test(entry.lock)
              ? { ...entry, lock: entry.lock.replace(/\bspace\s+void\s+area\b/gi, uwFallback) }
              : entry
          );
        }
      }

      const isDeepAbyssStory =
        /\b(?:deep\s+in\s+the\s+ocean|sunlight\s+fails\s+to\s+reach|abyssal|bioluminescen)\b/i.test(
          fullStoryTextForNight
        );
      if (isDeepAbyssStory && !/\b(?:surface|shore|coast|beach)\b/i.test(beatActionForOrbitCheck)) {
        nextPrompt = nextPrompt.replace(/\bunder\s+natural\s+light\b/gi, 'under dim ambient deep sea light');
      }

      // 13. Final micro-polish: verb slips, negative taxonomy phrase, fused cast leak, and generalized grammar/depth cleanup.
      nextPrompt = nextPrompt
        .replace(/\bcreating\s+a\s+(?:soft|faint|sharp|quiet)\s+snap\s+visibly\b/gi, 'pressing shut quietly')
        .replace(/\bbelong\s+to\s+no\s+known\s+earthly\s+taxonomy\b/gi, 'show a wholly unfamiliar, alien taxonomy')
        .replace(/\btextures\s+catches\b/gi, 'textures catch')
        .replace(/\bsagging\s+visibly\s+and\s+bend\b/gi, 'sag visibly and bend')
        .replace(/\b(the\s+)librarian\s+apprentice\b/gi, '$1apprentice');

      const actionForCastLeak = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      if (
        /\bapprentice\b/i.test(actionForCastLeak) &&
        !/\b(?:botanist|librarian)\b/i.test(actionForCastLeak) &&
        /\bBotanist\s+Librarian:/i.test(nextPrompt)
      ) {
        nextPrompt = nextPrompt.replace(/\s*Botanist\s+Librarian:\s*[^.]+\./gi, '');
        if (nextDetailsEntries) {
          nextDetailsEntries = nextDetailsEntries.filter((e) => !/^botanist\s+librarian$/i.test(e.label));
        }
        const botMember = (bible.cast || []).find((c) => /^botanist\s+librarian$/i.test(c.name));
        if (botMember) {
          if (nextCastIds) nextCastIds = nextCastIds.filter((id) => id !== botMember.id);
          if (nextVisibleIds) nextVisibleIds = nextVisibleIds.filter((id) => id !== botMember.id);
        }
      }
      // 14. Residual grammar/cutoff polish & loincloth dedupe (depth dupes, "The" splices, "aesthetics.", and inline style dupes are now handled by generalized helpers below)
      nextPrompt = nextPrompt
        .replace(/\bstrain\s+ripples\s+subtly\s+across\s+suspended\s+dust\s+through\b/gi, 'strain pulsing through')
        .replace(/\b(arch|beam|frame|plate|seam|wall)\s+straining\s+outward\s+under\b/gi, '$1 strains outward under')
        .replace(/\bthat\s+emits\s+a\s+faint\./gi, 'that emits a faint crimson glow.')
        .replace(/\s*\bIn\s+this\s+opening\s+landscape\.\s*/gi, ' ')
        .replace(/\b(the)\s+floating\s+interface\s+occupies\./gi, '$1 floating interface occupies the center.')
        .replace(/\bhide\s+loincloths,\s*animal-hide\s+loincloth\b/gi, 'animal-hide loincloths');
      if (nextDetailsEntries) {
        nextDetailsEntries = nextDetailsEntries.map((entry) => ({
          ...entry,
          lock: entry.lock.replace(/\bhide\s+loincloths,\s*animal-hide\s+loincloth\b/gi, 'animal-hide loincloths'),
        }));
      }
      // 15. Final What-If & Mandela polish:
      //     (a) Re-anchor outdoor rain-puddle beats placed inside interior rooms (e.g. "Inside Library Interior" + "raindrops lift from dark puddles into the sky")
      //     (b) Fix bracketed mid-scene bounce-backs where first & last beat share one location and middle beat jumps away without narration cue
      //     (c) Clean residual sound-word glitches, color/article/depth dupes, 3-word lighting stub, missing period, and inline style dupe.
      const outdoorRainCheck = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      const hasOutdoorRain =
        /\b(?:raindrops?|puddles?|ascend(?:s|ing)?\s+into\s+the\s+sky|grey\s+clouds?)\b/i.test(outdoorRainCheck) &&
        !/\b(?:through\s+(?:the\s+)?window|outside\s+(?:the\s+)?window|window\s+pane|windowpane)\b/i.test(outdoorRainCheck);
      const isInteriorBeat = nextView === 'interior' || /^[^.]*\bInside\s+[A-Z]/.test(outdoorRainCheck);
      if (isInteriorBeat && hasOutdoorRain && currLocObj) {
        const outdoorLoc = (bible.locations || []).find(
          (l) =>
            l.id !== currLocObj.id &&
            /\b(?:square|plaza|street|crosswalk|intersection|courtyard|park)\b/i.test(l.name)
        );
        if (outdoorLoc) {
          const outExtClean = (outdoorLoc.exteriorLock || outdoorLoc.visualLock || outdoorLoc.name)
            .replace(/[.]+$/, '')
            .trim();
          nextLocationId = outdoorLoc.id;
          nextView = 'exterior';
          nextPrompt = nextPrompt
            .replace(new RegExp(`\\bInside\\s+${escapeHealRegex(currLocObj.name)}\\b`, 'i'), `At ${outdoorLoc.name}`)
            .replace(
              new RegExp(`${escapeHealRegex(currLocObj.name)}:\\s*[^.]+\\.`, 'gi'),
              `${outdoorLoc.name}: ${outExtClean}.`
            );
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) =>
              entry.label.toLowerCase() === currLocObj.name.toLowerCase()
                ? { ...entry, label: outdoorLoc.name, lock: outExtClean }
                : entry
            );
          }
        }
      }

      // Stabilize mid-scene bounce-backs inside a single scene (e.g. Plaza -> Park Bench -> Crosswalk -> Plaza with no narration mention)
      const sceneBeatsArr = sc.beats || [];
      if (sceneBeatsArr.length >= 4 && beat.beatIndex > 1 && beat.beatIndex < sceneBeatsArr.length) {
        const firstLocId = reanchoredLocIds[0] || sceneBeatsArr[0].locationId;
        const lastLocId = reanchoredLocIds[reanchoredLocIds.length - 1] || sceneBeatsArr[sceneBeatsArr.length - 1].locationId;
        const currSceneNarrLow = (sc.narratorLine || '').toLowerCase();
        if (firstLocId && firstLocId === lastLocId && nextLocationId && nextLocationId !== firstLocId) {
          const jumpedLoc = (bible.locations || []).find((l) => l.id === nextLocationId);
          const anchorLoc = (bible.locations || []).find((l) => l.id === firstLocId);
          const narrMentionsJump =
            jumpedLoc &&
            jumpedLoc.name
              .toLowerCase()
              .split(/\s+/)
              .some((tok) => tok.length >= 4 && currSceneNarrLow.includes(tok));
          if (jumpedLoc && anchorLoc && !narrMentionsJump) {
            const anchorExt = (anchorLoc.exteriorLock || anchorLoc.interiorLock || anchorLoc.visualLock || anchorLoc.name)
              .replace(/[.]+$/, '')
              .trim();
            nextLocationId = anchorLoc.id;
            nextView = sceneBeatsArr[0].view || nextView;
            nextPrompt = nextPrompt
              .replace(
                new RegExp(`\\b(?:At|Inside)\\s+${escapeHealRegex(jumpedLoc.name)}\\b`, 'i'),
                `${nextView === 'interior' ? 'Inside' : 'At'} ${anchorLoc.name}`
              )
              .replace(
                new RegExp(`${escapeHealRegex(jumpedLoc.name)}:\\s*[^.]+\\.`, 'gi'),
                `${anchorLoc.name}: ${anchorExt}.`
              );
            if (nextDetailsEntries) {
              nextDetailsEntries = nextDetailsEntries.map((entry) =>
                entry.label.toLowerCase() === jumpedLoc.name.toLowerCase()
                  ? { ...entry, label: anchorLoc.name, lock: anchorExt }
                  : entry
              );
            }
          }
        }
      }

      nextPrompt = nextPrompt
        .replace(/\bVisual\s+faint\s+visual\s+imprint\b/gi, 'Faint visual imprint')
        .replace(/\brippled\s+softly\s+layers\b/gi, 'overlapping faint layers')
        .replace(/\bleaning\s+close\s+with\s+parted\s+lips\s+words\s+that\s+stillness\s+like\b/gi, 'mouthing words that suggest')
        .replace(/\bwords\s+that\s+stillness\s+like\b/gi, 'words that suggest')
        .replace(/\bno\s+breath\s+or\s+visible\s+stillness\s+escapes\b/gi, 'nothing escapes');

      // 16. Easy cleanup from Kintsugi (OFF) & You Live In A House (ON) audits:
      //     (a) Fix "At <Interior>" header to "Inside <Interior>" for interior rooms
      //     (b) Strip leaked cast entries from Details:/castIds on empty shots with no person/pronoun/body cues
      //     (c) Clean dangling negative-rewrite tails, "hangs shadows", stray punctuation/words, and inline style dupes
      const INTERIOR_ROOM_NAME_RE =
        /\b(?:interior|workshop|attic|cabin|cockpit|room|carriage|compartment|chamber|study|vault|hallway|corridor|kitchen|bathroom|bedroom|closet|pantry|office|library|lab|laboratory)\b/i;
      const isFurnitureSurfaceLoc =
        FURNITURE_SURFACE_LOC_RE.test(currLocObj?.name || '') &&
        !ROOM_CONTAINER_LOC_RE.test(currLocObj?.name || '');
      if (
        currLocObj &&
        !ALWAYS_EXTERIOR_LOC_NAME_RE.test(currLocObj.name) &&
        !isFurnitureSurfaceLoc &&
        (currLocObj.locationType === 'interior' || INTERIOR_ROOM_NAME_RE.test(currLocObj.name)) &&
        new RegExp(`\\bAt\\s+${escapeHealRegex(currLocObj.name)}\\b`, 'i').test(nextPrompt)
      ) {
        nextPrompt = nextPrompt.replace(
          new RegExp(`\\bAt\\s+${escapeHealRegex(currLocObj.name)}\\b`, 'i'),
          `Inside ${currLocObj.name}`
        );
        nextView = 'interior';
      }

      const actionOnlyBeforeDetails = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      const explicitlyEmptyShot = /\bno\s+human\s+actors?\s+present\b|\bno\s+people\s+present\b/i.test(
        actionOnlyBeforeDetails
      );
      const hasAnyPersonCue =
        !explicitlyEmptyShot &&
        /\b(?:he|she|they|his|her|their|him|them|hands?|fingers?|fingertips?|face|eyes?|person|man|woman|figure|body|silhouette|feet|foot|shoe|arms?|shoulders?|head|expression|gazing|staring|standing|walking|sitting|kneeling|reaching|holding|gripping|leaning|resident|craftsman|artisan|traveler|apprentice|librarian|researcher|doctor|scientist|people|crowd)\b/i.test(
          actionOnlyBeforeDetails
        );
      if (!hasAnyPersonCue && (bible.cast || []).length > 0) {
        const castNameLow = actionOnlyBeforeDetails.toLowerCase();
        for (const member of bible.cast) {
          const memberTokens = member.name
            .toLowerCase()
            .split(/\s+/)
            .filter((t) => t.length >= 3 && t !== 'the');
          const mentionedInAction = memberTokens.some((tok) =>
            new RegExp(`\\b${escapeHealRegex(tok)}\\b`, 'i').test(castNameLow)
          );
          if (!mentionedInAction) {
            const labelEsc = escapeHealRegex(member.name);
            nextPrompt = nextPrompt.replace(
              new RegExp(`\\s*${labelEsc}:\\s*[^.]+\\.`, 'gi'),
              ''
            );
            if (nextDetailsEntries) {
              nextDetailsEntries = nextDetailsEntries.filter(
                (entry) => entry.label.toLowerCase() !== member.name.toLowerCase()
              );
            }
            if (nextCastIds) {
              nextCastIds = nextCastIds.filter((id) => id !== member.id);
            }
            if (nextVisibleIds) {
              nextVisibleIds = nextVisibleIds.filter((id) => id !== member.id);
            }
          }
        }
      }

      nextPrompt = nextPrompt
        .replace(
          /\bremaining completely still, uniform, and unchanged(?:,\s*[a-z-]+){1,2},\s*(?:or|and)\s+[a-z\s-]{2,40}\./gi,
          'remaining completely still, uniform, and unchanged.'
        )
        .replace(/\bhangs\s+shadows\b/gi, 'hangs in shadow')
        .replace(/\bwithout\s+trying\s+to\s+hide\s+(it|them)\b/gi, 'leaving $1 openly visible')
        .replace(/\b(exist|structure)\s+today\.(?=\s|$)/gi, '$1.')
        .replace(
          /\bintersection\s+of\s+gold\s+and\s+matte\s+Bright\b/gi,
          'intersection of gold and matte clay. Bright'
        )
        .replace(
          /\bsits\s+stationary\s+on\s+([^,]+),\s*its\s+surface\s+rotating\s+slightly\b/gi,
          'rests on $1, angled slightly'
        );

      // 17. Generalized structural pass + targeted continuity anchors:
      //     (a) Replace meta location locks (e.g. "Thematic/Metaphorical", "Placeholder", "Unspecified") with concrete detailLock/fallback
      //     (b) Re-anchor indoor window-curtain beats placed at outdoor street/crosswalk/plaza locations
      //     (c) Strip contradictory calm/strained-face states and run generalized depth, splice, grammar, and duplicate-style passes
      for (const loc of bible.locations || []) {
        const cleanDetail = loc.detailLock && !META_LOC_RE.test(loc.detailLock.trim()) ? loc.detailLock.trim().replace(/\.+$/, '') : '';
        const concreteFallback =
          cleanDetail ||
          (/\b(?:forest|woods|woodland|grove)\b/i.test(loc.name)
            ? 'dense dark shadowed woodland under low starlight'
            : loc.name);
        const locEsc = escapeHealRegex(loc.name);
        nextPrompt = nextPrompt.replace(
          new RegExp(`(${locEsc}:\\s*)${META_LOCK_TERM}(?:\\s*[/,;\\-]+\\s*${META_LOCK_TERM})*\\.`, 'gi'),
          `$1${concreteFallback}.`
        );
        if (nextDetailsEntries) {
          nextDetailsEntries = nextDetailsEntries.map((entry) =>
            entry.label.toLowerCase() === loc.name.toLowerCase() && META_LOC_RE.test(entry.lock.trim())
              ? { ...entry, lock: concreteFallback }
              : entry
          );
        }
      }

      const curtainActionOnly = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      const isCurtainIndoorAction =
        /\b(?:curtains?|blinds?|drapes?)\b/i.test(curtainActionOnly) &&
        /\b(?:drawing|shutting|closing|pulling|grip(?:ping)?|sealing|safe\s+space)\b/i.test(curtainActionOnly);
      if (isCurtainIndoorAction && currLocObj && (nextView === 'exterior' || /\b(?:crosswalk|plaza|street|intersection|square|park)\b/i.test(currLocObj.name))) {
        const interiorHomeLoc = (bible.locations || []).find(
          (l) =>
            l.id !== currLocObj.id &&
            (l.locationType === 'interior' ||
              /\b(?:apartment|room|house|home|studio|cabin|office|bedroom|living\s+room)\b/i.test(l.name))
        );
        if (interiorHomeLoc) {
          const homeLock = (interiorHomeLoc.interiorLock || interiorHomeLoc.visualLock || interiorHomeLoc.name)
            .replace(/\.+$/, '')
            .trim();
          nextLocationId = interiorHomeLoc.id;
          nextView = 'interior';
          nextPrompt = nextPrompt
            .replace(new RegExp(`\\bAt\\s+${escapeHealRegex(currLocObj.name)}\\b`, 'i'), `Inside ${interiorHomeLoc.name}`)
            .replace(
              new RegExp(`${escapeHealRegex(currLocObj.name)}:\\s*[^.]+\\.`, 'gi'),
              `${interiorHomeLoc.name}: ${homeLock}.`
            );
          if (nextDetailsEntries) {
            nextDetailsEntries = nextDetailsEntries.map((entry) =>
              entry.label.toLowerCase() === currLocObj.name.toLowerCase()
                ? { ...entry, label: interiorHomeLoc.name, lock: homeLock }
                : entry
            );
          }
        }
      }

      const bodyBeforeDet = (nextPrompt.split(/\bDetails:\s*/i)[0] || nextPrompt).trim();
      const isCalmBody =
        /\b(?:relaxed\s+shoulders?|finally\s+relaxed|calm\s+expression|steady\s+exhale|unburdened|peaceful\s+smile|at\s+ease)\b/i.test(
          bodyBeforeDet
        );
      if (isCalmBody) {
        nextPrompt = nextPrompt
          .replace(/,\s*with\s+forward\s+posture\s+and\s+(?:with\s+)?strained\s+face(?=[.,]|$)/gi, '')
          .replace(/,\s*with\s+strained\s+face(?=[.,]|$)/gi, '');
      }
      nextPrompt = nextPrompt
        .replace(/\bThe\s+camera\s+sits,\s*of\s+(the\s+[^.]+)\./gi, 'The camera sits inside $1.')
        .replace(/\banchors?\s+to\s+the\s+of\s+(the\s+[^.]+)\./gi, 'anchors to the surface of $1.')
        .replace(
          /\binside\s+the\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:Plaza|Square|Crosswalk|Intersection|Park|Street|Courtyard))\b/g,
          'at the $1'
        )
        .replace(/\s*\bThe\s+Observer\s+with\s+strained\s+face\.\s*/gi, ' ')
        .replace(/\btechnologic\s+activity\b/gi, 'technological activity')
        .replace(/\brather\s+than\s+a\s+literal\s+forest\s+of\s+physical\s+trees\b/gi, 'in dense abstract geometric lines')
        .replace(/\.?\s*No\s+extraterrestrial\s+markers\s+appear,\s*/gi, '. ');

      // Apply generalized structural passes (depth tag dedupe, mid-sentence "The", comma clause splices, duplicate modifiers/grammar, positive phrasing, duplicate inline style sentences)
      nextPrompt = dedupeCanonicalDepthTags(nextPrompt);
      nextPrompt = normalizeMidSentenceCapitalizedThe(nextPrompt, bible);
      {
        const structParts = splitPromptDetails(nextPrompt, bible.styleTag);
        const structHeaderMatch = structParts.body.match(
          /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*)?)/i
        );
        const structHeader = structHeaderMatch ? structHeaderMatch[1] : '';
        let cleanedBody = structHeader ? structParts.body.slice(structHeader.length) : structParts.body;
        cleanedBody = rewriteNegativeEvidenceToPositive(cleanedBody);
        cleanedBody = repairCommaClauseSplices(cleanedBody);
        nextPrompt = structParts.hasDetails
          ? `${structHeader}${cleanedBody}Details: ${structParts.detailsText}${structParts.trailingStyle}`
          : `${structHeader}${cleanedBody}${structParts.trailingStyle}`;
      }
      nextPrompt = cleanDuplicateModifiersAndGrammar(nextPrompt);
      nextPrompt = stripInlineDuplicateStyleSentences(nextPrompt, bible);

      // 0-call overlapping-sentence & shot-label echo deduplication on the action body (never touches Details: or styleTag)
      {
        const partsForDedup = splitPromptDetails(nextPrompt, bible.styleTag);
        const bodyHeaderMatch = partsForDedup.body.match(
          /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*)?)/i
        );
        const shotOnlyMatch = partsForDedup.body.match(
          /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*)/i
        );
        const headerPrefix = bodyHeaderMatch ? bodyHeaderMatch[1] : '';
        const shotPrefix = shotOnlyMatch ? shotOnlyMatch[1] : '';
        let pureBody = headerPrefix ? partsForDedup.body.slice(headerPrefix.length) : partsForDedup.body;
        // Clean leaked "<LocationName>, (interior|exterior), <lighting>" metadata tails, contradictory inline angle phrasing, and prose glitches before deduplication
        {
          const headerAngle = (nextCameraAngle || '').toLowerCase();
          pureBody = pureBody
            .replace(
              /[,.\s]+(?:[A-Z][A-Za-z0-9 '&-]{2,40}),\s*(?:interior|exterior),\s*(?:cool|warm|neutral|natural|dim|harsh|soft|bright|overcast|golden|amber|pale|fluorescen)[^.;\n]*/gi,
              '.'
            )
            .replace(/\b(stand(?:s|ing)?)\s+rigid,\s*(?=immobile\b)/gi, '$1 rigid beside ')
            .replace(/,\s*brief\s+existence(?=[.!?]|$)/gi, '')
            .replace(/,\s*elongated\s+shadows\s+(on|onto|across)\b/gi, ', casting elongated shadows $1')
            .replace(/,\s*overcast\s+daylight\s+skies(?=[.!?]|$)/gi, ' under overcast daylight skies');
          if (headerAngle && headerAngle !== 'low-angle') {
            pureBody = pureBody
              .replace(/\bLow[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus|framing)\s+(?:captures|shows|frames|looks|on)\s+/gi, 'Framing focuses on ')
              .replace(/\b(?:a\s+)?low[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus)\s+of\b/gi, 'a view of');
          }
          if (headerAngle && headerAngle !== 'high-angle') {
            pureBody = pureBody
              .replace(/\bHigh[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus|framing)\s+(?:looks|captures|shows|frames|on)\s+/gi, 'Wide view captures ')
              .replace(/\b(?:a\s+)?high[-\s]angle\s+(?:wide\s+|tight\s+|close\s+)?(?:shot|view|perspective|focus)\s+of\b/gi, 'a view of');
          }
        }
        const withoutShotEcho = pureBody.replace(
          /\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)[\s,]+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b[.,;\s]*/gi,
          ''
        );
        const dedupedPureBody = deduplicatePromptSentences(withoutShotEcho);
        const appliedInnerDedup =
          Boolean(dedupedPureBody) && dedupedPureBody.length + 1 < withoutShotEcho.length;
        let nextBody = `${headerPrefix}${(appliedInnerDedup ? dedupedPureBody : withoutShotEcho).trim()}`;

        // Also match continuityAuditor's exact pureActionBody check (ShotType, CameraAngle, stripped only)
        if (shotPrefix) {
          const fullActionBody = nextBody.slice(shotPrefix.length).trim();
          const fullDedup = deduplicatePromptSentences(fullActionBody);
          if (
            fullDedup &&
            fullDedup.length + 14 < fullActionBody.length &&
            /^(?:Inside|At)\s+/i.test(fullDedup)
          ) {
            nextBody = `${shotPrefix}${fullDedup}`;
          }
        }

        // Fold any under-4-word non-title-card tail sentence into the previous sentence (fixes short_tail_sentence at 0 API cost)
        if (partsForDedup.hasDetails) {
          const activePrefix = headerPrefix || shotPrefix;
          const tailBodyPart = activePrefix ? nextBody.slice(activePrefix.length).trim() : nextBody.trim();
          const cardStripped = tailBodyPart.replace(TITLE_CARD_SENTENCE_RE, '').trim();
          const sents = cardStripped.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
          if (sents.length >= 2) {
            const merged: string[] = [sents[0]];
            let foldedAny = false;
            const styleLikeRe = /\b(?:vertical|horizontal|square|9:16|16:9|1:1|--ar|style|aesthetic|illustration|watercolor|photorealistic|render)\b/i;
            for (let si = 1; si < sents.length; si++) {
              const cur = sents[si];
              const wc = cur.split(/\s+/).filter(Boolean).length;
              if (wc > 0 && wc < 4 && !TITLE_CARD_SENTENCE_RE.test(cur) && !styleLikeRe.test(cur)) {
                const prevSent = merged[merged.length - 1].replace(/[.!?]+$/, '').trim();
                const curClean = cur.replace(/[.!?]+$/, '').trim();
                const curLower = curClean ? curClean.charAt(0).toLowerCase() + curClean.slice(1) : '';
                if (prevSent && curLower) {
                  merged[merged.length - 1] = `${prevSent}, as ${curLower}.`;
                  foldedAny = true;
                  continue;
                }
              }
              merged.push(cur);
            }
            if (foldedAny) {
              const titleCards = tailBodyPart.match(new RegExp(TITLE_CARD_SENTENCE_RE.source, 'gi')) || [];
              const cardTail = titleCards.length > 0 ? ` ${titleCards.join(' ')}` : '';
              nextBody = `${activePrefix}${merged.join(' ')}${cardTail}`;
            }
          }
        }

        // Soften ungrounded explosive/glitch effect words when scene ceiling <= 2 or narration lacks them (fixes effect_level_exceeded at 0 API cost)
        const scMaxLevel = inferMaxSceneEffectLevel(sc, bible);
        const narrHasExplosive = /\b(?:explod|explosion|erupt|shatter|blast)\b/i.test(sc.narratorLine || '');
        if (scMaxLevel <= 2 || !narrHasExplosive) {
          const softenEffect = (txt: string) => {
            let out = txt;
            if (scMaxLevel <= 2) {
              out = out
                .replace(/\bglitch(?:ing|es)?\b/gi, (m) => (/ing$/i.test(m) ? 'flickering slightly' : /es$/i.test(m) ? 'flickers subtly' : 'flicker'))
                .replace(/\bcyclone\b/gi, 'swirling draft')
                .replace(/\bdissolves?\s+into\b/gi, 'fades softly into');
            }
            if (!narrHasExplosive) {
              out = out
                .replace(/\bexplosions?\b/gi, 'sharp bursts')
                .replace(/\bexplod(?:e|es|ing)\b/gi, (m) => (/ing$/i.test(m) ? 'flaring sharply' : 'flares sharply'))
                .replace(/\berupts?\b/gi, 'surges')
                .replace(/\bshatter(?:s|ing)?\b/gi, (m) => (/ing$/i.test(m) ? 'fracturing subtly' : 'fractures subtly'))
                .replace(/\bblast\b(?!-|\s+(?:shield|deflector|pad|door|wall|plate|trench))/gi, 'gust');
            }
            return out;
          };
          nextBody = softenEffect(nextBody);
        }

        // Align unapproved "red" gauge/dial markers with allowed warm palette colors (e.g. burnt orange / bright yellow)
        {
          const scColorForRed = bible.colorScript?.find((cs) => cs.sceneIndex === sc.index);
          const allowedColorBlob = [
            bible.colorPalette || '',
            ...(bible.paletteAccents || []).map((a) => a.colors || ''),
            ...(bible.cast || []).map((c) => `${c.visualLock || ''} ${c.shortLock || ''}`),
            ...(bible.props || []).map((p) => `${p.shortLock || ''} ${p.detailLock || ''}`),
            ...(bible.locations || []).map((l) => `${l.visualLock || ''} ${l.interiorLock || ''} ${l.exteriorLock || ''}`),
            scColorForRed?.palette || '',
            scColorForRed?.lightHue || '',
          ]
            .join(' ')
            .toLowerCase();
          if (
            /\bred\s+(?:marker|needle|zone|line|indicator|tick)s?\b/i.test(nextBody) &&
            !/\b(?:red|crimson|scarlet)\b/i.test(allowedColorBlob) &&
            /\b(?:orange|amber|yellow)\b/i.test(allowedColorBlob)
          ) {
            const warmHue = /\borange\b/i.test(allowedColorBlob)
              ? 'orange'
              : /\bamber\b/i.test(allowedColorBlob)
                ? 'amber'
                : 'yellow';
            nextBody = nextBody.replace(/\bred\s+(marker|needle|zone|line|indicator|tick)(s?)\b/gi, `${warmHue} $1$2`);
          }
        }

        // Neutralize scene-forbidden color-script hues on action body while exempting declared paletteAccents & active prop locks (fixes color_script_conflict at 0 API cost)
        const scColor = bible.colorScript?.find((cs) => cs.sceneIndex === sc.index);
        if (scColor && Array.isArray(scColor.forbiddenHues) && scColor.forbiddenHues.length > 0) {
          const protectedTokens: string[] = [];
          for (const acc of bible.paletteAccents || []) {
            const toks = (acc.element || '')
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((t) => t.length >= 3);
            if (toks.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(nextBody))) {
              protectedTokens.push(acc.colors || '');
            }
          }
          const activePropIds = new Set([...(beat.visibleIds || []), ...(beat.focusId ? [beat.focusId] : [])]);
          for (const p of bible.props || []) {
            if (
              activePropIds.has(p.id) ||
              (p.name && new RegExp(`\\b${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(nextBody))
            ) {
              protectedTokens.push([p.shortLock, p.exteriorLock, p.interiorLock, p.detailLock].filter(Boolean).join(' '));
            }
          }
          nextBody = neutralizeForbiddenSceneHues(nextBody, scColor, protectedTokens);
        }

        // Zero-call overcast_light_conflict healer on action body (mirrors continuityAuditor checks)
        let nextLightingForHeal = beat.lighting;
        {
          const matchedLocLight = beat.locationId
            ? bible.locations.find((l) => l.id === beat.locationId)
            : bible.locations.find((l) =>
                new RegExp(`\\b${escapeHealRegex(l.name)}\\b`, 'i').test(nextBody)
              );
          const isInteriorLightBeat =
            beat.view === 'interior' ||
            Boolean(matchedLocLight && /\binterior\b/i.test(matchedLocLight.name)) ||
            /\bInside\s+/i.test(nextBody);
          const rawBeatLight = (nextLightingForHeal || '').trim();
          const hasAltLightCue =
            /\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
              nextBody
            );
          if (isInteriorLightBeat && (rawBeatLight.toLowerCase() === 'overcast' || /\bovercast\b/i.test(nextBody))) {
            nextBody = nextBody
              .replace(/\bovercast\s+(?:exterior\s+)?(?:day)?light\b/gi, 'soft diffused natural light')
              .replace(/\bovercast\b/gi, 'soft diffused natural');
            if (rawBeatLight.toLowerCase() === 'overcast') {
              nextLightingForHeal = 'soft diffused natural light';
            }
          } else if (
            /\bovercast\s+light\b/i.test(nextBody) &&
            (hasAltLightCue || (rawBeatLight && rawBeatLight.toLowerCase() !== 'overcast'))
          ) {
            const targetLightPhrase =
              rawBeatLight && rawBeatLight.toLowerCase() !== 'overcast'
                ? /\b(?:light|lighting|illumination)$/i.test(rawBeatLight)
                  ? rawBeatLight
                  : `${rawBeatLight} light`
                : 'ambient light';
            nextBody = nextBody.replace(/\bovercast\s+light\b/gi, targetLightPhrase);
          }

          // Align canonical opening header "under <X> light" if it conflicts with beat.lighting
          const effectiveLight = (nextLightingForHeal || '').trim();
          if (effectiveLight) {
            const effBase = effectiveLight.replace(/\s+(?:light|lighting|illumination)\s*$/i, '').trim();
            const effPhrase = /\b(?:light|lighting|illumination)$/i.test(effectiveLight)
              ? effectiveLight
              : `${effectiveLight} light`;
            nextBody = nextBody.replace(
              /^((?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*(?:Inside|At)\s+[^,]+?\s+under\s+)([a-z0-9\s-]{2,45}?\s+(?:light|lighting|illumination))(?=\s*[,.)])/i,
              (full, prefix: string, foundPhrase: string) => {
                const foundLow = foundPhrase.toLowerCase().trim();
                const effLow = effectiveLight.toLowerCase();
                if (
                  !/\bovercast\b/i.test(foundLow) ||
                  foundLow === effLow ||
                  foundLow === effPhrase.toLowerCase() ||
                  (effBase && new RegExp(`\\b${escapeHealRegex(effBase)}\\b`, 'i').test(foundLow))
                ) {
                  return full;
                }
                return `${prefix}${effPhrase}`;
              }
            );
          }
        }
        if (nextLightingForHeal !== beat.lighting) {
          nextLighting = nextLightingForHeal;
        }

        if (
          nextBody.trim() !== partsForDedup.body.trim() ||
          dedupedPureBody.length + 1 < withoutShotEcho.length ||
          withoutShotEcho !== pureBody
        ) {
          const rebuiltBody = `${nextBody.trim()}${partsForDedup.hasDetails ? ' ' : ''}`;
          nextPrompt = partsForDedup.hasDetails
            ? `${rebuiltBody}Details: ${partsForDedup.detailsText}${partsForDedup.trailingStyle}`
            : rebuiltBody;
        }
      }

      // 18. Hold back "after"/repaired prop state locks until cumulative narration introduces repairing, lacquering, mending, or restoring
      const narrationThroughScene = cumulativeNarrationByScene.get(sc.index) || sc.narratorLine || '';
      if (!REPAIR_NARRATION_CUE_RE.test(narrationThroughScene)) {
        for (const prop of bible.props || []) {
          const preLock = getPreRepairPropLock(prop);
          if (!preLock) continue;
          const postVariants = (prop.stateVariants || []).filter(
            (sv) => POST_REPAIR_STATE_RE.test(sv.state || '') && sv.lock?.trim()
          );
          for (const post of postVariants) {
            const postClean = post.lock.trim().replace(/\.+$/, '');
            if (!postClean || postClean.toLowerCase() === preLock.toLowerCase()) continue;
            const postRe = new RegExp(
              `(${escapeHealRegex(prop.name)}:\\s*)${escapeHealRegex(postClean)}`,
              'gi'
            );
            if (postRe.test(nextPrompt)) {
              nextPrompt = nextPrompt.replace(postRe, `$1${preLock}`);
            }
            if (nextDetailsEntries) {
              nextDetailsEntries = nextDetailsEntries.map((entry) =>
                entry.label.toLowerCase() === prop.name.toLowerCase() &&
                entry.lock.toLowerCase().includes(postClean.toLowerCase())
                  ? { ...entry, lock: preLock }
                  : entry
              );
            }
          }
        }
      }

      if (nextDetailsEntries) {
        nextDetailsEntries = nextDetailsEntries.map((entry) => ({
          ...entry,
          lock: cleanDuplicateModifiersAndGrammar(entry.lock).trim(),
        }));
      }

      nextPrompt = nextPrompt.replace(/\s{2,}/g, ' ').trim();

      if (nextDetailsEntries) {
        nextDetailsEntries = nextDetailsEntries.map((entry) => ({
          ...entry,
          lock: entry.lock.replace(/\s*\bwith\s+no\s+ceiling\b/gi, '').trim(),
        }));
      }

      if (
        nextPrompt === beat.imagePrompt &&
        nextLocationId === beat.locationId &&
        nextView === beat.view &&
        nextShotType === beat.shotType &&
        nextCameraAngle === beat.cameraAngle &&
        nextLighting === beat.lighting
      ) {
        return beat;
      }

      return {
        ...beat,
        locationId: nextLocationId,
        view: nextView,
        shotType: nextShotType,
        cameraAngle: nextCameraAngle,
        ...(nextLighting !== beat.lighting ? { lighting: nextLighting } : {}),
        ...(nextCastIds ? { castIds: nextCastIds } : {}),
        ...(nextVisibleIds ? { visibleIds: nextVisibleIds } : {}),
        imagePrompt: nextPrompt,
        ...(nextDetailsEntries ? { detailsEntries: nextDetailsEntries } : {}),
      };
    });

    return { ...sc, beats: healedBeats };
  });
}

function extractPureActionBody(prompt: string, worldStyle?: string): string {
  if (!prompt) return '';
  let text = prompt.trim();
  const detailsIdx = text.search(/\bDetails:\s*/);
  if (detailsIdx !== -1) {
    text = text.slice(0, detailsIdx).trim();
  } else if (worldStyle && worldStyle.trim().length >= 8) {
    const styleIdx = text.lastIndexOf(worldStyle.trim());
    if (styleIdx > 0) text = text.slice(0, styleIdx).trim();
  }
  // Support both "<Header>, <Shot>, <Angle>," and "<Shot>, <Angle>, <Header>," formats
  for (let i = 0; i < 2; i++) {
    text = text.replace(/^(?:Inside|At)\s+[^,]+?(?:\s+under\s+[^,]+?)?,\s*/i, '');
    text = text.replace(
      /^(?:(?:Extreme\s+)?Close-Up(?:\s+Detail)?|Medium(?:\s+Wide|\s+Close-Up)?|Wide(?:\s+Establishing)?|Establishing|Macro|Detail|Over-the-Shoulder)(?:\s+Shot)?(?:\s+(?:of|on|framing))?[^,.]*,\s*/i,
      ''
    );
    text = text.replace(
      /^(?:Eye-Level|Low-Angle|High-Angle|Overhead|Bird's-Eye|Top-Down|Dutch-Angle|Over-the-Shoulder)(?:\s+angle|\s+perspective)?,\s*/i,
      ''
    );
  }
  return text.replace(/^[\s,.;:]+|[\s,.;:]+$/g, '').trim();
}

function countBodyWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function isStubActionBody(body: string, beat: Beat): { isStub: boolean; explicitStub: boolean; wordCount: number } {
  const wordCount = countBodyWords(body);
  const isStampOrTitle =
    /stamp|title/i.test(beat.visualJob || '') || Boolean(beat.yearStamp);
  if (isStampOrTitle) {
    return { isStub: false, explicitStub: false, wordCount };
  }
  const isDetailBeat =
    beat.view === 'detail' ||
    /detail|macro|close-up/i.test(beat.shotType || '');
  const minWords = isDetailBeat ? 16 : 22;
  const bodyWithoutPlacement = body
    .trim()
    .replace(/^(?:foreground|midground|background)\s+(?:left|right|center)\s*,\s*/i, '')
    .trim();
  const hasFallbackPhrase = STUB_FALLBACK_PHRASE_RE.test(body);
  const hasDanglingStart =
    STUB_FRAGMENT_START_RE.test(body.trim()) ||
    STUB_FRAGMENT_START_RE.test(bodyWithoutPlacement);
  const explicitStub = hasFallbackPhrase || hasDanglingStart;
  return {
    isStub: explicitStub || wordCount < minWords,
    explicitStub,
    wordCount,
  };
}

const MAX_STUB_RESCUES = 10;

/**
 * 1-Call Batched Stub Rescuer (Text-to-Image only).
 * 0 API calls when no stub/truncated beats exist. When stubs are detected
 * (e.g., from Low-Call ON packed-batch truncation), rescues up to 10 beats in ONE batched call.
 */
export async function rescueStubStoryboardBeats(
  scenes: Scene[],
  bible: StoryBible,
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  _options?: {
    validationOptions?: Parameters<typeof validateContinuityAndLedger>[3];
  }
): Promise<Scene[]> {
  if (scenes.length === 0 || req.generationMode === 'video' || userSignal?.aborted) {
    return scenes;
  }

  interface StubTarget {
    sceneIndex: number;
    beatIndex: number;
    scene: Scene;
    beat: Beat;
    oldBody: string;
    oldWords: number;
    explicitStub: boolean;
    reason?: string;
  }

  // Also pull auditor-flagged body_too_short, cutoff_fragment, placeholder_wording, and duplicate_action_run beats into this single batched rescue pass
  const auditorIssues = validateContinuityAndLedger(
    scenes,
    bible,
    'image',
    _options?.validationOptions
  );
  const rescueCodeSet = new Set<ContinuityIssueRecord['code']>([
    'body_too_short',
    'cutoff_fragment',
    'placeholder_wording',
    'duplicate_action_run',
  ]);
  const flaggedReasonByBeat = new Map<string, { code: ContinuityIssueRecord['code']; message: string }>();
  for (const iss of auditorIssues) {
    if (!rescueCodeSet.has(iss.code)) continue;
    const key = `${iss.sceneIndex}:${iss.beatIndex}`;
    if (!flaggedReasonByBeat.has(key)) {
      flaggedReasonByBeat.set(key, { code: iss.code, message: iss.message });
    }
  }

  const candidates: StubTarget[] = [];
  for (const sc of scenes) {
    for (const beat of sc.beats || []) {
      const body = extractPureActionBody(beat.imagePrompt || '', bible.worldStyle);
      const check = isStubActionBody(body, beat);
      const flagged = flaggedReasonByBeat.get(`${sc.index}:${beat.beatIndex}`);
      if (check.isStub || flagged) {
        candidates.push({
          sceneIndex: sc.index,
          beatIndex: beat.beatIndex,
          scene: sc,
          beat,
          oldBody: body,
          oldWords: check.wordCount,
          explicitStub:
            check.explicitStub ||
            flagged?.code === 'cutoff_fragment' ||
            flagged?.code === 'placeholder_wording' ||
            flagged?.code === 'duplicate_action_run',
          reason: flagged ? `${flagged.code}: ${flagged.message}` : undefined,
        });
      }
    }
  }

  if (candidates.length === 0) return scenes;

  candidates.sort((a, b) => {
    if (a.explicitStub !== b.explicitStub) return a.explicitStub ? -1 : 1;
    return a.oldWords - b.oldWords;
  });
  const targets = candidates.slice(0, MAX_STUB_RESCUES);
  const affectedSceneMap = new Map<number, Scene>();
  for (const t of targets) {
    affectedSceneMap.set(t.sceneIndex, t.scene);
  }
  const affectedScenes = Array.from(affectedSceneMap.values());

  const castSummary = bible.cast
    .map((c) => `- [${c.id}] ${c.name}: ${c.exteriorLock || c.shortLock || c.visualLock}`)
    .join('\n');
  const propsSummary = (bible.props || [])
    .map((p) => `- [${p.id}] ${p.name}: ${p.exteriorLock || p.shortLock}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`)
    .join('\n');
  const locationSummary = bible.locations
    .map(
      (l) =>
        `- [${l.id}] ${l.name} (${l.locationType || 'exterior'}): ${l.visualLock}`
    )
    .join('\n');

  const targetBlock = targets
    .map((t) => {
      const bIdx = t.scene.beats.findIndex((b) => b.beatIndex === t.beatIndex);
      const prevBeat = bIdx > 0 ? t.scene.beats[bIdx - 1] : undefined;
      const prevBody = prevBeat
        ? extractPureActionBody(prevBeat.imagePrompt || '', bible.worldStyle).slice(0, 140)
        : '';
      return `- Scene ${t.sceneIndex} Beat ${t.beatIndex}${t.reason ? ` [${t.reason}]` : ''} | Scene Narration: "${t.scene.narratorLine}" | Beat Span: "${t.beat.textSpan}" | Current loc:${t.beat.locationId || '?'} view:${t.beat.view || '?'} light:${t.beat.lighting || '?'}${prevBody ? ` | Prev Beat Action (DO NOT repeat verb+object or phrasing): "${prevBody}"` : ''} | Broken/Short Body (${t.oldWords} words): "${t.oldBody || '(empty)'}"`;
    })
    .join('\n');

  const rescuePrompt = `You are a storyboard writer rescuing ${targets.length} truncated, repeated, placeholder, or short text-to-image beats.
Rewrite ONLY the listed beats inside their matching scenes using the exact Story Bible IDs.
For EVERY rescued beat:
- Provide a concrete, spatially grounded subjectPlacement (minimum 12 characters) with frame depth (foreground/midground/background) + side (left/right/center) and facing/gaze direction.
- Provide a vivid, physically observable physicalAction (30 to 45 words) showing a DISTINCT primary action verb, focal subject, concrete body/hand pose, hand/object contact, foreground/background staging, and lighting interaction. If a bracketed reason lists missing specifics (frame position, gaze/facing direction, body/hand pose, light direction), include ALL of them explicitly. NEVER repeat the previous beat's verb+object pair or copy sentences from another beat or another rescued beat in this batch. No placeholders, no filler phrases like "rests motionless against" or "remains still and clearly defined across", no 1-3 word trailing stub sentences, and no cutoff fragments starting with "indicating", "serving", or "macro lens on".
- Provide a concise beatCue (minimum 12 characters) with explicit light direction (e.g., from upper-left, side-lit from right), plus accurate shotType, cameraAngle, locationId, view, lighting, castIds, and propIds.

STORY BIBLE
Art Style: ${bible.worldStyle}
Cast:
${castSummary || '- none'}
Props:
${propsSummary || '- none'}
Locations:
${locationSummary || '- none'}

STUB BEATS TO RESCUE (return ONLY these sceneIndex + beatIndex entries):
${targetBlock}`;

  const yearTargetsMap = new Map<string, string>(
    (req.yearStamp !== false
      ? resolveYearStampTargets(
          scenes.map((sc) => ({ index: sc.index, beats: sc.beats || [] })),
          true
        )
      : []
    ).map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );
  const fullStoryNarration = scenes.map((sc) => sc.narratorLine || '').join(' ');
  const format = req.format || 'short';
  const totalScenes = scenes.length;

  try {
    onStatusMessage?.(
      `Rescuing ${targets.length} short or stub ${targets.length === 1 ? 'beat' : 'beats'} in one batch...`
    );
    const scopedSchema =
      buildScopedSceneBatchSchema(bible, affectedScenes, { isVideo: false }) || SCENE_BATCH_SCHEMA;
    const raw = await executeGeminiSchemaCall<RawSceneBatch>({
      apiKey,
      prompt: rescuePrompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: scopedSchema,
      zodSchema: RawSceneBatchResponseSchema,
      temperature: 0.4,
      thinkingLevel: 'low',
      errorContext: 'Batched stub beat rescue',
      userSignal,
      onStatusMessage,
      timeoutMs: 90000,
    });

    const rescuedScenes = Array.isArray(raw?.scenes) ? raw.scenes : [];
    if (rescuedScenes.length === 0) return scenes;

    let workingScenes = [...scenes];
    let acceptedCount = 0;

    for (const target of targets) {
      if (userSignal?.aborted) break;
      const rs = rescuedScenes.find((s) => Number(s?.sceneIndex) === target.sceneIndex);
      const rb = Array.isArray(rs?.beats)
        ? rs.beats.find((b) => Number(b?.beatIndex) === target.beatIndex)
        : undefined;
      if (!rb) continue;

      const scIndex = workingScenes.findIndex((s) => s.index === target.sceneIndex);
      if (scIndex === -1) continue;
      const targetSc = workingScenes[scIndex];
      const bIndex = targetSc.beats.findIndex((b) => b.beatIndex === target.beatIndex);
      if (bIndex === -1) continue;
      const origBeat = targetSc.beats[bIndex];
      const prevBeat =
        bIndex > 0
          ? targetSc.beats[bIndex - 1]
          : scIndex > 0
            ? workingScenes[scIndex - 1].beats[workingScenes[scIndex - 1].beats.length - 1]
            : undefined;
      const prevLoc = prevBeat?.locationId
        ? bible.locations.find((l) => l.id === prevBeat.locationId)
        : undefined;
      const ledgerEntry = (bible.beatLedger || []).find(
        (e) => e.sceneIndex === target.sceneIndex && e.beatIndex === target.beatIndex
      );

      const rbView = (rb as Record<string, unknown>).view;
      const validatedView =
        rbView === 'exterior' || rbView === 'interior' || rbView === 'detail'
          ? rbView
          : origBeat.view;

      const compiled = compileBeatFromSlots(
        {
          ...(rb as Record<string, unknown>),
          view: validatedView,
          beatIndex: origBeat.beatIndex,
          shotType: typeof rb.shotType === 'string' && rb.shotType ? rb.shotType : origBeat.shotType,
          cameraAngle: typeof rb.cameraAngle === 'string' && rb.cameraAngle ? rb.cameraAngle : origBeat.cameraAngle,
        },
        {
          beatIndex: origBeat.beatIndex,
          textSpan: origBeat.textSpan,
          estimatedSeconds: origBeat.estimatedSeconds,
          visualJob: origBeat.visualJob,
        },
        bible,
        ledgerEntry,
        {
          format,
          generationMode: 'image',
          isI2V: false,
          sceneIndex: targetSc.index,
          sceneNarration: targetSc.narratorLine,
          fullNarration: fullStoryNarration,
          yearStampEnabled: req.yearStamp !== false,
          expectedYearStamp:
            req.yearStamp !== false
              ? yearTargetsMap.get(`${targetSc.index}:${origBeat.beatIndex}`)
              : undefined,
          isFinalStoryBeat: targetSc.index === totalScenes && bIndex === targetSc.beats.length - 1,
          isAbstractNarration: targetSc.isAbstractNarration,
          prevLocation: prevLoc,
          visualPattern: origBeat.visualPattern,
        }
      );

      if (!compiled.imagePrompt || !compiled.imagePrompt.trim()) continue;
      const newBody = extractPureActionBody(compiled.imagePrompt, bible.worldStyle);
      const newCheck = isStubActionBody(newBody, compiled);
      const passesWordGate =
        newCheck.wordCount >= 20 &&
        !newCheck.explicitStub &&
        (target.explicitStub || newCheck.wordCount > target.oldWords);
      if (!passesWordGate) continue;

      const nextBeats = targetSc.beats.map((b, idx) => (idx === bIndex ? compiled : b));
      workingScenes = workingScenes.map((sc, idx) =>
        idx === scIndex ? { ...sc, beats: nextBeats } : sc
      );
      acceptedCount++;
    }

    if (acceptedCount > 0) {
      const candidateScenes = normalizeConsecutiveGroupCounts(
        enforcePerScenePrimaryLighting(workingScenes, bible)
      );
      const countIssues = (list: ContinuityIssueRecord[]) => {
        let dup = 0;
        let rescueTotal = 0;
        for (const iss of list) {
          if (iss.code === 'duplicate_action_run') dup++;
          if (rescueCodeSet.has(iss.code)) rescueTotal++;
        }
        return { dup, rescueTotal };
      };
      const beforeCounts = countIssues(auditorIssues);
      const afterIssues = validateContinuityAndLedger(
        candidateScenes,
        bible,
        'image',
        _options?.validationOptions
      );
      const afterCounts = countIssues(afterIssues);
      if (
        afterCounts.dup > beforeCounts.dup ||
        afterCounts.rescueTotal > beforeCounts.rescueTotal
      ) {
        return scenes;
      }
      return candidateScenes;
    }
    return scenes;
  } catch (err: unknown) {
    if (!userSignal?.aborted) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      onStatusMessage?.(`Skipped stub beat rescue: ${msg.slice(0, 120) || 'request failed'}`);
    }
    return scenes;
  }
}

const MAX_FRESH_EYES_FINDINGS = 6;

const FRESH_EYES_JUDGE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    findings: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sceneIndex: { type: 'INTEGER' },
          beatIndex: { type: 'INTEGER' },
          issueType: {
            type: 'STRING',
            enum: [
              'wrong_room',
              'metaphor_as_prop',
              'outfit_or_identity_drift',
              'misplaced_prop',
              'header_contradiction',
            ],
          },
          reason: { type: 'STRING' },
        },
        required: ['sceneIndex', 'beatIndex', 'issueType', 'reason'],
      },
    },
  },
  required: ['findings'],
};

/**
 * 1-Call Fresh-Eyes Visual Continuity Judge (Low-Call OFF Text-to-Image only).
 * Deliberately BLIND to the Story Bible so it has zero confirmation bias.
 * Makes 1 judge call, plus 1 single batched patch call ONLY if real semantic bugs are found.
 */
export async function runFreshEyesVisualJudge(
  scenes: Scene[],
  bible: StoryBible,
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  options?: {
    validationOptions?: Parameters<typeof validateContinuityAndLedger>[3];
  }
): Promise<Scene[]> {
  if (
    scenes.length === 0 ||
    req.quotaSaverMode ||
    req.generationMode === 'video' ||
    userSignal?.aborted
  ) {
    return scenes;
  }

  const JudgeResponseSchema = z.looseObject({
    findings: z
      .array(
        z.looseObject({
          sceneIndex: z.union([z.number(), z.string()]),
          beatIndex: z.union([z.number(), z.string()]),
          issueType: z.string().optional(),
          reason: z.string().optional(),
        })
      )
      .optional(),
  });

  // Intentionally blind: ONLY Narration + Compiled Image Prompts (no Story Bible, no cast/prop sheets).
  const blindStoryboard = scenes
    .map((sc) => {
      const beatLines = (sc.beats || []).map(
        (b) => `  S${sc.index}B${b.beatIndex}: ${b.imagePrompt || '(empty)'}`
      );
      return `Scene ${sc.index} Narration: "${sc.narratorLine}"\n${beatLines.join('\n')}`;
    })
    .join('\n\n');

  const judgePrompt = `You are a cold, first-time viewer inspecting finished text-to-image prompts. You have NO Story Bible — judge ONLY the narration and final image prompts below.
Return up to ${MAX_FRESH_EYES_FINDINGS} REAL visual/semantic bugs. If everything looks visually coherent, return { "findings": [] }.

CHECK STRICTLY THESE 5 QUESTIONS:
1. wrong_room: Narration places the moment in a specific venue (e.g., office, hospital, classroom, store, street) but the prompt shows a different room.
2. metaphor_as_prop: A metaphor, shadow, silhouette, stain, or pattern (e.g., a padlock-shaped coffee stain) was turned into a literal solid physical prop.
3. outfit_or_identity_drift: A character's garment color or identity changes inconsistently between beats (e.g., muted grey sweater becomes blue sweater).
4. misplaced_prop: An indoor-only household object (e.g., coffee mug, toaster, pillow, laptop) sits oddly outdoors (e.g., on a driveway or street) without narration justifying it.
5. header_contradiction: The opening header contradicts the body or Details (e.g., "indoor light" on an exterior "At ..." header, "house exterior" inside an "Inside ..." room, or conflicting camera angle).

Ignore stylistic phrasing preferences. Flag ONLY clear visual errors.

STORYBOARD:
${blindStoryboard}`;

  try {
    onStatusMessage?.('Running fresh-eyes visual continuity check...');
    const judgeRaw = await executeGeminiSchemaCall<z.infer<typeof JudgeResponseSchema>>({
      apiKey,
      prompt: judgePrompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: FRESH_EYES_JUDGE_SCHEMA,
      zodSchema: JudgeResponseSchema,
      temperature: 0.1,
      thinkingLevel: 'low',
      errorContext: 'Fresh-eyes visual judge',
      userSignal,
      onStatusMessage,
      timeoutMs: 90000,
    });

    const rawFindings = Array.isArray(judgeRaw?.findings) ? judgeRaw.findings : [];
    const findings = rawFindings
      .map((f) => ({
        sceneIndex: Number(f.sceneIndex),
        beatIndex: Number(f.beatIndex),
        issueType: String(f.issueType || 'header_contradiction'),
        reason: String(f.reason || '').trim(),
      }))
      .filter((f) => Number.isFinite(f.sceneIndex) && Number.isFinite(f.beatIndex) && f.reason)
      .slice(0, MAX_FRESH_EYES_FINDINGS);

    if (findings.length === 0 || userSignal?.aborted) {
      return scenes;
    }

    const affectedSceneMap = new Map<number, Scene>();
    const findingTargets: Array<{
      sceneIndex: number;
      beatIndex: number;
      issueType: string;
      reason: string;
      scene: Scene;
      beat: Beat;
    }> = [];
    for (const f of findings) {
      const sc = scenes.find((s) => s.index === f.sceneIndex);
      const b = sc?.beats?.find((item) => item.beatIndex === f.beatIndex);
      if (!sc || !b) continue;
      affectedSceneMap.set(sc.index, sc);
      findingTargets.push({ ...f, scene: sc, beat: b });
    }
    if (findingTargets.length === 0) return scenes;

    const affectedScenes = Array.from(affectedSceneMap.values());
    const castSummary = bible.cast
      .map((c) => `- [${c.id}] ${c.name}: ${c.exteriorLock || c.shortLock || c.visualLock}`)
      .join('\n');
    const propsSummary = (bible.props || [])
      .map((p) => `- [${p.id}] ${p.name}: ${p.exteriorLock || p.shortLock}${p.detailLock ? ` | detail: ${p.detailLock}` : ''}`)
      .join('\n');
    const locationSummary = bible.locations
      .map(
        (l) =>
          `- [${l.id}] ${l.name} (${l.locationType || 'exterior'}): ${l.visualLock}`
      )
      .join('\n');

    const findingsBlock = findingTargets
      .map(
        (f) =>
          `- Scene ${f.sceneIndex} Beat ${f.beatIndex} [${f.issueType}]: ${f.reason}\n  Narration: "${f.scene.narratorLine}" | Span: "${f.beat.textSpan}"\n  Current Prompt: ${f.beat.imagePrompt}`
      )
      .join('\n');

    const patchPrompt = `You are fixing ${findingTargets.length} visual continuity bugs found by a cold first-time reviewer.
Return ONLY the listed sceneIndex + beatIndex beats with corrected, complete slot values using the Story Bible IDs.
Keep every fix faithful to narration, preserve exact locked garment colors, remove literal props that are only stains/shadows/silhouettes/metaphors, keep indoor household items inside their room, and align headers with lighting and location view.

STORY BIBLE
Art Style: ${bible.worldStyle}
Cast:
${castSummary || '- none'}
Props:
${propsSummary || '- none'}
Locations:
${locationSummary || '- none'}

BUGS TO FIX:
${findingsBlock}`;

    onStatusMessage?.(
      `Patching ${findingTargets.length} fresh-eyes visual ${findingTargets.length === 1 ? 'finding' : 'findings'} in one batch...`
    );
    const scopedSchema =
      buildScopedSceneBatchSchema(bible, affectedScenes, { isVideo: false }) || SCENE_BATCH_SCHEMA;
    const patchRaw = await executeGeminiSchemaCall<RawSceneBatch>({
      apiKey,
      prompt: patchPrompt,
      modelQuality: req.modelQuality || 'standard',
      responseSchema: scopedSchema,
      zodSchema: RawSceneBatchResponseSchema,
      temperature: 0.2,
      thinkingLevel: 'low',
      errorContext: 'Fresh-eyes visual batch patch',
      userSignal,
      onStatusMessage,
      timeoutMs: 90000,
    });

    const patchedScenesList = Array.isArray(patchRaw?.scenes) ? patchRaw.scenes : [];
    if (patchedScenesList.length === 0) return scenes;

    const yearTargetsMap = new Map<string, string>(
      (req.yearStamp !== false
        ? resolveYearStampTargets(
            scenes.map((sc) => ({ index: sc.index, beats: sc.beats || [] })),
            true
          )
        : []
      ).map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
    );
    const fullStoryNarration = scenes.map((sc) => sc.narratorLine || '').join(' ');
    const format = req.format || 'short';
    const totalScenes = scenes.length;

    const evaluateErrorCount = (candidate: Scene[]): number =>
      validateContinuityAndLedger(candidate, bible, 'image', options?.validationOptions).filter(
        isErrorSeverityIssue
      ).length;

    let workingScenes = [...scenes];
    let currentErrors = evaluateErrorCount(workingScenes);

    for (const f of findingTargets) {
      if (userSignal?.aborted) break;
      const rs = patchedScenesList.find((s) => Number(s?.sceneIndex) === f.sceneIndex);
      const rb = Array.isArray(rs?.beats)
        ? rs.beats.find((b) => Number(b?.beatIndex) === f.beatIndex)
        : undefined;
      if (!rb) continue;

      const scIndex = workingScenes.findIndex((s) => s.index === f.sceneIndex);
      if (scIndex === -1) continue;
      const targetSc = workingScenes[scIndex];
      const bIndex = targetSc.beats.findIndex((b) => b.beatIndex === f.beatIndex);
      if (bIndex === -1) continue;
      const origBeat = targetSc.beats[bIndex];
      const prevBeat =
        bIndex > 0
          ? targetSc.beats[bIndex - 1]
          : scIndex > 0
            ? workingScenes[scIndex - 1].beats[workingScenes[scIndex - 1].beats.length - 1]
            : undefined;
      const prevLoc = prevBeat?.locationId
        ? bible.locations.find((l) => l.id === prevBeat.locationId)
        : undefined;
      const ledgerEntry = (bible.beatLedger || []).find(
        (e) => e.sceneIndex === f.sceneIndex && e.beatIndex === f.beatIndex
      );

      const rbView = (rb as Record<string, unknown>).view;
      const validatedView =
        rbView === 'exterior' || rbView === 'interior' || rbView === 'detail'
          ? rbView
          : origBeat.view;

      const compiled = compileBeatFromSlots(
        {
          ...(rb as Record<string, unknown>),
          view: validatedView,
          beatIndex: origBeat.beatIndex,
          shotType: typeof rb.shotType === 'string' && rb.shotType ? rb.shotType : origBeat.shotType,
          cameraAngle: typeof rb.cameraAngle === 'string' && rb.cameraAngle ? rb.cameraAngle : origBeat.cameraAngle,
        },
        {
          beatIndex: origBeat.beatIndex,
          textSpan: origBeat.textSpan,
          estimatedSeconds: origBeat.estimatedSeconds,
          visualJob: origBeat.visualJob,
        },
        bible,
        ledgerEntry,
        {
          format,
          generationMode: 'image',
          isI2V: false,
          sceneIndex: targetSc.index,
          sceneNarration: targetSc.narratorLine,
          fullNarration: fullStoryNarration,
          yearStampEnabled: req.yearStamp !== false,
          expectedYearStamp:
            req.yearStamp !== false
              ? yearTargetsMap.get(`${targetSc.index}:${origBeat.beatIndex}`)
              : undefined,
          isFinalStoryBeat: targetSc.index === totalScenes && bIndex === targetSc.beats.length - 1,
          isAbstractNarration: targetSc.isAbstractNarration,
          prevLocation: prevLoc,
          visualPattern: origBeat.visualPattern,
        }
      );

      if (!compiled.imagePrompt || !compiled.imagePrompt.trim()) continue;
      const candBody = extractPureActionBody(compiled.imagePrompt, bible.worldStyle);
      if (isStubActionBody(candBody, compiled).explicitStub || countBodyWords(candBody) < 16) {
        continue;
      }

      const nextBeats = targetSc.beats.map((b, idx) => (idx === bIndex ? compiled : b));
      const candidateScenes = normalizeConsecutiveGroupCounts(
        enforcePerScenePrimaryLighting(
          workingScenes.map((sc, idx) =>
            idx === scIndex ? { ...sc, beats: nextBeats } : sc
          ),
          bible
        )
      );
      const candidateErrors = evaluateErrorCount(candidateScenes);
      if (candidateErrors <= currentErrors) {
        workingScenes = candidateScenes;
        currentErrors = candidateErrors;
      }
    }

    return workingScenes;
  } catch (err: unknown) {
    if (!userSignal?.aborted) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      onStatusMessage?.(`Skipped fresh-eyes judge: ${msg.slice(0, 120) || 'request failed'}`);
    }
    return scenes;
  }
}
