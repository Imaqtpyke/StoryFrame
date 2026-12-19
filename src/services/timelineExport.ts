import { StoryGenerationResult } from '../types';
import { buildSceneStateGraph, OverlayTextCue } from './pipeline/sceneStateGraph';

export interface PacingMetrics {
  wordCount: number;
  allocatedSeconds: number;
  idealSeconds: number;
  wordsPerMinute: number;
  status: 'balanced' | 'rushed' | 'relaxed';
  differenceSeconds: number;
}

/**
 * Calculates narration pacing metrics based on standard voiceover rate (~140 WPM / 2.33 words per sec).
 */
export function calculatePacing(narration: string, allocatedSeconds: number): PacingMetrics {
  const words = (narration || '').split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const safeAllocated = Math.max(0.5, allocatedSeconds);
  const wordsPerMinute = Math.round((wordCount / safeAllocated) * 60);
  const idealSeconds = Math.round((wordCount / 2.33) * 10) / 10;
  const differenceSeconds = Math.round((allocatedSeconds - idealSeconds) * 10) / 10;

  let status: 'balanced' | 'rushed' | 'relaxed' = 'balanced';
  if (wordsPerMinute > 175) {
    status = 'rushed';
  } else if (wordsPerMinute < 90 && wordCount > 3) {
    status = 'relaxed';
  }

  return {
    wordCount,
    allocatedSeconds: safeAllocated,
    idealSeconds,
    wordsPerMinute,
    status,
    differenceSeconds,
  };
}

export interface ClipVoiceoverPaceWarning {
  isTight: boolean;
  wordCount: number;
  wordsPerMinute: number;
  suggestedSeconds: number;
  message: string;
}

export function evaluateVideoClipVoiceoverPace(
  textSpan: string,
  clipSeconds: number
): ClipVoiceoverPaceWarning {
  const safeSeconds = Math.max(1, Math.round(clipSeconds || 3));
  const pacing = calculatePacing(textSpan || '', safeSeconds);
  const isTight =
    pacing.wordCount > 0 &&
    (pacing.wordsPerMinute > 170 || (safeSeconds <= 3 && pacing.wordCount >= 9));
  const suggestedSeconds = Math.max(safeSeconds + 1, Math.min(15, Math.ceil(pacing.idealSeconds)));

  return {
    isTight,
    wordCount: pacing.wordCount,
    wordsPerMinute: pacing.wordsPerMinute,
    suggestedSeconds,
    message: isTight
      ? `Tight pace for ${safeSeconds}s (${pacing.wordCount} words, ~${pacing.wordsPerMinute} WPM) - consider ${suggestedSeconds}s or trimming a couple of words.`
      : '',
  };
}

export function formatSrtTimestamp(totalSeconds: number): string {
  const safeMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function generateSrtCaptions(result: StoryGenerationResult): string {
  const isVideo = result.generationMode === 'video';
  const blocks: string[] = [];
  let cursorSec = 0;
  let cueNumber = 1;

  for (const scene of result.scenes || []) {
    const beats =
      Array.isArray(scene.beats) && scene.beats.length > 0
        ? scene.beats
        : [
            {
              beatIndex: 1,
              textSpan: scene.narratorLine || '',
              imagePrompt: '',
              estimatedSeconds: scene.estimatedSeconds || 2,
            },
          ];

    for (const beat of beats) {
      const text = (beat.textSpan || '').trim();
      const rawDuration = isVideo
        ? result.targetVideoDuration || scene.estimatedSeconds || beat.estimatedSeconds || 5
        : beat.estimatedSeconds || 1.5;
      const duration = Math.max(0.2, Number(rawDuration) || 1.5);
      const startSec = cursorSec;
      const endSec = Math.round((cursorSec + duration) * 1000) / 1000;
      cursorSec = endSec;

      if (!text) continue;
      blocks.push(
        `${cueNumber}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(endSec)}\n${text}`
      );
      cueNumber++;
    }
  }

  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}

export type { OverlayTextCue };

export function extractOverlayCues(result: StoryGenerationResult): OverlayTextCue[] {
  return buildSceneStateGraph(result).overlayCues;
}

export function generateOverlaySrt(result: StoryGenerationResult): string {
  const cues = extractOverlayCues(result);
  if (cues.length === 0) return '';

  const blocks = cues.map((cue, idx) => {
    const tag = cue.kind === 'note' ? '[NOTE] ' : cue.kind === 'sign' ? '[SIGN] ' : '';
    return `${idx + 1}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${tag}${cue.text}`;
  });

  return `${blocks.join('\n\n')}\n`;
}

export function generateOverlayJson(result: StoryGenerationResult): string {
  const cues = extractOverlayCues(result);
  const payload = {
    title: result.title || 'Untitled Storyboard',
    totalOverlays: cues.length,
    overlays: cues.map((cue, idx) => ({
      id: idx + 1,
      beatKey: cue.key,
      sceneIndex: cue.sceneIndex,
      beatIndex: cue.beatIndex,
      kind: cue.kind,
      text: cue.text,
      startSec: cue.startSec,
      endSec: cue.endSec,
      durationSec: Math.round((cue.endSec - cue.startSec) * 1000) / 1000,
      startTimecode: formatSrtTimestamp(cue.startSec),
      endTimecode: formatSrtTimestamp(cue.endSec),
      shotType: cue.shotType || null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

