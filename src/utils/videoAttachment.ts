import { AssistantImageAttachment } from '../types';
import { extractBase64FromDataUrl } from './imageAttachment';

export const MAX_ASSISTANT_VIDEO_SECONDS = 95; // ~1 min 30 sec with a 5s tolerance buffer
export const MAX_RAW_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB raw upload ceiling
export const TARGET_VIDEO_SHEET_MAX_EDGE = 1280;
export const TARGET_VIDEO_SHEET_QUALITY = 0.82;

const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
]);

export interface VideoSamplingPlan {
  totalFrames: number;
  sheetCount: number;
  framesPerSheet: number;
  cols: number;
  rows: number;
  timestamps: number[];
}

export function isVideoReferenceFile(file: { type?: string; name?: string } | null | undefined): boolean {
  if (!file) return false;
  const typeLower = (file.type || '').toLowerCase();
  const nameLower = (file.name || '').toLowerCase();
  return typeLower.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(nameLower);
}

export function formatVideoDurationShort(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function validateReferenceVideoMetadata(
  file: { type?: string; name?: string; size: number } | null | undefined,
  durationSeconds?: number
): string | null {
  if (!file) {
    return 'No video file was selected.';
  }
  const typeLower = (file.type || '').toLowerCase();
  const nameLower = (file.name || '').toLowerCase();
  const hasAllowedExtension = /\.(mp4|webm|mov|m4v|ogv)$/i.test(nameLower);

  if (!ALLOWED_VIDEO_MIME_TYPES.has(typeLower) && !hasAllowedExtension) {
    return 'Unsupported video format. Please choose an MP4, WebM, MOV, or M4V video.';
  }
  if (file.size > MAX_RAW_VIDEO_BYTES) {
    return 'Video file is too large. Please choose a video under 50 MB.';
  }
  if (durationSeconds !== undefined) {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return 'Could not read video duration. Please try another MP4 or WebM file.';
    }
    if (durationSeconds > MAX_ASSISTANT_VIDEO_SECONDS) {
      return `Video is ${formatVideoDurationShort(durationSeconds)} long. Maximum supported length is 1 minute 30 seconds (up to 95s).`;
    }
  }
  return null;
}

export function computeVideoSamplingPlan(
  durationSeconds: number,
  maxSheetsAllowed: number = 2
): VideoSamplingPlan {
  const safeDuration = Math.max(0.5, Math.min(MAX_ASSISTANT_VIDEO_SECONDS, durationSeconds || 1));
  const safeSheetCap = Math.max(1, Math.min(2, Math.floor(maxSheetsAllowed || 1)));

  let cols = 3;
  let rows = 3;
  let sheetCount = 1;
  let totalFrames = 9;

  if (safeDuration <= 12) {
    cols = 3;
    rows = 2;
    sheetCount = 1;
    totalFrames = 6;
  } else if (safeDuration <= 40) {
    cols = 3;
    rows = 3;
    sheetCount = 1;
    totalFrames = 9;
  } else if (safeSheetCap >= 2) {
    cols = 3;
    rows = 3;
    sheetCount = 2;
    totalFrames = 18;
  } else {
    cols = 4;
    rows = 3;
    sheetCount = 1;
    totalFrames = 12;
  }

  const framesPerSheet = cols * rows;
  const startMargin = Math.min(0.2, safeDuration * 0.03);
  const endMargin = Math.min(0.25, safeDuration * 0.03);
  const usableStart = Math.min(startMargin, safeDuration * 0.25);
  const usableEnd = Math.max(usableStart + 0.1, safeDuration - endMargin);

  const timestamps: number[] = [];
  for (let i = 0; i < totalFrames; i++) {
    const ratio = totalFrames === 1 ? 0.5 : i / (totalFrames - 1);
    const t = Math.round((usableStart + ratio * (usableEnd - usableStart)) * 100) / 100;
    timestamps.push(Math.min(Math.max(0, t), Math.max(0, safeDuration - 0.05)));
  }

  return {
    totalFrames,
    sheetCount,
    framesPerSheet,
    cols,
    rows,
    timestamps,
  };
}

