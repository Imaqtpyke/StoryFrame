import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { StudioBackdrop3DRenderer } from './backdrop3d';
import { getActiveBeatAtTime, getTotalDuration } from './blueprintUtils';
import { renderStudioFrame, type RenderMediaSource } from './canvasRenderer';
import { loadImageFromBlob, openClipForExport, type DecodedClipHandle } from './clipDecoder';
import { renderMixedAudioTrack } from './sfxEngine';
import { loadStudioMediaBlob } from './studioStorage';
import type {
  ExportCapabilities,
  ExportProgress,
  ExportResolutionPreset,
  VideoStudioProject,
} from './types';

function makeEven(n: number): number {
  const rounded = Math.round(n);
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

export function getExportDimensions(
  aspectRatio: VideoStudioProject['aspectRatio'],
  preset: ExportResolutionPreset
): { width: number; height: number } {
  if (aspectRatio === '16:9') {
    return preset === '1080p'
      ? { width: 1920, height: 1080 }
      : { width: 1280, height: 720 };
  }
  return preset === '1080p'
    ? { width: 1080, height: 1920 }
    : { width: 720, height: 1280 };
}

export async function probeExportCapabilities(): Promise<ExportCapabilities> {
  const webCodecsSupported = typeof window !== 'undefined' && typeof window.VideoEncoder !== 'undefined';
  if (!webCodecsSupported) {
    return {
      webCodecsSupported: false,
      canEncodeH264: false,
      canEncodeVp9: false,
      canEncodeAac: false,
      canEncodeOpus: false,
      recommendedFormat: 'unsupported',
      message: 'WebCodecs video export needs Chrome, Edge, or a recent Chromium browser. You can also download the Remotion project bundle.',
    };
  }

  let canEncodeH264 = false;
  let canEncodeVp9 = false;
  let canEncodeAac = false;
  let canEncodeOpus = false;

  try {
    canEncodeH264 = await canEncodeVideo('avc', { width: 1080, height: 1920, quality: QUALITY_HIGH });
  } catch {
    canEncodeH264 = false;
  }
  try {
    canEncodeVp9 = await canEncodeVideo('vp9', { width: 1080, height: 1920, quality: QUALITY_MEDIUM });
  } catch {
    canEncodeVp9 = false;
  }
  try {
    canEncodeAac = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, quality: QUALITY_HIGH });
  } catch {
    canEncodeAac = false;
  }
  try {
    canEncodeOpus = await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48000, quality: QUALITY_MEDIUM });
  } catch {
    canEncodeOpus = false;
  }

  const recommendedFormat: ExportCapabilities['recommendedFormat'] = canEncodeH264
    ? 'mp4'
    : canEncodeVp9
      ? 'webm'
      : 'unsupported';

  const message =
    recommendedFormat === 'mp4'
      ? 'MP4 H.264 export ready in this browser.'
      : recommendedFormat === 'webm'
        ? 'H.264 is unavailable in this browser. Export will use WebM VP9 instead.'
        : 'Video encoding is unavailable in this browser. Try Chrome/Edge or download the Remotion project bundle.';

  return {
    webCodecsSupported,
    canEncodeH264,
    canEncodeVp9,
    canEncodeAac,
    canEncodeOpus,
    recommendedFormat,
    message,
  };
}

