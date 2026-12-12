/**
 * Stage 2: Picture-Grounded Beat Planning
 * Divides the numbered words into contiguous, non-overlapping picture beats
 * governed by strict pacing constants (short-form vs long-form) and clip mapping for video.
 */

import {
  StoryBible,
  StoryFormat,
  GenerationMode,
  AiProvider,
  GeminiModelQuality,
  ShotRole,
  CustomSceneDefinition,
} from '../types';
import { NumberedWord } from './stage0Prepare';
import { splitPhraseIntoSubBeats } from './beatSplitting';
import { validateStage2PlanWithZod } from './pipelineSchemas';
import { executeGeminiSchemaCall, executeJsonLlmCall } from './unifiedAiService';

export interface PacingConfig {
  minDwell: number;
  fastCutBelow: number;
  maxDwell: number;
  targetAvgMin: number;
  targetAvgMax: number;
}

export const SHORT_FORM_PACING: PacingConfig = {
  minDwell: 0.8,
  fastCutBelow: 1.1,
  maxDwell: 2.0,
  targetAvgMin: 1.2,
  targetAvgMax: 1.8,
};

export const LONG_FORM_PACING: PacingConfig = {
  minDwell: 0.8,
  fastCutBelow: 1.2,
  maxDwell: 3.0,
  targetAvgMin: 1.5,
  targetAvgMax: 2.5,
};

// Default constants for backward compatibility
export const MIN_DWELL = 0.8;
export const FAST_CUT_BELOW = 1.2;
export const MAX_DWELL = 3.0;

export interface PlannedBeat {
  beatIndex: number;
  wordRange: [number, number]; // [startIndex, endIndex] inclusive
  textSpan: string;
  depicts: string;
  kind: 'literal' | 'figurative' | 'withheld-effect';
  referentId?: string;
  intensity: 'low' | 'medium' | 'high';
  subjectIds: string[];
  shotSize: string;
  angle: string;
  newInfo: string;
  overlayText?: string;
  estimatedSeconds: number;
  flaggedIssue?: string;
  clipIndex?: number;
  shotRole?: ShotRole;
  transitionHint?: string;
  blockingCue?: string;
}

export interface PlannedScene {
  index: number;
  narratorLine: string;
  beats: PlannedBeat[];
  estimatedSeconds: number;
  averageBeatSeconds: number;
  fastCutRatio: number;
  beatToClipMap?: Record<number, number>;
  timeOfDay?: string;
  lightingState?: string;
}

export const BEAT_PLAN_SCHEMA = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      description: 'Ordered sequence of scenes containing contiguous visual beats',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          narratorLine: { type: 'STRING' },
          timeOfDay: { type: 'STRING', description: 'Time of day for this scene matching lightingArc' },
          lightingState: {
            type: 'STRING',
            description: 'Natural descriptive lighting words for this scene (no Kelvin numbers)',
          },
          beats: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                startWordIndex: { type: 'INTEGER' },
                endWordIndex: { type: 'INTEGER' },
                depicts: { type: 'STRING', description: 'One plain sentence of what is visible in story terms' },
                kind: { type: 'STRING', enum: ['literal', 'figurative', 'withheld-effect'] },
                referentId: { type: 'STRING', description: 'Referent ID from bible if figurative' },
                intensity: { type: 'STRING', enum: ['low', 'medium', 'high'] },
                subjectIds: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description: 'Entity IDs from the Bible who are visually present in this shot',
                },
                shotSize: {
                  type: 'STRING',
                  enum: ['wide', 'medium', 'close-up', 'extreme close-up', 'over-the-shoulder'],
                },
                angle: {
                  type: 'STRING',
                  enum: ['eye level', 'high', 'low', 'overhead', 'dutch tilt'],
                },
                shotRole: {
                  type: 'STRING',
                  enum: ['story_action', 'dialogue_acting', 'explainer_cutaway', 'visual_simile', 'match_cut_pair'],
                  description: 'Functional cinematic role of this shot',
                },
                transitionHint: {
                  type: 'STRING',
                  description: 'Optional internal visual bridge or match-cut continuity cue from previous beat',
                },
                blockingCue: {
                  type: 'STRING',
                  description: 'Spatial blocking in frame (e.g. "Nomad walks at the front leading the caravan", or "Seeker in foreground facing distant oasis on horizon")',
                },
                newInfo: {
                  type: 'STRING',
                  description: 'Specific visual progression not seen in earlier beats in this scene',
                },
                overlayText: {
                  type: 'STRING',
                  description: 'Optional on-screen text for editor (e.g. 1348), never part of image prompt',
                },
              },
              required: [
                'startWordIndex',
                'endWordIndex',
                'depicts',
                'kind',
                'intensity',
                'subjectIds',
                'shotSize',
                'angle',
                'newInfo',
              ],
            },
          },
        },
        required: ['index', 'narratorLine', 'beats'],
      },
    },
  },
  required: ['scenes'],
};

/**
 * Validates and repairs beat pacing deterministically:
 * - Sub-minDwell beats merged into neighbor (unless custom beat boundaries are preserved).
 * - Fast cut rules: < fastCutBelow allowed only if high intensity, distinct visual, max 25% per scene, max 2 in a row.
 * - Trailing beat after fast cuts holds >= 2.0s (or >= 1.5s in short-form).
 * - For video mode: groups at most 2-3 consecutive beats with same subject capped at targetVideoDuration (or 8s default).
 */
export function enforceStage2Pacing(
  rawScenes: PlannedScene[],
  words: NumberedWord[],
  format: StoryFormat = 'long',
  generationMode: GenerationMode = 'image',
  targetVideoDuration?: number,
  options?: { preserveBeatBoundaries?: boolean }
): PlannedScene[] {
  const config = format === 'short' ? SHORT_FORM_PACING : LONG_FORM_PACING;
  const isVideo = generationMode === 'video';
  const effectiveMinDwell = isVideo ? config.minDwell : 0.45;
  const clipCeiling = targetVideoDuration && targetVideoDuration > 0 ? targetVideoDuration : 8.0;
  const maxBeatsPerClip = clipCeiling <= 4.5 ? 2 : 3;

  return rawScenes.map((scene) => {
    let beats = [...scene.beats];
    if (beats.length === 0) return scene;

    // 1. Merge tiny single-word stubs below effectiveMinDwell into neighbor
    if (!options?.preserveBeatBoundaries) {
      let i = 0;
      while (i < beats.length) {
        const b = beats[i];
        if (b.estimatedSeconds < effectiveMinDwell && beats.length > 1) {
          if (i < beats.length - 1) {
            const next = beats[i + 1];
            const newStart = Math.min(b.wordRange[0], next.wordRange[0]);
            const newEnd = Math.max(b.wordRange[1], next.wordRange[1]);
            const mergedWords = words.slice(newStart, newEnd + 1);
            const newDuration = Math.round((b.estimatedSeconds + next.estimatedSeconds) * 10) / 10;
            beats[i + 1] = {
              ...next,
              wordRange: [newStart, newEnd],
              textSpan: mergedWords.map((w) => w.word).join(' '),
              estimatedSeconds: newDuration,
              newInfo: `${b.newInfo} ${next.newInfo}`.trim(),
              overlayText: b.overlayText || next.overlayText,
            };
            beats.splice(i, 1);
          } else {
            const prev = beats[i - 1];
            const newStart = Math.min(prev.wordRange[0], b.wordRange[0]);
            const newEnd = Math.max(prev.wordRange[1], b.wordRange[1]);
            const mergedWords = words.slice(newStart, newEnd + 1);
            const newDuration = Math.round((prev.estimatedSeconds + b.estimatedSeconds) * 10) / 10;
            beats[i - 1] = {
              ...prev,
              wordRange: [newStart, newEnd],
              textSpan: mergedWords.map((w) => w.word).join(' '),
              estimatedSeconds: newDuration,
              newInfo: `${prev.newInfo} ${b.newInfo}`.trim(),
              overlayText: prev.overlayText || b.overlayText,
            };
            beats.splice(i, 1);
          }
        } else {
          i++;
        }
      }
    }

    // 2. Video Mode fast-cut ceiling (Image Mode uses Option B 2-6 word Phrase Cuts freely across distinct visual phrases)
    if (isVideo && !options?.preserveBeatBoundaries) {
      let consecutiveFastCuts = 0;
      const postFastCutHold = format === 'short' ? 1.5 : 2.0;

      for (let j = 0; j < beats.length; j++) {
        const b = beats[j];
        const isFastCut = b.estimatedSeconds < config.fastCutBelow;

        if (isFastCut) {
          consecutiveFastCuts++;
          if (consecutiveFastCuts > 2 || b.intensity !== 'high' || !b.newInfo.trim()) {
            b.estimatedSeconds = config.fastCutBelow;
            consecutiveFastCuts = 0;
          }
        } else {
          if (consecutiveFastCuts > 0) {
            b.estimatedSeconds = Math.max(postFastCutHold, b.estimatedSeconds);
          }
          consecutiveFastCuts = 0;
        }
      }

      // Cap fast cuts to at most 25% of scene in Video Mode
      const fastCutCount = beats.filter((b) => b.estimatedSeconds < config.fastCutBelow).length;
      const maxAllowedFastCuts = Math.floor(beats.length * 0.25);
      if (fastCutCount > maxAllowedFastCuts) {
        let excess = fastCutCount - maxAllowedFastCuts;
        for (const b of beats) {
          if (excess <= 0) break;
          if (b.estimatedSeconds < config.fastCutBelow) {
            b.estimatedSeconds = config.fastCutBelow;
            excess--;
          }
        }
      }
    }

    // Re-index beats
    beats = beats.map((b, idx) => ({ ...b, beatIndex: idx + 1 }));

    // 3. Video clip mapping: one beat = one clip, or consecutive beats with same subject capped at clipCeiling
    let beatToClipMap: Record<number, number> | undefined = undefined;
    if (isVideo) {
      beatToClipMap = {};
      let currentClip = 1;
      let clipDur = 0;
      let clipCount = 0;
      let clipSub = '';

      for (let k = 0; k < beats.length; k++) {
        const b = beats[k];
        const primarySub = b.subjectIds[0] || 'scene';
        const canGroup =
          clipCount > 0 &&
          clipCount < maxBeatsPerClip &&
          clipSub === primarySub &&
          clipDur + b.estimatedSeconds <= clipCeiling;

        if (canGroup) {
          b.clipIndex = currentClip;
          clipDur += b.estimatedSeconds;
          clipCount++;
        } else {
          if (clipCount > 0) currentClip++;
          b.clipIndex = currentClip;
          clipDur = b.estimatedSeconds;
          clipCount = 1;
          clipSub = primarySub;
        }
        beatToClipMap[b.beatIndex] = b.clipIndex;
      }
    }

    const totalSec = beats.reduce((acc, b) => acc + b.estimatedSeconds, 0);
    const avgSec = beats.length > 0 ? Math.round((totalSec / beats.length) * 10) / 10 : 0;
    const currentFastCutRatio =
      beats.length > 0 ? beats.filter((b) => b.estimatedSeconds < config.fastCutBelow).length / beats.length : 0;

    return {
      ...scene,
      beats,
      estimatedSeconds: Math.round(totalSec * 10) / 10,
      averageBeatSeconds: avgSec,
      fastCutRatio: Math.round(currentFastCutRatio * 100) / 100,
      beatToClipMap,
    };
  });
}