export function calculateVideoFrameCellSize(
  videoWidth: number,
  videoHeight: number,
  cols: number,
  rows: number,
  maxSheetEdge: number = TARGET_VIDEO_SHEET_MAX_EDGE
): { cellWidth: number; cellHeight: number; sheetWidth: number; sheetHeight: number; aspectRatioLabel: string } {
  const safeW = videoWidth > 0 ? videoWidth : 1280;
  const safeH = videoHeight > 0 ? videoHeight : 720;
  const ratio = safeW / safeH;

  let aspectRatioLabel = 'Custom';
  if (Math.abs(ratio - 9 / 16) < 0.15) {
    aspectRatioLabel = '9:16 Vertical';
  } else if (Math.abs(ratio - 16 / 9) < 0.2) {
    aspectRatioLabel = '16:9 Widescreen';
  } else if (Math.abs(ratio - 1) < 0.12) {
    aspectRatioLabel = '1:1 Square';
  } else {
    aspectRatioLabel = safeW >= safeH ? 'Landscape' : 'Portrait';
  }

  // Fit cols * cellW and rows * cellH cleanly inside maxSheetEdge
  const maxCellW = Math.floor(maxSheetEdge / Math.max(1, cols));
  const maxCellH = Math.floor(maxSheetEdge / Math.max(1, rows));

  let cellWidth = maxCellW;
  let cellHeight = Math.max(1, Math.round(cellWidth / ratio));
  if (cellHeight > maxCellH) {
    cellHeight = maxCellH;
    cellWidth = Math.max(1, Math.round(cellHeight * ratio));
  }

  // Clamp minimal readable cell dimensions
  cellWidth = Math.max(120, cellWidth);
  cellHeight = Math.max(120, cellHeight);

  return {
    cellWidth,
    cellHeight,
    sheetWidth: cellWidth * cols,
    sheetHeight: cellHeight * rows,
    aspectRatioLabel,
  };
}

function seekVideoToTime(video: HTMLVideoElement, timeSec: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Video frame extraction cancelled.', 'AbortError'));
      return;
    }

    const clampedTime = Math.max(0, Math.min(timeSec, Math.max(0, (video.duration || timeSec) - 0.02)));
    let settled = false;

    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      window.clearTimeout(timeoutId);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Video frame extraction cancelled.', 'AbortError'));
    };

    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Could not decode video frame while scanning.'));
    };

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video frame decoding timed out. Please try a shorter or standard MP4/WebM video.'));
    }, 8000);

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = clampedTime;
  });
}

function loadVideoMetadata(
  video: HTMLVideoElement,
  objectUrl: string,
  signal?: AbortSignal
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Video processing cancelled.', 'AbortError'));
      return;
    }

    let settled = false;
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      window.clearTimeout(timeoutId);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Video processing cancelled.', 'AbortError'));
    };

    const onLoaded = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        duration: video.duration,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
      });
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Could not decode this video file. Please try a standard H.264 MP4 or WebM video.'));
    };

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Timed out reading video metadata. Please try another file.'));
    }, 10000);

    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    video.src = objectUrl;
    video.load();
  });
}

function encodeSheetCanvas(canvas: HTMLCanvasElement): { dataUrl: string; mimeType: string } {
  const webpDataUrl = canvas.toDataURL('image/webp', TARGET_VIDEO_SHEET_QUALITY);
  if (webpDataUrl.startsWith('data:image/webp')) {
    return { dataUrl: webpDataUrl, mimeType: 'image/webp' };
  }
  return {
    dataUrl: canvas.toDataURL('image/jpeg', TARGET_VIDEO_SHEET_QUALITY),
    mimeType: 'image/jpeg',
  };
}

