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
import { resolveYearStampTargets } from "./lockSanitizers";
import {
  compileBeatFromSlots,
  enforcePerScenePrimaryLighting,
  inferMaxSceneEffectLevel,
  normalizeConsecutiveGroupCounts,
} from "./promptCompiler";
import {
  ContinuityIssueRecord,
  isErrorSeverityIssue,
  validateContinuityAndLedger,
} from "./continuityAuditor";
import {
  buildBeatRepairPrompt,
  SCENE_BATCH_SCHEMA,
} from "./schemasAndPrompts";
import { RawSceneBatchResponseSchema } from "./boundarySchemas";
import { buildSceneStateGraph, SceneStateAnomaly } from "./sceneStateGraph";
import type { z } from "zod";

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
        const raw = await executeGeminiSchemaCall<RawSceneBatch>({
          apiKey,
          prompt: repairPrompt,
          modelQuality: req.modelQuality || 'standard',
          responseSchema: SCENE_BATCH_SCHEMA,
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
