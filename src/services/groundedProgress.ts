import { GenerateStoryRequest } from '../types';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  GroundedCheckpointProgress,
  summarizeGroundedCheckpoint,
} from './groundedCheckpoint';
import { stage0PrepareNarration } from './stage0Prepare';

function resolveTargetVideoDurationLite(req: GenerateStoryRequest): number | undefined {
  if (req.generationMode !== 'video') return undefined;
  return (
    req.targetVideoDuration ||
    (typeof req.durationSeconds === 'number' && req.durationSeconds <= 15
      ? req.durationSeconds
      : 5)
  );
}

function buildRequestCheckpointKey(req: GenerateStoryRequest): string | null {
  if (!req.story || !req.story.trim()) return null;
  const prepared = stage0PrepareNarration(req.story, undefined, {
    stripNumericBeatMarkers: req.beatMode === 'custom',
  });
  if (prepared.words.length === 0) return null;

  const isVideo = req.generationMode === 'video';
  return buildCheckpointKey(
    prepared.cleanNarration,
    prepared.authorNotes,
    req.format || 'short',
    req.generationMode || 'image',
    req.modelQuality || 'standard',
    req.characterStyle,
    resolveTargetVideoDurationLite(req),
    isVideo ? 'i2v' : undefined,
    isVideo ? req.videoVoiceoverAudio : undefined,
    {
      beatMode: req.beatMode,
      customScenes: req.customScenes,
      yearStamp: isVideo ? req.yearStamp : true,
      storyMode: isVideo ? req.storyMode : 'auto',
      loopEndingToHook: req.loopEndingToHook,
      platform: req.platform,
      durationMode: req.durationMode,
      durationSeconds: req.durationSeconds,
      quotaSaverMode: req.quotaSaverMode,
      autoSubtitles: req.autoSubtitles,
    }
  );
}

export function getGroundedProgressForRequest(
  req: GenerateStoryRequest | null | undefined
): GroundedCheckpointProgress | null {
  if (!req) return null;
  const key = buildRequestCheckpointKey(req);
  if (!key) return null;
  return summarizeGroundedCheckpoint(key);
}

export function clearGroundedProgressForRequest(req: GenerateStoryRequest | null | undefined): void {
  if (!req) return;
  const key = buildRequestCheckpointKey(req);
  if (!key) return;
  clearGroundedCheckpoint(key);
}