// Inline Web Worker timer so background browser tabs do not stall frame pacing.
function createWorkerSleep(): { sleep: (ms: number) => Promise<void>; dispose: () => void } {
  try {
    const code = `self.onmessage = (e) => { setTimeout(() => self.postMessage(e.data.id), e.data.ms); };`;
    const blob = new Blob([code], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    let seq = 0;
    const pending = new Map<number, () => void>();
    worker.onmessage = (e: MessageEvent<number>) => {
      const cb = pending.get(e.data);
      if (cb) {
        pending.delete(e.data);
        cb();
      }
    };
    return {
      sleep: (ms: number) =>
        new Promise<void>((resolve) => {
          const id = ++seq;
          pending.set(id, resolve);
          worker.postMessage({ id, ms });
        }),
      dispose: () => {
        pending.forEach((cb) => cb());
        pending.clear();
        worker.terminate();
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    return {
      sleep: (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms)),
      dispose: () => undefined,
    };
  }
}

export async function exportProjectToVideoFile(params: {
  project: VideoStudioProject;
  preset: ExportResolutionPreset;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<{ blob: Blob; filename: string; mimeType: string; format: 'mp4' | 'webm' }> {
  const { project, preset, signal, onProgress } = params;
  const caps = await probeExportCapabilities();
  if (caps.recommendedFormat === 'unsupported') {
    throw new Error(caps.message);
  }

  const format = caps.recommendedFormat;
  const dims = getExportDimensions(project.aspectRatio, preset);
  const width = makeEven(dims.width);
  const height = makeEven(dims.height);
  const fps = project.fps;
  const totalSec = Math.max(1, getTotalDuration(project));
  const totalFrames = Math.ceil(totalSec * fps);

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 2,
    etaSec: null,
    message: 'Loading fonts and media assets...',
  });

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const mediaMap = new Map<string, RenderMediaSource>();
  const objectUrls: string[] = [];
  const clipHandles = new Map<string, DecodedClipHandle>();

  let backdrop3D: StudioBackdrop3DRenderer | null = null;
  const workerTimer = createWorkerSleep();
  let output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget> | null = null;

  try {
    for (const beat of project.beats) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (!beat.media) continue;
      if (mediaMap.has(beat.media.mediaId)) continue;
      const blob = await loadStudioMediaBlob(beat.media.mediaId);
      if (!blob) continue;
      if (beat.media.kind === 'image') {
        const loaded = await loadImageFromBlob(blob);
        objectUrls.push(loaded.objectUrl);
        mediaMap.set(beat.media.mediaId, loaded.image);
      } else {
        const handle = await openClipForExport(blob);
        clipHandles.set(beat.media.mediaId, handle);
        mediaMap.set(beat.media.mediaId, handle.canvas);
      }
    }

    const needs3D = project.beats.some((b) => b.backdrop3D !== 'none');
    if (needs3D) {
      backdrop3D = new StudioBackdrop3DRenderer(Math.round(width * 0.75), Math.round(height * 0.75));
    }

    onProgress({
      phase: 'audio',
      currentFrame: 0,
      totalFrames,
      percent: 8,
      etaSec: null,
      message: 'Mixing voiceover, music, and sound cues...',
    });

    const beatAudioBlobs = new Map<string, Blob>();
    for (const beat of project.beats) {
      if (!beat.audio) continue;
      if (beatAudioBlobs.has(beat.audio.mediaId)) continue;
      const bBlob = await loadStudioMediaBlob(beat.audio.mediaId);
      if (bBlob) beatAudioBlobs.set(beat.audio.mediaId, bBlob);
    }

    const voBlob = project.voiceover ? await loadStudioMediaBlob(project.voiceover.mediaId) : null;
    const musicBlob = project.music ? await loadStudioMediaBlob(project.music.mediaId) : null;
    const mixedAudio = await renderMixedAudioTrack({
      project,
      voiceoverBlob: voBlob,
      musicBlob,
      beatAudioBlobs,
      sampleRate: 48000,
    });

    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not create export canvas context.');

    const target = new BufferTarget();
    const outputFormat =
      format === 'mp4'
        ? new Mp4OutputFormat({ fastStart: 'in-memory' })
        : new WebMOutputFormat();

    output = new Output({ format: outputFormat, target });

    const videoSource = new CanvasSource(canvas, {
      codec: format === 'mp4' ? 'avc' : 'vp9',
      quality: preset === '1080p' ? QUALITY_HIGH : QUALITY_MEDIUM,
      keyFrameInterval: 2,
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    const audioCodec =
      format === 'mp4'
        ? caps.canEncodeAac
          ? 'aac'
          : null
        : caps.canEncodeOpus
          ? 'opus'
          : null;

    let audioSource: AudioBufferSource | null = null;
    if (audioCodec) {
      audioSource = new AudioBufferSource({
        codec: audioCodec,
        quality: QUALITY_HIGH,
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();
    if (audioSource) {
      await audioSource.add(mixedAudio);
    }

    const startWall = performance.now();
    const frameDurSec = 1 / fps;

    for (let f = 0; f < totalFrames; f += 1) {
      if (signal.aborted) {
        await output.cancel().catch(() => undefined);
        throw new DOMException('Export cancelled', 'AbortError');
      }

      const timeSec = f * frameDurSec;
      const active = getActiveBeatAtTime(project.beats, timeSec);
      if (active.beat.media?.kind === 'video') {
        const handle = clipHandles.get(active.beat.media.mediaId);
        if (handle) {
          const offset = (active.beat.media.trimStartSec ?? 0) + active.localTimeSec;
          await handle.drawAtTime(offset);
        }
      }

      renderStudioFrame({
        ctx,
        width,
        height,
        project,
        timeSec,
        mediaMap,
        backdrop3D,
        includeSafeZone: false,
      });

      await videoSource.add(timeSec, frameDurSec);

      if (f % 3 === 0 || f === totalFrames - 1) {
        const elapsedSec = (performance.now() - startWall) / 1000;
        const rate = (f + 1) / Math.max(0.05, elapsedSec);
        const etaSec = Math.max(0, Math.round((totalFrames - f - 1) / Math.max(0.1, rate)));
        const percent = Math.min(94, 12 + Math.round(((f + 1) / totalFrames) * 82));
        onProgress({
          phase: 'rendering',
          currentFrame: f + 1,
          totalFrames,
          percent,
          etaSec,
          message: `Rendering frame ${f + 1} of ${totalFrames} (${preset} ${format.toUpperCase()})`,
        });
        await workerTimer.sleep(0);
      }
    }

    onProgress({
      phase: 'finalizing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 96,
      etaSec: 1,
      message: `Packaging ${format.toUpperCase()} file...`,
    });

    await output.finalize();
    const buffer = target.buffer;
    if (!buffer) throw new Error('Export finished without output bytes.');

    const mimeType = format === 'mp4' ? 'video/mp4' : 'video/webm';
    const safeTitle = (project.title || 'storyframe-video')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'storyframe-video';
    const filename = `${safeTitle}-${preset}.${format}`;

    onProgress({
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      etaSec: 0,
      message: `Ready: ${filename}`,
    });

    return {
      blob: new Blob([buffer], { type: mimeType }),
      filename,
      mimeType,
      format,
    };
  } finally {
    workerTimer.dispose();
    backdrop3D?.dispose();
    clipHandles.forEach((h) => h.dispose());
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
  }
}
