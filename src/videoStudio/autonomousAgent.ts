import { generateVoiceoverWithGeminiTts, planVideoBlueprintWithGemini } from './blueprintPlanner';
import { buildWordTimingsFromText, enforceMotionVariety } from './blueprintUtils';
import { deleteStudioMediaBlob, saveStudioMediaBlob, saveStudioProject } from './studioStorage';
import type { GeminiModelQuality } from '../types';
import type { AgentRunConfig, VideoStudioBeat, VideoStudioProject } from './types';

export interface AgentProgressEvent {
  stage: 'analyzing' | 'running' | 'paused' | 'done' | 'cancelled' | 'error';
  activeBeatIndex: number;
  completedBeats: number;
  totalBeats: number;
  message: string;
}

export async function measureAudioDuration(blob: Blob): Promise<number> {
  try {
    const url = URL.createObjectURL(blob);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = url;
    const duration = await new Promise<number>((resolve) => {
      const timer = window.setTimeout(() => resolve(3.5), 4000);
      audio.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve(Number.isFinite(audio.duration) && audio.duration > 0.1 ? audio.duration : 3.5);
      };
      audio.onerror = () => {
        window.clearTimeout(timer);
        resolve(3.5);
      };
    });
    URL.revokeObjectURL(url);
    return Number(Math.max(0.8, duration).toFixed(2));
  } catch {
    return 3.5;
  }
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function computeAudioLockedDuration(audioDurationSec: number): number {
  // Add a brief 0.18s breathing pause after speech so transitions never clip words.
  return Number(Math.max(1.5, Math.min(20, audioDurationSec + 0.18)).toFixed(2));
}

export async function generateSingleBeatAudio(params: {
  project: VideoStudioProject;
  beatIndex: number;
  voice: AgentRunConfig['ttsVoice'];
  apiKey: string;
  signal?: AbortSignal;
}): Promise<VideoStudioProject> {
  const { project, beatIndex, voice, apiKey, signal } = params;
  const target = project.beats[beatIndex];
  if (!target) return project;

  const narration = (target.narration || target.headline || '').trim();
  if (!narration) return project;

  const { blob, mimeType } = await generateVoiceoverWithGeminiTts({
    text: narration,
    voice,
    apiKey,
    userSignal: signal,
  });

  const audioDurationSec = await measureAudioDuration(blob);
  const mediaId = `beat-tts-${target.id}-${Date.now()}`;

  if (target.audio?.mediaId) {
    await deleteStudioMediaBlob(target.audio.mediaId).catch(() => undefined);
  }

  await saveStudioMediaBlob({
    id: mediaId,
    projectId: project.id,
    name: `beat-${beatIndex + 1}-${voice.toLowerCase()}.wav`,
    mimeType,
    blob,
  });

  const lockedDuration = computeAudioLockedDuration(audioDurationSec);
  const updatedBeats: VideoStudioBeat[] = project.beats.map((b, idx) =>
    idx !== beatIndex
      ? b
      : {
          ...b,
          durationSec: lockedDuration,
          audio: {
            mediaId,
            name: `Beat ${beatIndex + 1} (${voice})`,
            mimeType,
            durationSec: audioDurationSec,
            source: 'tts',
          },
          captionWords: buildWordTimingsFromText(b.narration || b.headline, lockedDuration),
          agentStatus: 'ready',
          agentError: undefined,
        }
  );

  const nextProject: VideoStudioProject = {
    ...project,
    beats: updatedBeats,
    updatedAt: Date.now(),
  };
  await saveStudioProject(nextProject);
  return nextProject;
}

function clearTransientBeatStatuses(beats: VideoStudioBeat[]): VideoStudioBeat[] {
  return beats.map((b) =>
    b.agentStatus === 'analyzing' || b.agentStatus === 'audio' || b.agentStatus === 'subtitles'
      ? { ...b, agentStatus: 'idle' }
      : b
  );
}

/**
 * Resumable free-tier Autonomous Video Agent:
 * 1. Reads the complete StoryFrame Markdown breakdown and directs all beats + color theme + mood layers.
 * 2. Generates per-beat voiceover audio sequentially (if toggled on) with gentle pacing & IndexedDB checkpoints.
 * 3. Builds word-level subtitles synced to each beat's real audio duration (if toggled on).
 */