function normalizeCustomShotSize(rawShot?: string): string {
  const lower = (rawShot || '').toLowerCase();
  if (lower.includes('extreme close')) return 'extreme close-up';
  if (lower.includes('close')) return 'close-up';
  if (lower.includes('over-the-shoulder') || lower.includes('ots')) return 'over-the-shoulder';
  if (lower.includes('wide')) return 'wide';
  return 'medium';
}

/**
 * Deterministically converts user-defined Custom Scenes & Beats into PlannedScene[]
 * for Stage 3/4 execution without losing user cut boundaries or guidance.
 */
export function buildPlannedScenesFromCustomScenes(
  customScenes: CustomSceneDefinition[],
  words: NumberedWord[],
  bible: StoryBible,
  format: StoryFormat = 'short',
  generationMode: GenerationMode = 'image',
  targetVideoDuration?: number
): PlannedScene[] {
  let cursor = 0;
  const maxWordIndex = Math.max(0, words.length - 1);

  const rawScenes: PlannedScene[] = customScenes.map((cScene, sIdx) => {
    const rawBeats = Array.isArray(cScene.beats) && cScene.beats.length > 0
      ? cScene.beats
      : [{ id: `custom-${sIdx}-1`, textSpan: cScene.narratorLine }];

    const beats: PlannedBeat[] = rawBeats.map((cb, bIdx) => {
      const spanTokens = (cb.textSpan || '').trim().split(/\s+/).filter(Boolean);
      const tokenLen = Math.max(1, spanTokens.length);
      const start = Math.min(cursor, maxWordIndex);
      const isFinalBeatOverall = sIdx === customScenes.length - 1 && bIdx === rawBeats.length - 1;
      const end = isFinalBeatOverall
        ? maxWordIndex
        : Math.min(maxWordIndex, Math.max(start, start + tokenLen - 1));
      cursor = Math.min(maxWordIndex, end + 1);

      const spanWords = words.slice(start, end + 1);
      const startSec = spanWords[0]?.startSec ?? 0;
      const endSec = spanWords[spanWords.length - 1]?.endSec ?? startSec + 1.5;
      const duration = Math.max(0.5, Math.round((endSec - startSec) * 10) / 10);

      const combinedText = `${cb.textSpan || ''} ${cb.userGuidance || ''}`.toLowerCase();
      const matchedSubjects: string[] = [];
      for (const c of bible.cast || []) {
        const token = c.id.toLowerCase().replace(/_/g, ' ');
        const roleToken = c.role.toLowerCase();
        if (combinedText.includes(c.id.toLowerCase()) || combinedText.includes(token) || combinedText.includes(roleToken)) {
          matchedSubjects.push(c.id);
        }
      }
      for (const l of bible.locations || []) {
        const locToken = l.id.toLowerCase().replace(/_/g, ' ');
        if (combinedText.includes(l.id.toLowerCase()) || combinedText.includes(locToken)) {
          matchedSubjects.push(l.id);
        }
      }

      const guidance = (cb.userGuidance || '').trim();
      const textSpan = (cb.textSpan || '').trim() || spanWords.map((w) => w.word).join(' ');

      return {
        beatIndex: bIdx + 1,
        wordRange: [start, end] as [number, number],
        textSpan,
        depicts: guidance || `Visual story beat illustrating: ${textSpan}`,
        kind: 'literal' as const,
        intensity: 'medium' as const,
        subjectIds: matchedSubjects.slice(0, 3),
        shotSize: normalizeCustomShotSize(cb.shotType),
        angle: 'eye level',
        shotRole: 'story_action' as ShotRole,
        transitionHint: cb.transitionHint,
        newInfo: guidance || `Visual progression for beat ${bIdx + 1}`,
        estimatedSeconds: duration,
      };
    });

    const totalSec = beats.reduce((acc, b) => acc + b.estimatedSeconds, 0);
    const lightingPhase = bible.lightingArc?.[Math.min(sIdx, Math.max(0, (bible.lightingArc?.length || 1) - 1))];

    return {
      index: cScene.sceneIndex || sIdx + 1,
      narratorLine: cScene.narratorLine || beats.map((b) => b.textSpan).join(' '),
      beats,
      estimatedSeconds: Math.round(totalSec * 10) / 10,
      averageBeatSeconds: beats.length > 0 ? Math.round((totalSec / beats.length) * 10) / 10 : 0,
      fastCutRatio: 0,
      timeOfDay: lightingPhase?.timeOfDay,
      lightingState: lightingPhase?.lightingDescription,
    };
  });

  return enforceStage2Pacing(rawScenes, words, format, generationMode, targetVideoDuration, {
    preserveBeatBoundaries: true,
  });
}

/**
 * Splits oversized Image Mode beats (>= 8 spoken words) deterministically at grammatical phrase
 * boundaries BEFORE Stage 3 writes per-beat visual prompts, keeping wordRange indices 100% contiguous.
 */
