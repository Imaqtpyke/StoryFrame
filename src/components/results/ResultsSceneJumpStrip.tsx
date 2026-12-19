import React from 'react';

export interface SceneJumpRange {
  sceneIndex: number;
  startSec: number;
  endSec: number;
  estimatedSeconds: number;
}

interface ResultsSceneJumpStripProps {
  ranges: SceneJumpRange[];
  toRomanNumeral: (n: number) => string;
  formatTimecode: (sec: number) => string;
  onJumpToScene: (sceneIndex: number) => void;
}

export const ResultsSceneJumpStrip: React.FC<ResultsSceneJumpStripProps> = ({
  ranges,
  toRomanNumeral,
  formatTimecode,
  onJumpToScene,
}) => {
  if (ranges.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
      {ranges.map((range) => {
        const roman = toRomanNumeral(range.sceneIndex);
        return (
          <button
            key={range.sceneIndex}
            type="button"
            onClick={() => onJumpToScene(range.sceneIndex)}
            className="px-2.5 py-1 bg-transparent hover:bg-[#171715] border border-white/10 hover:border-white/25 rounded-[3px] transition-colors text-xs font-mono text-[#A8A8A2] hover:text-white whitespace-nowrap shrink-0 tabular-nums cursor-pointer"
            title={`Jump to Scene ${roman} (${formatTimecode(range.startSec)} - ${formatTimecode(range.endSec)})`}
          >
            Scene {roman} (~{range.estimatedSeconds}s)
          </button>
        );
      })}
    </div>
  );
};
