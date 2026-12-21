import { useState, useEffect } from 'react';
import { GenerateStoryRequest } from '../types';
import { ArrowLeft, XCircle } from 'lucide-react';

interface ResultsSkeletonProps {
  request?: GenerateStoryRequest | null;
  onBackToEdit: () => void;
  onCancelRequest?: () => void;
  statusMessage?: string | null;
}

export default function ResultsSkeleton({
  request,
  onBackToEdit,
  onCancelRequest,
  statusMessage,
}: ResultsSkeletonProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const isVideoMode = request?.generationMode === 'video';
  const platform = request?.platform || 'TikTok';
  const format = request?.format || 'short';
  const aspectLabel = format === 'long' ? '16:9' : '9:16';

  useEffect(() => {
    const startTime = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatElapsed = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const remaining = sec % 60;
    return `${mins}:${remaining < 10 ? '0' : ''}${remaining}`;
  };

  return (
    <div
      className="w-full space-y-5 font-narrative text-[#F5F5F0]"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Top Action Bar mirroring ResultsView */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={onBackToEdit}
            className="inline-flex items-center text-xs sm:text-sm text-[#A0A09A] hover:text-white transition-colors py-1 font-display cursor-pointer"
          >
            <ArrowLeft size={14} className="mr-1.5 shrink-0" />
            <span>Back to Editor</span>
          </button>
          <span className="text-white/20 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-xs text-[#9C9C96]">
            {isVideoMode
              ? `Text to Video (${request?.targetVideoDuration || 5}s clips)`
              : 'Text to Image'}{' '}
            · {platform} ({aspectLabel})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-[#8C8C86] tabular-nums">
            Elapsed {formatElapsed(elapsedSeconds)}
          </span>
          {onCancelRequest && (
            <button
              type="button"
              onClick={onCancelRequest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-display rounded-[3px] bg-red-950/40 text-red-300 border border-red-800/60 hover:bg-red-900/60 hover:text-white transition-colors cursor-pointer"
              title="Cancel current generation and return to editor"
            >
              <XCircle size={13} className="shrink-0 text-red-400" />
              <span>Cancel Request</span>
            </button>
          )}
        </div>
      </div>

      {/* Real Stage Status Banner (no fake percentage progress bar) */}
      <div className="px-4 py-3 bg-[#121211] border border-white/15 rounded-[3px] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
          <p className="text-sm text-[#F5F5F0] font-display truncate">
            {statusMessage || 'Preparing your storyboard...'}
          </p>
        </div>
        <span className="text-xs text-[#8C8C86] shrink-0 hidden sm:inline">
          Scenes appear as they finish
        </span>
      </div>

      {/* Scene Jump Strip Skeleton */}
      <div className="flex items-center gap-2 overflow-hidden py-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <div
            key={n}
            className="h-8 w-20 bg-[#141412] border border-white/10 rounded-[3px] shrink-0 animate-pulse"
          />
        ))}
      </div>

      {/* 12-Column Split Layout mirroring ResultsView (7 left Scene Cards / 5 right Sticky Inspector) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-5">
          {[1, 2].map((sceneNum) => (
            <div
              key={sceneNum}
              className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-4 w-16 bg-white/15 rounded-[2px] animate-pulse" />
                  <div className="h-4 w-36 bg-white/10 rounded-[2px] animate-pulse" />
                </div>
                <div className="h-4 w-12 bg-white/10 rounded-[2px] animate-pulse" />
              </div>

              <div className="p-4 sm:p-5 space-y-4">
                <div className="space-y-1.5">
                  <div className="h-3 w-16 bg-white/10 rounded-[2px] animate-pulse" />
                  <div className="p-3 bg-[#0C0C0B] border border-white/[0.08] rounded-[3px] space-y-2">
                    <div className="h-3.5 w-full bg-white/12 rounded-[2px] animate-pulse" />
                    <div className="h-3.5 w-3/4 bg-white/10 rounded-[2px] animate-pulse" />
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <div className="h-3 w-20 bg-white/12 rounded-[2px] animate-pulse" />
                    <div className="h-3 w-14 bg-white/10 rounded-[2px] animate-pulse" />
                  </div>

                  {/* 2-up Beat Chips matching ResultsView */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[1, 2].map((beatNum) => (
                      <div
                        key={beatNum}
                        className="p-3 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="h-3 w-14 bg-white/15 rounded-[2px] animate-pulse" />
                          <div className="h-3 w-10 bg-white/10 rounded-[2px] animate-pulse" />
                        </div>
                        <div className="h-3.5 w-28 bg-white/12 rounded-[2px] animate-pulse" />
                        <div className="pt-2 border-t border-white/[0.07]">
                          <div className="h-3 w-4/5 bg-white/10 rounded-[2px] animate-pulse" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Right 5-col Sticky Beat Inspector Skeleton */}
        <aside className="lg:col-span-5 lg:sticky lg:top-20">
          <div className="bg-[#121211] border border-white/15 rounded-[3px] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="space-y-1.5">
                <div className="h-4 w-32 bg-white/15 rounded-[2px] animate-pulse" />
                <div className="h-3 w-24 bg-white/10 rounded-[2px] animate-pulse" />
              </div>
              <div className="h-7 w-20 bg-white/10 rounded-[3px] animate-pulse" />
            </div>

            <div className="space-y-1.5">
              <div className="h-3 w-24 bg-white/10 rounded-[2px] animate-pulse" />
              <div className="p-3 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                <div className="h-3.5 w-5/6 bg-white/12 rounded-[2px] animate-pulse" />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-3 w-24 bg-white/12 rounded-[2px] animate-pulse" />
                <div className="h-6 w-20 bg-white/10 rounded-[3px] animate-pulse" />
              </div>
              <div className="p-3.5 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                <div className="h-3 w-full bg-white/12 rounded-[2px] animate-pulse" />
                <div className="h-3 w-11/12 bg-white/10 rounded-[2px] animate-pulse" />
                <div className="h-3 w-full bg-white/10 rounded-[2px] animate-pulse" />
                <div className="h-3 w-4/5 bg-white/8 rounded-[2px] animate-pulse" />
                <div className="h-3 w-2/3 bg-white/8 rounded-[2px] animate-pulse" />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/10">
              <div className="h-9 flex-1 bg-white/15 rounded-[3px] animate-pulse" />
              <div className="h-9 w-28 bg-white/10 rounded-[3px] animate-pulse" />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
