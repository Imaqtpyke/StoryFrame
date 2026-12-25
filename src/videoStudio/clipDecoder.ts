import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';

export async function loadImageFromBlob(blob: Blob): Promise<{
  image: HTMLImageElement;
  width: number;
  height: number;
  objectUrl: string;
}> {
  const objectUrl = URL.createObjectURL(blob);
  const image = new Image();
  image.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode uploaded image.'));
    };
    image.src = objectUrl;
  });
  return { image, width: image.naturalWidth, height: image.naturalHeight, objectUrl };
}

export async function probeMediaDimensions(blob: Blob, kind: 'image' | 'video'): Promise<{
  width: number;
  height: number;
  durationSec?: number;
}> {
  if (kind === 'image') {
    const loaded = await loadImageFromBlob(blob);
    URL.revokeObjectURL(loaded.objectUrl);
    return { width: loaded.width, height: loaded.height };
  }

  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not read video metadata.'));
      video.src = url;
    });
    return {
      width: video.videoWidth || 1080,
      height: video.videoHeight || 1920,
      durationSec: Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : undefined,
    };
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

export interface DecodedClipHandle {
  canvas: HTMLCanvasElement;
  durationSec: number;
  drawAtTime: (timeSec: number) => Promise<void>;
  dispose: () => void;
}

/**
 * Opens an uploaded video clip for frame-accurate seeking during offline MP4 export
 * using mediabunny CanvasSink, with an HTMLVideoElement fallback if needed.
 */
export async function openClipForExport(blob: Blob): Promise<DecodedClipHandle> {
  const scratchCanvas = document.createElement('canvas');
  scratchCanvas.width = 640;
  scratchCanvas.height = 360;
  const ctx = scratchCanvas.getContext('2d');

  try {
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(blob),
    });
    const videoTrack = await input.getPrimaryVideoTrack();
    if (videoTrack) {
      const durationSec = (await input.computeDuration()) || 5;
      const sink = new CanvasSink(videoTrack, { poolSize: 1 });
      return {
        canvas: scratchCanvas,
        durationSec,
        drawAtTime: async (timeSec: number) => {
          const clamped = Math.max(0, Math.min(Math.max(0, durationSec - 0.04), timeSec));
          const wrapped = await sink.getCanvas(clamped);
          if (wrapped && ctx) {
            const src = wrapped.canvas;
            if (scratchCanvas.width !== src.width || scratchCanvas.height !== src.height) {
              scratchCanvas.width = src.width;
              scratchCanvas.height = src.height;
            }
            ctx.drawImage(src, 0, 0);
          }
        },
        dispose: () => {
          input.dispose();
        },
      };
    }
    input.dispose();
  } catch {
    // Fall back to HTMLVideoElement seeking below.
  }

  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Could not decode video clip.'));
  });
  scratchCanvas.width = video.videoWidth || 640;
  scratchCanvas.height = video.videoHeight || 360;

  return {
    canvas: scratchCanvas,
    durationSec: Number.isFinite(video.duration) ? video.duration : 5,
    drawAtTime: async (timeSec: number) => {
      const clamped = Math.max(0, Math.min(Math.max(0, (video.duration || 5) - 0.04), timeSec));
      if (Math.abs(video.currentTime - clamped) > 0.02) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 600);
          video.onseeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          video.currentTime = clamped;
        });
      }
      ctx?.drawImage(video, 0, 0, scratchCanvas.width, scratchCanvas.height);
    },
    dispose: () => {
      video.src = '';
      URL.revokeObjectURL(url);
    },
  };
}