export async function runAutonomousVideoAgent(params: {
  initialProject: VideoStudioProject;
  config: AgentRunConfig;
  fullMarkdown?: string;
  apiKey: string;
  modelQuality?: GeminiModelQuality;
  resumeOnlyIncomplete?: boolean;
  signal: AbortSignal;
  onProjectUpdate: (project: VideoStudioProject) => void;
  onProgress: (event: AgentProgressEvent) => void;
}): Promise<{ project: VideoStudioProject; status: 'done' | 'paused' | 'cancelled' }> {
  const {
    initialProject,
    config,
    fullMarkdown,
    apiKey,
    modelQuality = 'flash31lite',
    resumeOnlyIncomplete = false,
    signal,
    onProjectUpdate,
    onProgress,
  } = params;

  let working: VideoStudioProject = {
    ...initialProject,
    ttsVoice: config.ttsVoice,
    captionStyle: config.generateSubtitles ? config.captionStyle : 'off',
    ambientMusicPreset: config.ambientMusicPreset,
    sfxEnabled: config.sfxEnabled,
    sourceMarkdown: fullMarkdown ?? initialProject.sourceMarkdown,
    agentConfig: config,
    updatedAt: Date.now(),
  };

  const totalBeats = working.beats.length;
  onProjectUpdate(working);

  // Step 1: Analyze full Markdown breakdown & direct beats
  if (!resumeOnlyIncomplete || working.blueprintSource !== 'gemini') {
    onProgress({
      stage: 'analyzing',
      activeBeatIndex: 0,
      completedBeats: 0,
      totalBeats,
      message: apiKey.trim()
        ? 'Analyzing full storyboard breakdown and directing scenes...'
        : 'No API key found. Applying built-in smart scene direction...',
    });

    working = {
      ...working,
      beats: working.beats.map((b) => ({
        ...b,
        agentStatus: b.agentStatus === 'ready' && resumeOnlyIncomplete ? 'ready' : 'analyzing',
        agentError: undefined,
      })),
    };
    onProjectUpdate(working);

    if (apiKey.trim()) {
      try {
        working = await planVideoBlueprintWithGemini({
          project: working,
          fullMarkdown: working.sourceMarkdown,
          apiKey,
          modelQuality,
          userSignal: signal,
          onStatusMessage: (msg) =>
            onProgress({
              stage: 'analyzing',
              activeBeatIndex: 0,
              completedBeats: 0,
              totalBeats,
              message: msg,
            }),
        });
      } catch (err) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          working = { ...working, beats: clearTransientBeatStatuses(working.beats) };
          await saveStudioProject(working);
          onProjectUpdate(working);
          return { project: working, status: 'cancelled' };
        }
        // Keep moving gracefully with deterministic direction if the director call hit quota.
        console.warn('Director step fell back to built-in pacing rules:', err);
        working = {
          ...working,
          beats: enforceMotionVariety(working.beats),
        };
      }
    } else {
      working = {
        ...working,
        beats: enforceMotionVariety(working.beats),
      };
    }

    // Re-apply user toggles so direction never overwrites explicit choices.
    working = {
      ...working,
      captionStyle: config.generateSubtitles ? config.captionStyle : 'off',
      ambientMusicPreset: config.ambientMusicPreset,
      sfxEnabled: config.sfxEnabled,
      updatedAt: Date.now(),
    };
    await saveStudioProject(working);
    onProjectUpdate(working);
  }

  // Step 2 & 3: Beat-by-beat audio + subtitles
  let completedCount = 0;

  for (let i = 0; i < working.beats.length; i += 1) {
    if (signal.aborted) {
      working = { ...working, beats: clearTransientBeatStatuses(working.beats) };
      await saveStudioProject(working);
      onProjectUpdate(working);
      onProgress({
        stage: 'cancelled',
        activeBeatIndex: i,
        completedBeats: completedCount,
        totalBeats,
        message: `Paused on Beat ${i + 1}. You can resume anytime.`,
      });
      return { project: working, status: 'cancelled' };
    }

    const beat = working.beats[i];
    if (resumeOnlyIncomplete && beat.agentStatus === 'ready' && (!config.generateAudio || beat.audio)) {
      completedCount += 1;
      continue;
    }

    // Per-beat audio generation (only when toggled on)
    if (config.generateAudio) {
      if (!apiKey.trim()) {
        const msg = 'Add your free Gemini API key in Settings to generate beat audio, or turn off Generate Beat Audio.';
        working = {
          ...working,
          beats: clearTransientBeatStatuses(
            working.beats.map((b, idx) =>
              idx === i ? { ...b, agentStatus: 'failed', agentError: msg } : b
            )
          ),
        };
        await saveStudioProject(working);
        onProjectUpdate(working);
        onProgress({
          stage: 'paused',
          activeBeatIndex: i,
          completedBeats: completedCount,
          totalBeats,
          message: msg,
        });
        return { project: working, status: 'paused' };
      }

      if (!beat.audio || !resumeOnlyIncomplete) {
        working = {
          ...working,
          beats: working.beats.map((b, idx) =>
            idx === i ? { ...b, agentStatus: 'audio', agentError: undefined } : b
          ),
        };
        onProjectUpdate(working);
        onProgress({
          stage: 'running',
          activeBeatIndex: i,
          completedBeats: completedCount,
          totalBeats,
          message: `Beat ${i + 1} of ${totalBeats}: Generating voiceover (${config.ttsVoice})...`,
        });

        try {
          working = await generateSingleBeatAudio({
            project: working,
            beatIndex: i,
            voice: config.ttsVoice,
            apiKey,
            signal,
          });
          onProjectUpdate(working);
        } catch (err) {
          if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            working = { ...working, beats: clearTransientBeatStatuses(working.beats) };
            await saveStudioProject(working);
            onProjectUpdate(working);
            return { project: working, status: 'cancelled' };
          }
          const errMsg = err instanceof Error ? err.message : 'Voiceover call failed on this beat.';
          working = {
            ...working,
            beats: working.beats.map((b, idx) =>
              idx === i ? { ...b, agentStatus: 'failed', agentError: errMsg } : b
            ),
          };
          await saveStudioProject(working);
          onProjectUpdate(working);

          // Pause cleanly on quota/429/403 so the user keeps every completed beat and can resume.
          if (/429|403|quota|rate limit|permission/i.test(errMsg)) {
            working = { ...working, beats: clearTransientBeatStatuses(working.beats) };
            await saveStudioProject(working);
            onProjectUpdate(working);
            onProgress({
              stage: 'paused',
              activeBeatIndex: i,
              completedBeats: completedCount,
              totalBeats,
              message: `Paused on Beat ${i + 1}: ${errMsg}`,
            });
            return { project: working, status: 'paused' };
          }
        }
      }
    }

    // Per-beat subtitles synced to real audio duration (or reading pace when audio off)
    if (config.generateSubtitles) {
      working = {
        ...working,
        beats: working.beats.map((b, idx) =>
          idx === i
            ? {
                ...b,
                agentStatus: b.agentStatus === 'failed' ? 'failed' : 'subtitles',
              }
            : b
        ),
      };
      onProjectUpdate(working);
      onProgress({
        stage: 'running',
        activeBeatIndex: i,
        completedBeats: completedCount,
        totalBeats,
        message: `Beat ${i + 1} of ${totalBeats}: Syncing subtitles...`,
      });

      working = {
        ...working,
        beats: working.beats.map((b, idx) =>
          idx === i
            ? {
                ...b,
                captionWords: buildWordTimingsFromText(b.narration || b.headline, b.durationSec),
                agentStatus: b.agentStatus === 'failed' ? 'failed' : 'ready',
              }
            : b
        ),
      };
    } else {
      working = {
        ...working,
        beats: working.beats.map((b, idx) =>
          idx === i ? { ...b, agentStatus: b.agentStatus === 'failed' ? 'failed' : 'ready' } : b
        ),
      };
    }

    completedCount += 1;
    await saveStudioProject(working);
    onProjectUpdate(working);

    if (config.generateAudio && i < working.beats.length - 1 && config.paceDelayMs > 0) {
      await sleepWithAbort(config.paceDelayMs, signal);
    }
  }

  onProgress({
    stage: 'done',
    activeBeatIndex: totalBeats - 1,
    completedBeats: completedCount,
    totalBeats,
    message: `Finished all ${totalBeats} beats.`,
  });

  return { project: working, status: 'done' };
}