export async function processReferenceVideoFile(
  file: File,
  options?: {
    maxSheets?: number;
    onProgress?: (completedFrames: number, totalFrames: number) => void;
    signal?: AbortSignal;
  }
): Promise<AssistantImageAttachment[]> {
  if (options?.signal?.aborted) {
    throw new DOMException('Video processing cancelled.', 'AbortError');
  }

  const initialError = validateReferenceVideoMetadata(file);
  if (initialError) {
    throw new Error(initialError);
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  const sheetCanvas = document.createElement('canvas');
  let sheetCtx: CanvasRenderingContext2D | null = null;

  try {
    const meta = await loadVideoMetadata(video, objectUrl, options?.signal);
    const durationError = validateReferenceVideoMetadata(file, meta.duration);
    if (durationError) {
      throw new Error(durationError);
    }

    const plan = computeVideoSamplingPlan(meta.duration, options?.maxSheets ?? 2);
    const { cellWidth, cellHeight, sheetWidth, sheetHeight, aspectRatioLabel } =
      calculateVideoFrameCellSize(
        meta.width,
        meta.height,
        plan.cols,
        plan.rows,
        TARGET_VIDEO_SHEET_MAX_EDGE
      );

    sheetCanvas.width = sheetWidth;
    sheetCanvas.height = sheetHeight;
    sheetCtx = sheetCanvas.getContext('2d', { alpha: false });
    if (!sheetCtx) {
      throw new Error('Video frame extraction is not supported in this browser.');
    }

    const sourceVideoId = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const attachments: AssistantImageAttachment[] = [];
    let completed = 0;

    for (let sheetIdx = 0; sheetIdx < plan.sheetCount; sheetIdx++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Video processing cancelled.', 'AbortError');
      }

      sheetCtx.fillStyle = '#0A0A09';
      sheetCtx.fillRect(0, 0, sheetWidth, sheetHeight);

      const startIdx = sheetIdx * plan.framesPerSheet;
      const sheetTimestamps = plan.timestamps.slice(startIdx, startIdx + plan.framesPerSheet);

      for (let i = 0; i < sheetTimestamps.length; i++) {
        const ts = sheetTimestamps[i];
        await seekVideoToTime(video, ts, options?.signal);
        if (options?.signal?.aborted) {
          throw new DOMException('Video processing cancelled.', 'AbortError');
        }

        const col = i % plan.cols;
        const row = Math.floor(i / plan.cols);
        const dx = col * cellWidth;
        const dy = row * cellHeight;

        sheetCtx.drawImage(video, dx, dy, cellWidth, cellHeight);

        // Subtle crisp corner timestamp marker for chronological ordering
        const label = formatVideoDurationShort(ts);
        sheetCtx.font = '600 12px monospace';
        const textWidth = sheetCtx.measureText(label).width;
        const badgeW = textWidth + 10;
        const badgeH = 18;
        sheetCtx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        sheetCtx.fillRect(dx + 6, dy + cellHeight - badgeH - 6, badgeW, badgeH);
        sheetCtx.fillStyle = '#F5F5F0';
        sheetCtx.fillText(label, dx + 11, dy + cellHeight - 11);

        completed++;
        options?.onProgress?.(completed, plan.totalFrames);
      }

      const { dataUrl, mimeType } = encodeSheetCanvas(sheetCanvas);
      const base64Data = extractBase64FromDataUrl(dataUrl);
      if (!base64Data) {
        throw new Error('Failed to encode extracted video frames. Please try another file.');
      }

      const firstTs = formatVideoDurationShort(sheetTimestamps[0] ?? 0);
      const lastTs = formatVideoDurationShort(sheetTimestamps[sheetTimestamps.length - 1] ?? meta.duration);

      attachments.push({
        id: `${sourceVideoId}-sheet-${sheetIdx + 1}`,
        name: file.name || 'reference-video',
        mimeType,
        dataUrl,
        base64Data,
        role: 'style',
        kind: 'video_sheet',
        width: sheetWidth,
        height: sheetHeight,
        videoMeta: {
          sourceVideoId,
          durationSeconds: Math.round(meta.duration * 10) / 10,
          sampledFrameCount: sheetTimestamps.length,
          sheetIndex: sheetIdx + 1,
          totalSheets: plan.sheetCount,
          aspectRatioLabel,
          timestampsLabel: `${firstTs}-${lastTs}`,
        },
      });
    }

    return attachments;
  } finally {
    sheetCanvas.width = 0;
    sheetCanvas.height = 0;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