export function splitOversizedImageBeats(
  scenes: PlannedScene[],
  words: NumberedWord[],
  generationMode: GenerationMode = 'image'
): PlannedScene[] {
  if (generationMode === 'video' || !Array.isArray(scenes) || scenes.length === 0) {
    return scenes;
  }

  const pickSplitFraming = (phrase: string, baseShot: string, baseAngle: string, offset: number): { shotSize: string; angle: string } => {
    const lower = phrase.toLowerCase();
    if (/\b(?:caravan|herd|fleet|beasts?|crowd|valley|desert|horizon|skyline|oasis|city|forest)\b/i.test(lower)) {
      return {
        shotSize: offset % 2 === 0 ? 'wide' : 'medium',
        angle: baseAngle === 'high' ? 'eye level' : 'high',
      };
    }
    const shotVariants = ['medium', 'close-up', 'wide', 'extreme close-up'];
    const angleVariants = ['eye level', 'low', 'high', 'dutch tilt'];
    const pickedShot = shotVariants[offset % shotVariants.length];
    return {
      shotSize: pickedShot === baseShot ? shotVariants[(offset + 1) % shotVariants.length] : pickedShot,
      angle: angleVariants[offset % angleVariants.length],
    };
  };

  return scenes.map((scene) => {
    const nextBeats: PlannedBeat[] = [];
    for (let bIdx = 0; bIdx < scene.beats.length; bIdx++) {
      const b = scene.beats[bIdx];
      const wordSpanLen = Math.max(1, b.wordRange[1] - b.wordRange[0] + 1);
      const textWc = (b.textSpan || '').trim().split(/\s+/).filter(Boolean).length;
      if (Math.max(wordSpanLen, textWc) <= 6) {
        nextBeats.push(b);
        continue;
      }

      const subPhrases = splitPhraseIntoSubBeats(b.textSpan, 6);
      if (subPhrases.length <= 1) {
        nextBeats.push(b);
        continue;
      }

      let cursor = b.wordRange[0];
      const maxEnd = b.wordRange[1];

      subPhrases.forEach((phrase, sIdx) => {
        const phraseWc = Math.max(1, phrase.trim().split(/\s+/).filter(Boolean).length);
        const isLast = sIdx === subPhrases.length - 1;
        const subStart = Math.min(cursor, maxEnd);
        const subEnd = isLast ? maxEnd : Math.min(maxEnd, subStart + phraseWc - 1);
        cursor = Math.min(maxEnd, subEnd + 1);

        const sliceWords = words.slice(subStart, subEnd + 1);
        const startSec = sliceWords[0]?.startSec ?? 0;
        const endSec = sliceWords[sliceWords.length - 1]?.endSec ?? startSec + 1.2;
        const subDuration = Math.max(0.6, Math.min(2.6, Math.round((endSec - startSec) * 10) / 10));
        const cleanPhrase = phrase.replace(/^[.,;:!?'"-]+|[.,;:!?'"-]+$/g, '').trim();
        const framing = pickSplitFraming(cleanPhrase, b.shotSize, b.angle, bIdx + sIdx);

        nextBeats.push({
          ...b,
          beatIndex: nextBeats.length + 1,
          wordRange: [subStart, subEnd],
          textSpan: sliceWords.length > 0 ? sliceWords.map((w) => w.word).join(' ') : phrase,
          depicts:
            sIdx === 0
              ? b.depicts
              : b.blockingCue
                ? `${b.blockingCue}, highlighting ${cleanPhrase}`
                : `Distinct visual follow-up showing ${cleanPhrase}`,
          shotSize: sIdx === 0 ? b.shotSize : framing.shotSize,
          angle: sIdx === 0 ? b.angle : framing.angle,
          newInfo: sIdx === 0 ? b.newInfo : `Fresh visual cut emphasizing ${cleanPhrase}`,
          estimatedSeconds: subDuration,
        });
      });
    }

    const reindexed = nextBeats.map((b, i) => ({ ...b, beatIndex: i + 1 }));
    const totalSec = Math.round(reindexed.reduce((acc, b) => acc + b.estimatedSeconds, 0) * 10) / 10;
    return {
      ...scene,
      beats: reindexed,
      estimatedSeconds: totalSec > 0 ? totalSec : scene.estimatedSeconds,
      averageBeatSeconds: reindexed.length > 0 ? Math.round((totalSec / reindexed.length) * 10) / 10 : scene.averageBeatSeconds,
    };
  });
}

const VIDEO_SPLIT_CONNECTORS = new Set([
  'and', 'but', 'or', 'nor', 'so', 'yet',
  'while', 'when', 'where', 'as', 'because', 'although', 'though', 'since', 'until',
  'that', 'which', 'who', 'from', 'into', 'across', 'toward', 'over', 'under',
  'through', 'behind', 'beside', 'after', 'before', 'during', 'powered', 'repeating', 'reminding',
]);

const VIDEO_HANGING_TAIL = new Set([
  'a', 'an', 'the', 'his', 'her', 'their', 'our', 'its', 'this', 'that',
  'of', 'in', 'on', 'at', 'by', 'for', 'to', 'with', 'from', 'into', 'onto',
  'and', 'but', 'or', 'installed', 'reported', 'examined', 'discovered', 'explained', 'emitted',
]);

/**
 * Splits oversized Text-to-Video scenes cleanly along clause/sentence boundaries so spoken
 * narration per scene matches targetVideoDuration (e.g., <= ~9 words for 3s clips)
 * instead of packing 20-29 word sentences into a 3-second clip.
 */
export function splitOversizedVideoScenes(
  scenes: PlannedScene[],
  words: NumberedWord[],
  generationMode: GenerationMode = 'image',
  targetVideoDuration?: number,
  options?: { preserveBeatBoundaries?: boolean }
): PlannedScene[] {
  if (generationMode !== 'video' || options?.preserveBeatBoundaries || !Array.isArray(scenes) || scenes.length === 0 || words.length === 0) {
    return scenes;
  }

  const clipSeconds = targetVideoDuration && targetVideoDuration > 0 ? targetVideoDuration : 5;
  const maxWordsPerClip = Math.max(7, Math.round(clipSeconds * 2.5));
  const hardWordCeiling = maxWordsPerClip + 2; // e.g., 10w max for 3s clips, 15w for 5s clips
  const minWordsPerChunk = Math.max(4, Math.floor(maxWordsPerClip * 0.5));

  const splitRangeIntoClipChunks = (rangeStart: number, rangeEnd: number): Array<[number, number]> => {
    const chunks: Array<[number, number]> = [];
    let cursor = rangeStart;

    while (cursor <= rangeEnd) {
      const remaining = rangeEnd - cursor + 1;
      if (remaining <= hardWordCeiling) {
        chunks.push([cursor, rangeEnd]);
        break;
      }

      const maxIdx = Math.min(rangeEnd, cursor + hardWordCeiling - 1);
      const targetIdx = Math.min(rangeEnd, cursor + maxWordsPerClip - 1);
      let chosenEnd = -1;

      // Priority 1: Terminal punctuation (. ! ? ; :) inside [cursor + minWordsPerChunk - 1 .. maxIdx]
      for (let idx = maxIdx; idx >= cursor + minWordsPerChunk - 1; idx--) {
        const wText = words[idx]?.word || '';
        if (/[.!?;:]["”']?$/.test(wText) && rangeEnd - idx >= minWordsPerChunk) {
          chosenEnd = idx;
          break;
        }
      }

      // Priority 2: Comma boundary inside window
      if (chosenEnd === -1) {
        for (let idx = maxIdx; idx >= cursor + minWordsPerChunk - 1; idx--) {
          const wText = words[idx]?.word || '';
          if (/[,]["”']?$/.test(wText) && rangeEnd - idx >= minWordsPerChunk) {
            chosenEnd = idx;
            break;
          }
        }
      }

      // Priority 3: Split right BEFORE a grammatical connector when left side avoids hanging tails
      if (chosenEnd === -1) {
        for (let idx = Math.min(maxIdx, targetIdx + 1); idx >= cursor + minWordsPerChunk; idx--) {
          const nextClean = (words[idx]?.word || '').toLowerCase().replace(/[^a-z]/g, '');
          const prevClean = (words[idx - 1]?.word || '').toLowerCase().replace(/[^a-z]/g, '');
          if (
            VIDEO_SPLIT_CONNECTORS.has(nextClean) &&
            !VIDEO_HANGING_TAIL.has(prevClean) &&
            rangeEnd - idx + 1 >= minWordsPerChunk
          ) {
            chosenEnd = idx - 1;
            break;
          }
        }
      }

      // Priority 4: Balanced clean break avoiding hanging articles/prepositions
      if (chosenEnd === -1) {
        let fallback = Math.min(targetIdx, rangeEnd - minWordsPerChunk);
        while (
          fallback > cursor + minWordsPerChunk - 1 &&
          VIDEO_HANGING_TAIL.has((words[fallback]?.word || '').toLowerCase().replace(/[^a-z]/g, ''))
        ) {
          fallback--;
        }
        chosenEnd = Math.max(cursor + minWordsPerChunk - 1, fallback);
      }

      chunks.push([cursor, chosenEnd]);
      cursor = chosenEnd + 1;
    }

    // Merge tiny final stub if needed
    if (chunks.length >= 2) {
      const last = chunks[chunks.length - 1];
      const prev = chunks[chunks.length - 2];
      const lastLen = last[1] - last[0] + 1;
      const prevLen = prev[1] - prev[0] + 1;
      if (lastLen < 4 && prevLen + lastLen <= hardWordCeiling + 2) {
        prev[1] = last[1];
        chunks.pop();
      }
    }

    return chunks;
  };

  const nextScenes: PlannedScene[] = [];
  const shotRotation = ['wide', 'medium', 'close-up'];
  const angleRotation = ['eye level', 'low', 'high'];

  for (const scene of scenes) {
    const beats = scene.beats || [];
    if (beats.length === 0) {
      nextScenes.push(scene);
      continue;
    }

    const sceneStart = beats[0].wordRange[0];
    const sceneEnd = beats[beats.length - 1].wordRange[1];
    const sceneWordCount = sceneEnd - sceneStart + 1;

    if (sceneWordCount <= hardWordCeiling) {
      nextScenes.push(scene);
      continue;
    }

    const chunkRanges = splitRangeIntoClipChunks(sceneStart, sceneEnd);
    chunkRanges.forEach(([cStart, cEnd], cIdx) => {
      const overlappingBeats = beats.filter(
        (b) => b.wordRange[1] >= cStart && b.wordRange[0] <= cEnd
      );
      const template = overlappingBeats[0] || beats[0];
      const sliceWords = words.slice(cStart, cEnd + 1);
      const chunkText = sliceWords.map((w) => w.word).join(' ');
      const chunkLen = sliceWords.length;

      // For short clips (<= 3.5s) or <= 9 words, use 1 cohesive clip beat; for longer clips allow 2 beats
      const makeTwoBeats = clipSeconds >= 4.5 && chunkLen >= 9;
      const subBeats: PlannedBeat[] = [];

      if (makeTwoBeats) {
        const mid = cStart + Math.floor(chunkLen / 2) - 1;
        const pairs: Array<[number, number]> = [
          [cStart, mid],
          [mid + 1, cEnd],
        ];
        pairs.forEach(([bStart, bEnd], bPos) => {
          const bw = words.slice(bStart, bEnd + 1);
          const bText = bw.map((w) => w.word).join(' ');
          const rawStart = bw[0]?.startSec ?? 0;
          const rawEnd = bw[bw.length - 1]?.endSec ?? rawStart + 1.5;
          subBeats.push({
            ...template,
            beatIndex: bPos + 1,
            wordRange: [bStart, bEnd],
            textSpan: bText,
            depicts:
              cIdx === 0 && bPos === 0
                ? template.depicts
                : `Story beat visualizing: ${bText.replace(/["']/g, '')}`,
            shotSize:
              cIdx === 0 && bPos === 0
                ? template.shotSize
                : shotRotation[(nextScenes.length + bPos) % shotRotation.length],
            angle:
              cIdx === 0 && bPos === 0
                ? template.angle
                : angleRotation[(nextScenes.length + bPos) % angleRotation.length],
            newInfo:
              cIdx === 0 && bPos === 0
                ? template.newInfo
                : bText.replace(/[.,;!?]+$/, ''),
            estimatedSeconds: Math.max(0.8, Math.round((rawEnd - rawStart) * 10) / 10),
          });
        });
      } else {
        const isLandscapeSpan = /\b(?:valley|ridge|mountain|horizon|tower|field|trail|sky|forest|landscape)\b/i.test(chunkText);
        const preferredShot =
          cIdx === 0
            ? template.shotSize
            : isLandscapeSpan
              ? (cIdx % 2 === 1 ? 'medium' : 'wide')
              : shotRotation[(nextScenes.length + cIdx) % shotRotation.length];

        subBeats.push({
          ...template,
          beatIndex: 1,
          wordRange: [cStart, cEnd],
          textSpan: chunkText,
          depicts:
            cIdx === 0
              ? template.depicts
              : `Story beat visualizing: ${chunkText.replace(/["']/g, '')}`,
          shotSize: preferredShot,
          angle: cIdx === 0 ? template.angle : angleRotation[(nextScenes.length + cIdx) % angleRotation.length],
          newInfo: cIdx === 0 ? template.newInfo : chunkText.replace(/[.,;!?]+$/, ''),
          estimatedSeconds: clipSeconds,
        });
      }

      nextScenes.push({
        ...scene,
        index: nextScenes.length + 1,
        narratorLine: chunkText,
        beats: subBeats,
        estimatedSeconds: clipSeconds,
        averageBeatSeconds: Math.round((clipSeconds / subBeats.length) * 10) / 10,
      });
    });
  }

  return nextScenes;
}

/**
 * Stage 2 directive and deterministic framing contrast for Opening 3s Visual Hook Priority.
 */
export function buildOpeningHookStage2Guidance(isVideoMode: boolean): string {
  const clipConstraint = isVideoMode
    ? 'Keep Video Mode clip cohesion intact: stay within the clip duration and subject continuity without cramming contradictory locations into one clip.'
    : 'Keep natural 2-6 word phrase cuts cleanly aligned to grammar boundaries.';
  return [
    '8. OPENING 3-SECOND VISUAL HOOK PRIORITY (Scene 1 beats starting under 3.0s):',
    '   - Make Beat 1 and immediate follow-up beats visually arresting instead of generic eye-level medium shots: choose bold contrasting shotSize + angle pairs (e.g., low angle hero silhouette, extreme close-up tactile detail, or stark wide contrast pivoting immediately to a close-up).',
    '   - Set intensity="high" on genuinely gripping opening moments.',
    `   - CANON & SPOILER SAFETY: NEVER spoil Withheld mysteries before their reveal scene and NEVER invent shock props outside the narration/Story Bible. ${clipConstraint}`,
  ].join('\n');
}

export function applyOpeningHookContrast(scenes: PlannedScene[]): PlannedScene[] {
  if (!Array.isArray(scenes) || scenes.length === 0) return scenes;

  return scenes.map((scene, sIdx) => {
    if (sIdx !== 0 || !Array.isArray(scene.beats) || scene.beats.length === 0) {
      return scene;
    }

    let elapsedSec = 0;
    const updatedBeats: PlannedBeat[] = [];

    for (let bIdx = 0; bIdx < scene.beats.length; bIdx++) {
      const beat = scene.beats[bIdx];
      const startsWithinOpeningWindow = elapsedSec < 3.0;
      elapsedSec += beat.estimatedSeconds || 0;

      if (!startsWithinOpeningWindow) {
        updatedBeats.push(beat);
        continue;
      }

      let nextShotSize = (beat.shotSize || 'medium').toLowerCase();
      let nextAngle = (beat.angle || 'eye level').toLowerCase();
      let nextIntensity = beat.intensity || 'medium';

      if (bIdx === 0) {
        if (nextShotSize === 'medium' && nextAngle === 'eye level') {
          nextAngle = 'low';
        }
        if (nextIntensity === 'low') {
          nextIntensity = 'medium';
        }
      } else {
        const prev = updatedBeats[bIdx - 1];
        const prevShot = (prev.shotSize || 'medium').toLowerCase();
        const prevAngle = (prev.angle || 'eye level').toLowerCase();

        if (nextShotSize === prevShot && nextAngle === prevAngle) {
          if (prevShot === 'close-up' || prevShot === 'extreme close-up') {
            nextShotSize = 'medium';
            nextAngle = prevAngle === 'low' ? 'eye level' : 'low';
          } else {
            nextShotSize = 'close-up';
            nextAngle = prevAngle === 'eye level' ? 'low' : 'eye level';
          }
        }
      }

      updatedBeats.push({
        ...beat,
        shotSize: nextShotSize,
        angle: nextAngle,
        intensity: nextIntensity,
      });
    }

    return {
      ...scene,
      beats: updatedBeats,
    };
  });
}

/**
 * Main Stage 2 entry point
 */
export async function stage2GenerateBeatPlan(
  words: NumberedWord[],
  bible: StoryBible,
  format: StoryFormat = 'long',
  generationMode: GenerationMode = 'image',
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  provider: AiProvider = 'gemini',
  groqModel?: string,
  targetVideoDuration?: number,
  openingHookPriority?: boolean
): Promise<PlannedScene[]> {
  const isShortForm = format === 'short';
  const isVideoMode = generationMode === 'video';
  const clipSeconds = targetVideoDuration && targetVideoDuration > 0 ? targetVideoDuration : 5;
  const maxWordsPerVideoScene = Math.max(6, Math.round(clipSeconds * 2.2));
  const videoBeatsPerClip = clipSeconds <= 4.5 ? '1 to 2' : '2 to 3';

  const pacingDesc = isVideoMode
    ? isShortForm
      ? `SHORT-FORM VIDEO PACING (~${clipSeconds}s CLIPS): partition into ~${clipSeconds}s scene clips (max ~${maxWordsPerVideoScene} spoken words per scene, ${videoBeatsPerClip} cohesive beats per clip, min dwell 0.8s, max dwell ${Math.max(2.0, clipSeconds)}s)`
      : `LONG-FORM VIDEO PACING (~${clipSeconds}s CLIPS): cinematic scene clips (max ~${maxWordsPerVideoScene} spoken words per scene, ${videoBeatsPerClip} cohesive beats per clip, min dwell 0.8s, max dwell ${Math.max(3.0, clipSeconds)}s)`
    : isShortForm
      ? 'SHORT-FORM PHRASE-CUT IMAGE PACING: rapid phrase-level cuts every 2 to 6 words (~0.7s to 2.0s per image) so every spoken phrase lands on a distinct visual frame'
      : 'LONG-FORM PHRASE-CUT IMAGE PACING: phrase-level visual cuts every 2 to 6 words (~0.7s to 2.4s per image) along natural grammatical phrase boundaries so every spoken phrase receives its own fresh visual composition';

  const segmentationRule1 = isVideoMode
    ? `1. COHESIVE ${clipSeconds}-SECOND CLIP BUDGETING: Each Scene represents ONE continuous ~${clipSeconds}s video clip (keep spoken narration ~${maxWordsPerVideoScene} words max per Scene; if a sentence is longer, split strictly at complete grammatical clause boundaries or punctuation such as a comma, period, or conjunction, and NEVER leave a dangling transitive verb or preposition like "...revealing" or "...with a" at the end of a Scene). Within each Scene clip, plan ${videoBeatsPerClip} cohesive beats sharing a continuous physical space and subject progression.`
    : '1. MULTI-SCENE STRUCTURE + PHRASE-LEVEL VISUAL SEGMENTATION (2-6 WORDS PER BEAT): Whenever narration exceeds ~22 words OR shifts between distinct settings, interior/exterior spaces, or lightingArc phases (e.g. dark flooded interior -> sunlit exterior surface), split into 2 to 5 chronological Scenes (each with its own matching timeOfDay and lightingState). Never collapse an entire 25+ word multi-location story into 1 giant Scene. Inside each Scene, split spoken narration at natural grammatical/syntactic phrase boundaries aiming for ~2 to 6 words per beat (~0.7s to 2.4s each). NEVER strand bare articles or hanging prepositions ("with a", "of the") alone, and give EVERY beat a distinct focal subject, shotSize, or angle.';

  const dynamicRule5 = isVideoMode
    ? `5. FAST CUTS & CLIP COHESION: Fast cuts (< 1.2s) allowed ONLY if intensity="high" and newInfo adds a distinct visual action. Never pack two contradictory location jumps inside one ${clipSeconds}s clip.`
    : '5. VISUAL SHIFT PER PHRASE & CLOSING META CUES: Each 2-6 word beat MUST vary shotSize, angle, or focal subject/detail in depicts & newInfo. If narration ends with transition/credit lines ("screen cuts to black", "fades to black", "built this project", "subscribe"), depict a silent receding silhouette into an empty shadow void or wordless closing story horizon (NEVER invent CRT/computer monitors or write "white text" / credits).';

  const indexedWordsText = words
    .map((w) => `[${w.index}] ${w.word} (${w.startSec}s-${w.endSec}s)`)
    .join(' ');

  const locationsContract = bible.locations
    .map((l) => (l.spatialPlacement ? `${l.id} [${l.spatialPlacement}]` : l.id))
    .join('; ');
  const lightingContract = (bible.lightingArc || [])
    .map((lp) => `${lp.phase} (${lp.timeOfDay}): ${lp.lightingDescription}`)
    .join(' -> ');
  const parallelContract = (bible.parallelCast || [])
    .map((pc) => `${pc.sourceId} <-> ${pc.parallelId} (${pc.continuityBridge})`)
    .join('; ');

  const rawScenesGuidance = isVideoMode
    ? '1. COHESIVE'
    : '1. MULTI-SCENE';
  void rawScenesGuidance;

  const castContract = bible.cast
    .map((c) => `${c.id} (${c.role}${c.blockingDefault ? `, Default Blocking: ${c.blockingDefault}` : ''})`)
    .join('; ');

  const prompt = `You are a cinematic storyboard director.
Divide the following narration words into PICTURE BEATS.
Format: ${format === 'short' ? '9:16 Vertical Portrait' : '16:9 Widescreen Landscape'}.
Mode: ${generationMode === 'video' ? `Text to Video (${clipSeconds}s clips)` : 'Text to Image'}.
${pacingDesc}.

STORY BIBLE CONTRACT:
Cast: ${castContract}
${parallelContract ? `Parallel Cast Links: ${parallelContract}` : ''}
Threat: ${bible.threat.canonicalLook}
Locations: ${locationsContract}
${bible.spatialMap ? `Spatial Map: ${bible.spatialMap}` : ''}
${lightingContract ? `Lighting Arc: ${lightingContract}` : ''}
Referents: ${bible.referents.map((r) => `"${r.phrase}" -> ${r.concreteEntity} (${r.visualDepiction})`).join('; ')}
Withheld (Do NOT reveal cause): ${bible.withheld.join('; ')}
Forbidden: ${bible.forbidden.join('; ')}

INDEXED NARRATION WORDS (Tile from word 0 to word ${words.length - 1} with NO GAPS and NO OVERLAPS):
"""
${indexedWordsText}
"""

RULES FOR BEAT PLANNING:
${segmentationRule1}
2. CONTINUOUS TILING & SEQUENTIAL SCENE NUMBERS: Number scenes sequentially starting at 1 (1, 2, 3...). The first beat of Scene 1 MUST start at word 0. Every beat's startWordIndex must equal the previous beat's endWordIndex + 1 across scenes too. The final beat of the last scene must end at word ${words.length - 1}.
3. FIGURATIVE LINES & VISUAL SIMILES: For lines in Bible Referents, mark kind="figurative", set referentId, and depict the concrete referent, NOT the spoken metaphor. Tag shotRole appropriately (story_action, dialogue_acting, explainer_cutaway, visual_simile, or match_cut_pair).
4. WITHHELD MYSTERIES: For moments that the story hides, mark kind="withheld-effect", and depict only physical effects or reactions, NEVER the hidden source.
${dynamicRule5}
6. NO REPEATED BEAT ACTIONS: Each beat in a scene must advance to a visibly different moment matching its own spoken clause (e.g., if Beat 1 pulls an object, a later reaction beat like "hears a whisper" must show the character freezing/glancing toward the shadows, NEVER pulling the object again).
7. LIGHTING & TIME OF DAY (CONTINUOUS-SENTENCE COHESION): Assign scene "timeOfDay" and "lightingState" matching the Lighting Arc using purely visual descriptive words (ZERO Kelvin numbers, ZERO sound/audio words like hum/buzz). If two adjacent Scenes split ONE unbroken sentence or continuous stretch with NO explicit time-of-day shift or indoor/outdoor threshold crossing, keep their "timeOfDay" and "lightingState" cohesive instead of snapping between harsh white sun and dark sunset.
8. OVERLAY TEXT & SHOT VOCABULARY: If narration mentions an explicit year/date, put it in "overlayText", never in image prose. shotSize in ['wide', 'medium', 'close-up', 'extreme close-up', 'over-the-shoulder']. Angle in ['eye level', 'high', 'low', 'overhead', 'dutch tilt']. OTS strictly requires two distinct people visible in the shot (never use OTS for a solo character).
9. ACTIVE ACTOR CARRYOVER & SPATIAL BLOCKING: Always carry active animate characters forward into "subjectIds", "depicts", and "blockingCue" across verb/predicate cuts that omit the noun subject (e.g. Beat 1 "A hooded nomad" -> Beat 2 "guides a caravan..." MUST keep the nomad in "subjectIds" visibly positioned AT THE FRONT guiding the beasts in "blockingCue" and "depicts", never vanishing!). Never swap a named lead character for a generic pronoun or unnamed machine across consecutive beats of the same sentence.
10. VERB-TARGET SIGHTLINE RULE: Whenever a beat's spoken phrase uses a search, approach, or gaze verb with a visible target/landmark (e.g. "seeking an oasis", "spotting the tower", "approaching the ruin"), NEVER frame an isolated close-up of a face alone that hides the destination! Frame "wide" or "medium" showing the seeker positioned in foreground/midground with clear sightline toward the visible target landmark on the horizon.
11. CLOSE-UP GUARD, CHRONOLOGICAL CAST & SHOT VARIETY: NEVER assign shotSize="close-up" or "extreme close-up" to a multi-person room, kneeling full-body action, or exterior landscape vista (use "medium" or "wide"). Only include cast IDs in "subjectIds" who have ALREADY entered the story by THAT beat (NEVER place a late-story character into earlier historical scenes before they appear). Assign the exact depicted location ID and vary shotSize and angle across consecutive beats instead of repeating "wide" twice or repeating "eye level" across every beat.${openingHookPriority ? `\n${buildOpeningHookStage2Guidance(isVideoMode)}` : ''}

Output valid JSON matching the schema without em dashes.`;

  let parsed: any;

  if (provider === 'groq') {
    const groqBeatPlanSchema = `

EXACT REQUIRED JSON STRUCTURE (use these exact camelCase keys and enum values):
{
  "scenes": [
    {
      "index": 1,
      "narratorLine": "Full verbatim narration words covered by this scene",
      "timeOfDay": "Cohesive time of day matching Lighting Arc",
      "lightingState": "Purely visual natural lighting words without Kelvin numbers or sound words",
      "beats": [
        {
          "startWordIndex": 0,
          "endWordIndex": 4,
          "depicts": "One plain sentence of what is visible in story terms",
          "kind": "literal | figurative | withheld-effect",
          "referentId": "Optional referent id when figurative",
          "intensity": "low | medium | high",
          "subjectIds": ["cast_id_present_in_shot"],
          "shotSize": "wide | medium | close-up | extreme close-up | over-the-shoulder",
          "angle": "eye level | high | low | overhead | dutch tilt",
          "shotRole": "story_action | dialogue_acting | explainer_cutaway | visual_simile | match_cut_pair",
          "transitionHint": "Optional visual bridge from previous beat",
          "blockingCue": "Concrete spatial blocking of active subjects in frame",
          "newInfo": "Specific new visual change not shown in earlier beats",
          "overlayText": "Optional year/date for editor only"
        }
      ]
    }
  ]
}`;

    parsed = await executeJsonLlmCall<any>({
      provider: 'groq',
      apiKey,
      systemPrompt: 'You are a cinematic storyboard director. Divide narration words into picture beats. Output valid JSON without em dashes.',
      userPrompt: `${prompt}${groqBeatPlanSchema}`,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
    });
  } else {
    parsed = await executeGeminiSchemaCall<any>({
      apiKey,
      prompt,
      modelQuality,
      responseSchema: BEAT_PLAN_SCHEMA,
      temperature: 0.2,
      thinkingLevel: 'minimal',
      errorContext: 'Beat Plan generation',
      userSignal,
      onRetryMessage: (attempt, _max, delayMs) => {
        if (onStatusMessage) {
          onStatusMessage(`Planning visual story beats (Attempt ${attempt}/4, waiting ${Math.round(delayMs / 1000)}s)...`);
        }
      },
    });
  }

  const validatedPlan = validateStage2PlanWithZod(parsed);
  const rawScenesList = validatedPlan.scenes.length > 0 ? validatedPlan.scenes : Array.isArray(parsed?.scenes) ? parsed.scenes : [];

  const rawScenes: PlannedScene[] = rawScenesList.map((sc: any, scIdx: number) => {
    const beats: PlannedBeat[] = (sc.beats || []).map((b: any, bIdx: number) => {
      const start = Math.max(0, Math.min(words.length - 1, b.startWordIndex || 0));
      const end = Math.max(start, Math.min(words.length - 1, b.endWordIndex || start));
      const spanWords = words.slice(start, end + 1);
      const startSec = spanWords[0]?.startSec || 0;
      const endSec = spanWords[spanWords.length - 1]?.endSec || startSec + 1.5;
      const duration = Math.max(0.5, Math.round((endSec - startSec) * 10) / 10);

      return {
        beatIndex: bIdx + 1,
        wordRange: [start, end] as [number, number],
        textSpan: spanWords.map((w) => w.word).join(' '),
        depicts: b.depicts || '',
        kind: b.kind || 'literal',
        referentId: b.referentId,
        intensity: b.intensity || 'medium',
        subjectIds: Array.isArray(b.subjectIds) ? b.subjectIds : [],
        shotSize: b.shotSize || 'medium',
        angle: b.angle || 'eye level',
        shotRole: b.shotRole || 'story_action',
        transitionHint: typeof b.transitionHint === 'string' ? b.transitionHint.trim() : undefined,
        blockingCue: typeof b.blockingCue === 'string' && b.blockingCue.trim() ? b.blockingCue.trim() : undefined,
        newInfo: b.newInfo || '',
        overlayText: b.overlayText,
        estimatedSeconds: duration,
      };
    });

    const totalSec = beats.reduce((acc, b) => acc + b.estimatedSeconds, 0);

    return {
      index: scIdx + 1,
      narratorLine: sc.narratorLine || beats.map((b) => b.textSpan).join(' '),
      beats,
      estimatedSeconds: Math.round(totalSec * 10) / 10,
      averageBeatSeconds: beats.length > 0 ? Math.round((totalSec / beats.length) * 10) / 10 : 0,
      fastCutRatio: 0,
      timeOfDay: typeof sc.timeOfDay === 'string' ? sc.timeOfDay.trim() : undefined,
      lightingState: typeof sc.lightingState === 'string' ? sc.lightingState.trim() : undefined,
    };
  });

  const fallbackScenes: PlannedScene[] =
    rawScenes.length > 0
      ? rawScenes
      : words.length > 0
        ? [
            {
              index: 1,
              narratorLine: words.map((w) => w.word).join(' '),
              beats: [
                {
                  beatIndex: 1,
                  wordRange: [0, words.length - 1],
                  textSpan: words.map((w) => w.word).join(' '),
                  depicts: `Visual moment depicting: ${words.slice(0, 12).map((w) => w.word).join(' ')}`,
                  kind: 'literal',
                  intensity: 'medium',
                  subjectIds: bible.cast?.[0]?.id ? [bible.cast[0].id] : [],
                  shotSize: 'medium',
                  angle: 'eye level',
                  shotRole: 'story_action',
                  newInfo: words.slice(0, 8).map((w) => w.word).join(' '),
                  estimatedSeconds: Math.max(
                    1.0,
                    Math.round(((words[words.length - 1]?.endSec || 2.0) - (words[0]?.startSec || 0)) * 10) / 10
                  ),
                },
              ],
              estimatedSeconds: Math.max(
                1.0,
                Math.round(((words[words.length - 1]?.endSec || 2.0) - (words[0]?.startSec || 0)) * 10) / 10
              ),
              averageBeatSeconds: 2.0,
              fastCutRatio: 0,
              timeOfDay: bible.lightingArc?.[0]?.timeOfDay,
              lightingState: bible.lightingArc?.[0]?.lightingDescription,
            },
          ]
        : [];

  const repairedScenes = normalizeAndRepairStage2Scenes(fallbackScenes, words, bible);
  const videoSplitScenes = splitOversizedVideoScenes(repairedScenes, words, generationMode, targetVideoDuration);
  const pacedScenes = enforceStage2Pacing(videoSplitScenes, words, format, generationMode, targetVideoDuration);
  const splitScenes = splitOversizedImageBeats(pacedScenes, words, generationMode);
  const finalPlanned = normalizeAndRepairStage2Scenes(splitScenes, words, bible);
  return openingHookPriority ? applyOpeningHookContrast(finalPlanned) : finalPlanned;
}

/**
 * Guarantees deterministic Stage 2 structural invariants for ANY story or style:
 * 1. Scene indices are strictly sequential 1..N (prevents duplicate SCENE I collisions).
 * 2. Word coverage spans 0..words.length-1 with zero skipped words and zero duplicate overlaps.
 * 3. Each scene's narratorLine matches its actual beats[].textSpan.
 * 4. Solo-subject scenes cannot keep Over-the-Shoulder (OTS) shots.
 */
export function normalizeAndRepairStage2Scenes(
  scenes: PlannedScene[],
  words: NumberedWord[],
  bible?: StoryBible
): PlannedScene[] {
  if (!Array.isArray(scenes) || scenes.length === 0 || words.length === 0) {
    return scenes;
  }

  const maxIdx = words.length - 1;
  const castCount = Array.isArray(bible?.cast) ? bible.cast.length : 0;
  const primarySubjectId = bible?.cast?.[0]?.id;

  const buildBeatsFromWordRange = (startIdx: number, endIdx: number, templateBeat?: PlannedBeat): PlannedBeat[] => {
    const safeStart = Math.max(0, Math.min(maxIdx, startIdx));
    const safeEnd = Math.max(safeStart, Math.min(maxIdx, endIdx));
    const sliceText = words.slice(safeStart, safeEnd + 1).map((w) => w.word).join(' ');
    const subPhrases = splitPhraseIntoSubBeats(sliceText, 6);
    const phrases = subPhrases.length > 0 ? subPhrases : [sliceText];
    const shotCycle = ['wide', 'medium', 'close-up'];
    const angleCycle = ['eye level', 'low', 'high'];

    let cursor = safeStart;
    return phrases.map((phrase, idx) => {
      const wc = Math.max(1, phrase.trim().split(/\s+/).filter(Boolean).length);
      const isLast = idx === phrases.length - 1;
      const bStart = Math.min(cursor, safeEnd);
      const bEnd = isLast ? safeEnd : Math.min(safeEnd, bStart + wc - 1);
      cursor = Math.min(safeEnd, bEnd + 1);
      const spanWords = words.slice(bStart, bEnd + 1);
      const startSec = spanWords[0]?.startSec ?? 0;
      const endSec = spanWords[spanWords.length - 1]?.endSec ?? startSec + 1.2;
      const dur = Math.max(0.5, Math.round((endSec - startSec) * 10) / 10);
      const cleanPhrase = phrase.replace(/^[.,;:!?'"-]+|[.,;:!?'"-]+$/g, '').trim();

      return {
        beatIndex: idx + 1,
        wordRange: [bStart, bEnd] as [number, number],
        textSpan: spanWords.map((w) => w.word).join(' ') || cleanPhrase,
        depicts:
          templateBeat?.depicts && phrases.length === 1
            ? templateBeat.depicts
            : `Visual moment depicting: ${cleanPhrase}`,
        kind: templateBeat?.kind || 'literal',
        intensity: idx === 0 ? 'medium' : templateBeat?.intensity || 'medium',
        subjectIds:
          templateBeat?.subjectIds && templateBeat.subjectIds.length > 0
            ? templateBeat.subjectIds
            : primarySubjectId
              ? [primarySubjectId]
              : [],
        shotSize: shotCycle[idx % shotCycle.length],
        angle: angleCycle[idx % angleCycle.length],
        shotRole: templateBeat?.shotRole || 'story_action',
        newInfo: cleanPhrase,
        estimatedSeconds: dur,
      };
    });
  };

  // First pass: check if leading words (0..firstStart-1) were completely omitted by the LLM
  const normalized = scenes.map((sc, sIdx) => ({
    ...sc,
    index: sIdx + 1,
    beats: (sc.beats || []).map((b) => ({ ...b })),
  }));

  const firstBeatStart = normalized[0]?.beats?.[0]?.wordRange?.[0] ?? 0;
  if (firstBeatStart > 0) {
    // Check if Scene 1's narratorLine corresponds to the omitted leading words [0 .. firstBeatStart - 1]
    const missingWordCount = firstBeatStart;
    const expectedPrefixTokens = (normalized[0].narratorLine || '').trim().split(/\s+/).filter(Boolean);
    const firstSceneStartsAfterPrefix = normalized[0].beats[0].wordRange[0] >= missingWordCount;

    if (firstSceneStartsAfterPrefix && expectedPrefixTokens.length > 0 && Math.abs(expectedPrefixTokens.length - missingWordCount) <= 3) {
      // Scene 1's beats actually belong to Scene 2 (or Scene 1 missed its own beats): restore Scene 1 beats for [0..firstBeatStart-1]
      const restoredFirstSceneBeats = buildBeatsFromWordRange(0, firstBeatStart - 1, normalized[0].beats[0]);
      if (normalized.length > 1 && normalized[1].beats.length > 0 && normalized[1].beats[0].wordRange[0] === firstBeatStart) {
        normalized[0].beats = restoredFirstSceneBeats;
      } else {
        normalized[0].beats = [...restoredFirstSceneBeats, ...normalized[0].beats];
      }
    } else if (normalized[0].beats.length > 0) {
      // Prepend missing opening phrase to Beat 1 or insert a dedicated opening beat
      if (missingWordCount >= 4) {
        const openingBeats = buildBeatsFromWordRange(0, firstBeatStart - 1, normalized[0].beats[0]);
        normalized[0].beats = [...openingBeats, ...normalized[0].beats];
      } else {
        const newEnd = Math.max(0, normalized[0].beats[0].wordRange[1]);
        const spanWords = words.slice(0, newEnd + 1);
        normalized[0].beats[0].wordRange = [0, newEnd];
        normalized[0].beats[0].textSpan = spanWords.map((w) => w.word).join(' ');
      }
    }
  }

  // Second pass: walk every beat sequentially and close any gaps/overlaps strictly from word 0..maxIdx
  let cursor = 0;
  const repaired: PlannedScene[] = [];

  for (let sIdx = 0; sIdx < normalized.length; sIdx++) {
    const sc = normalized[sIdx];
    const nextBeats: PlannedBeat[] = [];

    for (let bIdx = 0; bIdx < sc.beats.length; bIdx++) {
      if (cursor > maxIdx) break;
      const b = sc.beats[bIdx];
      const rawLen = Math.max(1, (b.wordRange?.[1] ?? cursor) - (b.wordRange?.[0] ?? cursor) + 1);
      const start = cursor;
      const end = Math.min(maxIdx, start + rawLen - 1);
      cursor = end + 1;

      const spanWords = words.slice(start, end + 1);
      const startSec = spanWords[0]?.startSec ?? 0;
      const endSec = spanWords[spanWords.length - 1]?.endSec ?? startSec + 1.2;
      const dur = Math.max(0.5, Math.round((endSec - startSec) * 10) / 10);

      // Guard against Over-the-Shoulder (OTS) when fewer than 2 animate/cast subjects exist in the beat
      let shotSize = b.shotSize || 'medium';
      const bibleLocationIds = new Set((bible?.locations || []).map((l) => l.id.toLowerCase().trim()));
      const bibleCastIds = new Set([
        ...(bible?.cast || []).map((c) => c.id.toLowerCase().trim()),
        ...(bible?.parallelCast || []).flatMap((pc) => [
          pc.sourceId.toLowerCase().trim(),
          pc.parallelId.toLowerCase().trim(),
        ]),
      ]);
      const locationNounRegex =
        /\b(?:aisle|room|hallway|library|cabin|church|street|sky|ocean|forest|house|corridor|observatory|chamber|workshop|kitchen|diner|cavern|lab|laboratory|cockpit|mansion|alley|bridge|harbor|beach|shore|tower|train|car|boat|ship|stage|studio|booth|cell|vault|ruins|desert|oasis|jungle|mountain|cave|tunnel|office|classroom|hospital|clinic|garden|yard|market|plaza|square|crossroads|stall|scene)\b/i;
      const personSubCount = (b.subjectIds || []).filter((id) => {
        const lower = id.toLowerCase().trim();
        if (!lower || bibleLocationIds.has(lower) || locationNounRegex.test(lower)) return false;
        if (bibleCastIds.size > 0) {
          return (
            bibleCastIds.has(lower) ||
            /\b(?:threat|monster|dead|crowd|villagers|peasants|guards|soldiers|crew|operatives)\b/i.test(lower)
          );
        }
        return true;
      }).length;
      if (shotSize === 'over-the-shoulder' && (castCount < 2 || personSubCount < 2)) {
        shotSize = bIdx % 2 === 0 ? 'close-up' : 'medium';
      }

      // Guard against Close-Up / Extreme Close-Up on multi-person room interiors, kneeling full-body actions, or exterior wide landscapes
      if (shotSize === 'close-up' || shotSize === 'extreme close-up') {
        const beatFrameText = `${b.textSpan || ''} ${b.depicts || ''}`;
        const depictsInteriorRoom =
          /\b(?:interior|submersible|cabin|room|chamber|hallway|corridor|floor\s+grating|occupies\s+the\s+frame\s+between|across\s+from\s+each\s+other)\b/i.test(
            beatFrameText
          );
        const depictsBodyAndLandscape =
          /\b(?:kneels?|kneeling|standing\s+(?:beside|in|before|behind|on)|walking\s+across)\b/i.test(beatFrameText) &&
          /\b(?:ridge|valley|tower|mast|mountain|field|trail|sky|forest|horizon|concrete\s+blocks)\b/i.test(beatFrameText);
        const explicitlyTightDetail =
          /\b(?:hand|hands|finger|fingers|palm|eye|eyes|face|goggles|dial|knob|gauge|screen|display|data-pad|wrist|trigger|boot|foot)\b/i.test(
            b.depicts || ''
          );
        if (personSubCount >= 2 || depictsBodyAndLandscape || (depictsInteriorRoom && !explicitlyTightDetail)) {
          shotSize = 'medium';
        }
      }

      nextBeats.push({
        ...b,
        beatIndex: nextBeats.length + 1,
        wordRange: [start, end],
        textSpan: spanWords.map((w) => w.word).join(' '),
        shotSize,
        estimatedSeconds: dur,
      });
    }

    if (nextBeats.length > 0) {
      const totalSec = nextBeats.reduce((acc, b) => acc + b.estimatedSeconds, 0);
      repaired.push({
        ...sc,
        index: repaired.length + 1,
        narratorLine: nextBeats.map((b) => b.textSpan).join(' '),
        beats: nextBeats,
        estimatedSeconds: Math.round(totalSec * 10) / 10,
        averageBeatSeconds: Math.round((totalSec / nextBeats.length) * 10) / 10,
      });
    }
  }

  // Ensure any trailing words after cursor are attached cleanly to the final scene
  if (cursor <= maxIdx && repaired.length > 0) {
    const lastScene = repaired[repaired.length - 1];
    const lastBeat = lastScene.beats[lastScene.beats.length - 1];
    const start = lastBeat ? lastBeat.wordRange[0] : cursor;
    const spanWords = words.slice(start, maxIdx + 1);
    const startSec = spanWords[0]?.startSec ?? 0;
    const endSec = spanWords[spanWords.length - 1]?.endSec ?? startSec + 1.5;

    if (maxIdx - cursor + 1 >= 6 && lastBeat) {
      const extraBeats = buildBeatsFromWordRange(cursor, maxIdx, lastBeat);
      lastScene.beats.push(...extraBeats.map((eb, i) => ({ ...eb, beatIndex: lastScene.beats.length + i + 1 })));
    } else if (lastBeat) {
      lastBeat.wordRange = [start, maxIdx];
      lastBeat.textSpan = spanWords.map((w) => w.word).join(' ');
      lastBeat.estimatedSeconds = Math.max(0.5, Math.round((endSec - startSec) * 10) / 10);
    }

    lastScene.narratorLine = lastScene.beats.map((b) => b.textSpan).join(' ');
    const totalSec = lastScene.beats.reduce((acc, b) => acc + b.estimatedSeconds, 0);
    lastScene.estimatedSeconds = Math.round(totalSec * 10) / 10;
    lastScene.averageBeatSeconds = Math.round((totalSec / lastScene.beats.length) * 10) / 10;
  }

  // Third pass: Deterministic Actor Carryover, Verb-Target Sightline & Continuous-Sentence Lighting Cohesion
  const animateCastIds = (bible?.cast || [])
    .filter((c) => !/\b(?:caravan|beasts?|flock|crowd|machinery|machine|ship|vessel|train)\b/i.test(`${c.id} ${c.role}`))
    .map((c) => c.id);
  const primaryAnimateActor = animateCastIds[0] || bible?.cast?.[0]?.id;
  const locationLookup = new Map<string, string>(
    (bible?.locations || []).map((l) => [l.id.toLowerCase().replace(/_/g, ' '), l.id])
  );
  const leadingVerbRegex =
    /^(?:guides|leads|steers|herds|escorts|drives|pulls|carries|crosses|traverses|walks|marches|runs|rides|enters|opens|pulls|reaches|seeks|seeking|searches|searching|approaches|approaching|spots|spotting|gazes|gazing|looks|looking|stares|staring)\b/i;
  const guideVerbRegex = /\b(?:guides|leads|steers|herds|escorts|leading|guiding)\b/i;
  const sightlineVerbTargetRegex =
    /\b(?:seeking|searching\s+for|looking\s+for|spotting|approaching|heading\s+toward|gazing\s+toward|scanning\s+for)\s+(?:an?\s+|the\s+)?([a-z0-9_-]+(?:\s+[a-z0-9_-]+)?)/i;
  const timeShiftCueRegex = /\b(?:sunset|sunrise|dawn|dusk|nightfall|midnight|hours?\s+later|next\s+morning|meanwhile|enters?\s+(?:the|a)|steps?\s+into|inside\s+the)\b/i;

  let activeActorId: string | undefined = undefined;
  const fullNarrationLower = words.map((w) => w.word).join(' ').toLowerCase();

  // Compute earliest narration word index where each named cast member actually enters the story
  const castFirstMentionIdx = new Map<string, number>();
  for (const c of bible?.cast || []) {
    const candidateTerms = [
      ...c.id.toLowerCase().replace(/_/g, ' ').split(/\s+/),
      ...(c.role || '').toLowerCase().split(/\s+/),
    ].filter((t) => t.length >= 4 && !/^(?:local|main|lead|young|old|man|woman|person|figure|cast)$/.test(t));
    if (candidateTerms.length === 0) continue;
    let firstIdx = Number.POSITIVE_INFINITY;
    for (let wi = 0; wi < words.length; wi++) {
      const cleanW = (words[wi].word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (candidateTerms.some((term) => cleanW === term || cleanW.startsWith(term))) {
        firstIdx = wi;
        break;
      }
    }
    if (Number.isFinite(firstIdx)) {
      castFirstMentionIdx.set(c.id.toLowerCase(), firstIdx);
    }
  }

  for (let sIdx = 0; sIdx < repaired.length; sIdx++) {
    const sc = repaired[sIdx];

    // Cohesive lighting across scenes splitting a single unbroken sentence without an explicit temporal/threshold jump
    if (sIdx > 0) {
      const prevSc = repaired[sIdx - 1];
      const prevEndsSentence = /[.!?]["']?$/.test((prevSc.narratorLine || '').trim());
      const curStartsLowerOrParticiple = /^[a-z]/.test((sc.narratorLine || '').trim()) || /^(?:seeking|searching|carrying|following|and|while|as)\b/i.test((sc.narratorLine || '').trim());
      if ((!prevEndsSentence || curStartsLowerOrParticiple) && !timeShiftCueRegex.test(sc.narratorLine || '')) {
        if (prevSc.timeOfDay) sc.timeOfDay = prevSc.timeOfDay;
        if (prevSc.lightingState) sc.lightingState = prevSc.lightingState;
      }
    }

    for (let bIdx = 0; bIdx < sc.beats.length; bIdx++) {
      const b = sc.beats[bIdx];
      const span = (b.textSpan || '').trim();
      const spanLower = span.toLowerCase();
      const hasOtherHumanGroup = /\b(?:town|farmers|hikers|researchers|villagers|workers|crowd|people|listeners)\b/i.test(spanLower);
      const beatStartWord = b.wordRange?.[0] ?? 0;

      // Remove cast IDs hallucinated BEFORE their chronological entry when another actor/group or pure location is active
      let currentSubjects = (Array.isArray(b.subjectIds) ? [...b.subjectIds] : []).filter((id) => {
        const firstIdx = castFirstMentionIdx.get(id.toLowerCase());
        if (typeof firstIdx === 'number' && beatStartWord + 4 < firstIdx) {
          const hasPronounForSelf = /\b(?:he|him|his|she|her|hers)\b/i.test(spanLower);
          const idSpaced = id.toLowerCase().replace(/_/g, ' ');
          if (!spanLower.includes(idSpaced) && (!hasPronounForSelf || hasOtherHumanGroup)) {
            return false;
          }
        }
        return true;
      });
      b.subjectIds = currentSubjects;

      // Track last active animate cast member once they have actually entered the story
      const explicitAnimate = currentSubjects.find((id) =>
        animateCastIds.some((aid) => aid.toLowerCase() === id.toLowerCase())
      );
      if (explicitAnimate) {
        activeActorId = explicitAnimate;
      } else if (primaryAnimateActor) {
        const primaryFirstIdx = castFirstMentionIdx.get(primaryAnimateActor.toLowerCase());
        const primaryCanAppearHere =
          typeof primaryFirstIdx !== 'number' || beatStartWord + 4 >= primaryFirstIdx || fullNarrationLower.length < 180;
        const mentionsPrimaryInText =
          new RegExp(`\\b${primaryAnimateActor.replace(/_/g, '[\\s_]?')}\\b`, 'i').test(spanLower) ||
          (primaryCanAppearHere && /\b(?:he|him|his|she|her|hers|nomad|traveler|wanderer|protagonist)\b/i.test(spanLower) && !hasOtherHumanGroup);
        if (mentionsPrimaryInText) {
          activeActorId = primaryAnimateActor;
        }
      }

      // Carry active actor forward on verb/predicate continuation or re-entry beats that omit them (never onto distinct crowd/other-group beats)
      const needsActorCarryover =
        activeActorId &&
        !hasOtherHumanGroup &&
        !currentSubjects.some((id) => id.toLowerCase() === activeActorId!.toLowerCase()) &&
        (leadingVerbRegex.test(span) ||
          /\b(?:he|him|his|she|her|hers|nomad|protagonist)\b/i.test(spanLower) ||
          currentSubjects.length === 0 ||
          guideVerbRegex.test(span));

      if (needsActorCarryover && activeActorId) {
        b.subjectIds = [activeActorId, ...currentSubjects];
        const actorRole = bible?.cast?.find((c) => c.id === activeActorId)?.role || activeActorId.replace(/_/g, ' ');
        if (guideVerbRegex.test(span)) {
          b.blockingCue =
            b.blockingCue ||
            `${actorRole} positioned visibly at the front of the column, walking ahead to guide ${currentSubjects[0]?.replace(/_/g, ' ') || 'the caravan'} across the terrain`;
          if (!b.depicts.toLowerCase().includes(actorRole.toLowerCase().split(' ')[0])) {
            b.depicts = `${actorRole} leading from the front while ${b.depicts.charAt(0).toLowerCase()}${b.depicts.slice(1)}`;
          }
        }
      }

      // Verb-Target Sightline enforcement: seeking/approaching targets cannot become isolated empty face close-ups
      const sightMatch = span.match(sightlineVerbTargetRegex);
      if (sightMatch && sightMatch[1]) {
        const targetRaw = sightMatch[1].replace(/[.,;!?]+$/, '').trim();
        const targetLower = targetRaw.toLowerCase();
        const isTightFaceCrop = b.shotSize === 'close-up' || b.shotSize === 'extreme close-up';
        if (isTightFaceCrop || !b.depicts.toLowerCase().includes(targetLower.split(' ').pop() || targetLower)) {
          if (isTightFaceCrop) {
            b.shotSize = 'wide';
          }
          for (const [locTokens, locId] of locationLookup.entries()) {
            if (locTokens.includes(targetLower) || targetLower.includes(locTokens.split(' ').pop() || locTokens)) {
              if (!b.subjectIds.some((id) => id.toLowerCase() === locId.toLowerCase())) {
                b.subjectIds.push(locId);
              }
            }
          }
          const actorLabel =
            (activeActorId && bible?.cast?.find((c) => c.id === activeActorId)?.role) ||
            activeActorId?.replace(/_/g, ' ') ||
            'the traveler';
          if (!b.depicts.toLowerCase().includes(targetLower.split(' ').pop() || targetLower)) {
            b.depicts = `${actorLabel} framed in foreground sightline looking out across the horizon toward the visible ${targetRaw}`;
          }
          b.blockingCue =
            b.blockingCue ||
            `${actorLabel} in foreground looking toward the clearly visible ${targetRaw} in the distant background`;
        }
      }

      // Location Subject Matching: assign the actual depicted location ID (e.g. exterior metropolis vs vehicle interior)
      if (Array.isArray(bible?.locations) && bible.locations.length > 1) {
        const beatHaystack = `${span} ${b.depicts || ''}`.toLowerCase();
        let bestLocId: string | null = null;
        let bestLocScore = 0;

        for (const loc of bible.locations) {
          const idTokens = loc.id
            .toLowerCase()
            .replace(/_/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length > 3 && !/^(?:inside|with|from|into)$/.test(w));
          const lockTokens = `${loc.visualLock} ${loc.spatialPlacement || ''}`
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length > 4)
            .slice(0, 10);

          let score = 0;
          for (const tok of idTokens) {
            if (spanLower.includes(tok)) score += 4;
            else if (beatHaystack.includes(tok)) score += 2;
          }
          for (const tok of lockTokens) {
            if (beatHaystack.includes(tok)) score += 1;
          }
          if (score > bestLocScore) {
            bestLocScore = score;
            bestLocId = loc.id;
          }
        }

        if (bestLocId && bestLocScore >= 3) {
          const hasBest = b.subjectIds.some((id) => id.toLowerCase() === bestLocId!.toLowerCase());
          if (!hasBest) {
            b.subjectIds.push(bestLocId);
          }
        }
      }
    }
  }

  // Fourth pass: Consecutive shotSize and camera angle diversity across beats
  let consecutiveEyeLevelCount = 0;
  let lastAngle = '';
  for (let sIdx = 0; sIdx < repaired.length; sIdx++) {
    const sc = repaired[sIdx];
    for (let bIdx = 0; bIdx < sc.beats.length; bIdx++) {
      const b = sc.beats[bIdx];
      const prevBeat = bIdx > 0 ? sc.beats[bIdx - 1] : undefined;

      if (prevBeat && prevBeat.shotSize === b.shotSize) {
        const bHasSightline = sightlineVerbTargetRegex.test(b.textSpan || '');
        if (b.shotSize === 'wide' && !bHasSightline) {
          const prevHasSightline = sightlineVerbTargetRegex.test(prevBeat.textSpan || '');
          const bHasCast = (b.subjectIds || []).some((id) =>
            animateCastIds.some((aid) => aid.toLowerCase() === id.toLowerCase())
          );
          if (!prevHasSightline && bIdx === 1 && /\b(?:trench|metropolis|oasis|ruin|horizon|city|chasm)\b/i.test(`${b.textSpan} ${b.depicts}`)) {
            prevBeat.shotSize = 'medium';
          } else if (bHasCast) {
            b.shotSize = 'medium';
          }
        } else if (b.shotSize === 'medium') {
          const bCastCount = (b.subjectIds || []).filter((id) =>
            animateCastIds.some((aid) => aid.toLowerCase() === id.toLowerCase())
          ).length;
          const combinedText = `${b.textSpan || ''} ${b.depicts || ''}`;
          const bIsInteriorOrRoom =
            /\b(?:interior|submersible|cabin|room|chamber|hallway|corridor|floor\s+grating|occupies\s+the\s+frame\s+between|across\s+from\s+each\s+other)\b/i.test(
              combinedText
            );
          const bIsExteriorOrFullBody =
            /\b(?:ridge|valley|horizon|landscape|tower|mast|mountain|field|trail|sky|silhouette|kneels?|standing\s+(?:beside|before|in)|two\s+hikers|farmers|researchers)\b/i.test(
              combinedText
            );
          b.shotSize =
            bCastCount >= 2 || bIsInteriorOrRoom || bIsExteriorOrFullBody
              ? 'wide'
              : bIdx % 2 === 1
                ? 'close-up'
                : 'wide';
        }
      }

      const curAngle = (b.angle || 'eye level').toLowerCase();
      if (curAngle === 'eye level' && lastAngle === 'eye level') {
        consecutiveEyeLevelCount++;
        if (consecutiveEyeLevelCount >= 2) {
          b.angle =
            b.shotSize === 'wide'
              ? /\b(?:trench|caravan|plains|desert|chasm|street|abyss)\b/i.test(`${b.textSpan} ${b.depicts}`)
                ? 'high'
                : 'low'
              : 'low';
          consecutiveEyeLevelCount = 0;
        }
      } else {
        consecutiveEyeLevelCount = curAngle === 'eye level' ? 1 : 0;
      }
      lastAngle = (b.angle || 'eye level').toLowerCase();
    }
  }

  return repaired;
}

