import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, Shield } from 'lucide-react';
import { formatTimecode } from '../../videoStudio/blueprintUtils';
import type { StudioBackdrop3DRenderer } from '../../videoStudio/backdrop3d';
import { renderStudioFrame, type RenderMediaSource } from '../../videoStudio/canvasRenderer';
import type { VideoStudioProject } from '../../videoStudio/types';

interface StudioPreviewStageProps {
  project: VideoStudioProject;
  currentTimeSec: number;
  totalDurationSec: number;
  isPlaying: boolean;
  playbackRate: 0.5 | 1;
  mediaMap: Map<string, RenderMediaSource>;
  backdrop3D: StudioBackdrop3DRenderer | null;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onToggleSpeed: () => void;
  onToggleSafeZone: () => void;
  onStepBeat: (direction: -1 | 1) => void;
  onDropBatchFiles?: (files: FileList) => void;
}

export const StudioPreviewStage: React.FC<StudioPreviewStageProps> = ({
  project,
  currentTimeSec,
  totalDurationSec,
  isPlaying,
  playbackRate,
  mediaMap,
  backdrop3D,
  onTogglePlay,
  onSeek,
  onToggleSpeed,
  onToggleSafeZone,
  onStepBeat,
  onDropBatchFiles,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 320, h: 568 });
  const [isDragOver, setIsDragOver] = useState(false);

  const logicalW = project.aspectRatio === '16:9' ? 960 : 540;
  const logicalH = project.aspectRatio === '16:9' ? 540 : 960;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(180, rect.width - 28);
      const availH = Math.max(180, rect.height - 28);
      const targetRatio = project.aspectRatio === '16:9' ? 16 / 9 : 9 / 16;
      let w = availW;
      let h = w / targetRatio;
      if (h > availH) {
        h = availH;
        w = h * targetRatio;
      }
      setStageSize({ w: Math.round(w), h: Math.round(h) });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.aspectRatio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== logicalW || canvas.height !== logicalH) {
      canvas.width = logicalW;
      canvas.height = logicalH;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    renderStudioFrame({
      ctx,
      width: logicalW,
      height: logicalH,
      project,
      timeSec: currentTimeSec,
      mediaMap,
      backdrop3D,
      includeSafeZone: project.showSafeZone,
    });
  }, [project, currentTimeSec, logicalW, logicalH, mediaMap, backdrop3D]);

  const progressPct = totalDurationSec > 0 ? Math.min(100, (currentTimeSec / totalDurationSec) * 100) : 0;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0A0A09]">
      <div
        ref={containerRef}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && onDropBatchFiles) {
            onDropBatchFiles(e.dataTransfer.files);
          }
        }}
        className={`relative flex-1 min-h-[260px] flex items-center justify-center overflow-hidden p-3 transition-colors ${
          isDragOver ? 'bg-[#171B17] ring-1 ring-inset ring-emerald-500/60' : ''
        }`}
      >
        <div
          className="relative border border-white/15 bg-black shadow-2xl rounded-[4px] overflow-hidden"
          style={{ width: `${stageSize.w}px`, height: `${stageSize.h}px` }}
        >
          <canvas
            ref={canvasRef}
            data-testid="video-studio-canvas"
            data-time={currentTimeSec.toFixed(2)}
            data-aspect={project.aspectRatio}
            className="w-full h-full block"
          />
          {isDragOver && (
            <div className="absolute inset-0 bg-black/75 flex items-center justify-center p-4 text-center">
              <span className="font-display text-sm text-white">
                Drop images or clips to fill beats in order
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Transport bar */}
      <div className="shrink-0 border-t border-white/10 bg-[#10100F] px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onStepBeat(-1)}
            aria-label="Previous beat"
            className="p-2 text-[#C4C4BE] hover:text-white hover:bg-white/5 border border-white/12 rounded-[4px] cursor-pointer"
          >
            <SkipBack size={14} />
          </button>
          <button
            type="button"
            data-testid="studio-play-toggle"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold rounded-[4px] cursor-pointer"
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => onStepBeat(1)}
            aria-label="Next beat"
            className="p-2 text-[#C4C4BE] hover:text-white hover:bg-white/5 border border-white/12 rounded-[4px] cursor-pointer"
          >
            <SkipForward size={14} />
          </button>
          <span className="ml-2 text-xs text-[#C4C4BE] tabular-nums">
            {formatTimecode(currentTimeSec)} / {formatTimecode(totalDurationSec)}
          </span>
        </div>

        <div className="flex-1 min-w-[140px] max-w-[360px] flex items-center">
          <input
            type="range"
            aria-label="Playback scrubber"
            min={0}
            max={Math.max(0.5, totalDurationSec)}
            step={0.05}
            value={Math.min(currentTimeSec, totalDurationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="w-full accent-white h-1.5 cursor-pointer"
            style={{
              background: `linear-gradient(to right, #FFFFFF ${progressPct}%, rgba(255,255,255,0.18) ${progressPct}%)`,
            }}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleSpeed}
            className="px-2.5 py-1.5 text-xs text-[#C4C4BE] hover:text-white border border-white/12 hover:border-white/25 rounded-[4px] cursor-pointer tabular-nums"
          >
            {playbackRate}x
          </button>
          <button
            type="button"
            data-testid="studio-safe-zone-toggle"
            onClick={onToggleSafeZone}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded-[4px] cursor-pointer transition-colors ${
              project.showSafeZone
                ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                : 'border-white/12 text-[#C4C4BE] hover:text-white hover:border-white/25'
            }`}
          >
            <Shield size={12} />
            <span>Safe Zone</span>
          </button>
        </div>
      </div>
    </div>
  );
};
