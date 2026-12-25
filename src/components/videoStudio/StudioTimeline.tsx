import React from 'react';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import { getBeatStartTime, getTotalDuration } from '../../videoStudio/blueprintUtils';
import type { VideoStudioBeat } from '../../videoStudio/types';

interface StudioTimelineProps {
  beats: VideoStudioBeat[];
  selectedBeatIndex: number;
  currentTimeSec: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectBeatAndSeek: (index: number) => void;
  onChangeDuration: (index: number, nextDurationSec: number) => void;
}

export const StudioTimeline: React.FC<StudioTimelineProps> = ({
  beats,
  selectedBeatIndex,
  currentTimeSec,
  collapsed,
  onToggleCollapse,
  onSelectBeatAndSeek,
  onChangeDuration,
}) => {
  const totalSec = Math.max(1, getTotalDuration({ beats }));
  const playheadPct = Math.max(0, Math.min(100, (currentTimeSec / totalSec) * 100));
  const selectedBeat = beats[selectedBeatIndex];

  return (
    <div className="shrink-0 border-t border-white/10 bg-[#10100F]">
      <div className="flex items-center justify-between px-3 sm:px-4 py-1.5 border-b border-white/8">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-1.5 text-xs font-display font-medium text-[#C4C4BE] hover:text-white cursor-pointer"
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          <span>Timeline</span>
          <span className="text-[#8C8C86] tabular-nums ml-1">{totalSec.toFixed(1)}s</span>
        </button>

        {selectedBeat && (
          <div className="flex items-center gap-2 text-xs text-[#C4C4BE]">
            <span className="hidden sm:inline text-[#8C8C86]">
              Beat {selectedBeatIndex + 1} duration
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeDuration(
                  selectedBeatIndex,
                  Math.max(1.5, Number((selectedBeat.durationSec - 0.5).toFixed(1)))
                )
              }
              aria-label="Decrease beat duration"
              className="p-1 border border-white/15 hover:border-white/35 rounded-[3px] cursor-pointer"
            >
              <Minus size={11} />
            </button>
            <span className="w-10 text-center tabular-nums text-[#F5F5F0]">
              {selectedBeat.durationSec.toFixed(1)}s
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeDuration(
                  selectedBeatIndex,
                  Math.min(10, Number((selectedBeat.durationSec + 0.5).toFixed(1)))
                )
              }
              aria-label="Increase beat duration"
              className="p-1 border border-white/15 hover:border-white/35 rounded-[3px] cursor-pointer"
            >
              <Plus size={11} />
            </button>
          </div>
        )}
      </div>

      {!collapsed && (
        <div className="px-3 sm:px-4 py-2.5 overflow-x-auto">
          <div className="relative flex gap-1 min-w-[560px] h-14">
            {beats.map((beat, idx) => {
              const widthPct = (beat.durationSec / totalSec) * 100;
              const isSelected = idx === selectedBeatIndex;
              const startSec = getBeatStartTime(beats, idx);
              return (
                <button
                  key={beat.id}
                  type="button"
                  onClick={() => onSelectBeatAndSeek(idx)}
                  style={{ width: `${Math.max(6, widthPct)}%` }}
                  className={`relative h-full px-2 py-1.5 text-left rounded-[3px] border transition-colors overflow-hidden cursor-pointer ${
                    isSelected
                      ? 'bg-[#22221F] border-white/50 text-white'
                      : 'bg-[#161614] border-white/12 hover:border-white/28 text-[#C4C4BE]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] tabular-nums">
                    <span className="font-medium">B{idx + 1}</span>
                    <span className="text-[#8C8C86]">{startSec.toFixed(1)}s</span>
                  </div>
                  <div className="text-[11px] truncate mt-0.5">{beat.headline}</div>
                </button>
              );
            })}

            <div
              className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-white"
              style={{ left: `${playheadPct}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
