import React from 'react';
import { Image as ImageIcon, Film, Upload, Trash2, X, Volume2, AlertCircle } from 'lucide-react';
import { MOTION_TEMPLATE_CATALOG, type VideoStudioBeat } from '../../videoStudio/types';

interface StudioBeatRailProps {
  beats: VideoStudioBeat[];
  selectedBeatIndex: number;
  onSelectBeat: (index: number) => void;
  onUploadMediaForBeat: (beatIndex: number, file: File) => void;
  onClearMediaForBeat: (beatIndex: number) => void;
  onCloseDrawer?: () => void;
}

export const StudioBeatRail: React.FC<StudioBeatRailProps> = ({
  beats,
  selectedBeatIndex,
  onSelectBeat,
  onUploadMediaForBeat,
  onClearMediaForBeat,
  onCloseDrawer,
}) => {
  const templateLabel = (id: VideoStudioBeat['template']) =>
    MOTION_TEMPLATE_CATALOG.find((item) => item.id === id)?.label || id;

  return (
    <div className="flex flex-col h-full bg-[#10100F] border-r border-white/10">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10 shrink-0">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#F5F5F0]">Scenes &amp; Beats</h2>
          <p className="text-[11px] text-[#9C9C96]">{beats.length} beats ready</p>
        </div>
        {onCloseDrawer && (
          <button
            type="button"
            onClick={onCloseDrawer}
            aria-label="Close beats list"
            className="p-1.5 text-[#9C9C96] hover:text-white rounded-[4px] hover:bg-white/5 cursor-pointer"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {beats.map((beat, idx) => {
          const isSelected = idx === selectedBeatIndex;
          const fileInputId = `beat-media-upload-${beat.id}`;
          return (
            <div
              key={beat.id}
              data-testid={`beat-rail-item-${idx}`}
              onClick={() => onSelectBeat(idx)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectBeat(idx);
                }
              }}
              className={`group p-2.5 rounded-[4px] border transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#191917] border-white/35 text-[#F5F5F0]'
                  : 'bg-[#121211] border-white/10 hover:border-white/22 text-[#C4C4BE]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-medium text-[#F5F5F0] tabular-nums">
                  S{beat.sceneIndex} B{beat.beatIndex}
                </span>
                <span className="text-[11px] text-[#9C9C96] tabular-nums">
                  {beat.durationSec.toFixed(1)}s
                </span>
              </div>

              <div className="text-xs font-display font-medium text-[#F5F5F0] leading-snug line-clamp-2">
                {beat.headline}
              </div>

              {(beat.audio || beat.agentStatus === 'failed' || beat.agentStatus === 'ready') && (
                <div className="flex items-center gap-2 mt-1.5 text-[10px] tabular-nums">
                  {beat.agentStatus === 'failed' ? (
                    <span className="inline-flex items-center gap-1 text-red-300">
                      <AlertCircle size={10} />
                      <span>Failed</span>
                    </span>
                  ) : beat.audio ? (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <Volume2 size={10} />
                      <span>Audio {beat.audio.durationSec.toFixed(1)}s</span>
                    </span>
                  ) : beat.agentStatus === 'ready' ? (
                    <span className="text-[#9C9C96]">Ready</span>
                  ) : null}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-white/8">
                <span className="text-[11px] text-[#9C9C96] truncate">
                  {templateLabel(beat.template)}
                </span>

                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    id={fileInputId}
                    type="file"
                    accept="image/*,video/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onUploadMediaForBeat(idx, file);
                      e.target.value = '';
                    }}
                  />
                  {beat.media ? (
                    <button
                      type="button"
                      onClick={() => onClearMediaForBeat(idx)}
                      title={`Remove ${beat.media.name}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-[#C4C4BE] hover:text-red-300 border border-white/12 rounded-[3px] cursor-pointer"
                    >
                      {beat.media.kind === 'video' ? <Film size={10} /> : <ImageIcon size={10} />}
                      <Trash2 size={10} />
                    </button>
                  ) : (
                    <label
                      htmlFor={fileInputId}
                      title="Attach image or video clip"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-[#9C9C96] hover:text-white border border-white/12 hover:border-white/30 rounded-[3px] cursor-pointer"
                    >
                      <Upload size={10} />
                      <span>Media</span>
                    </label>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
