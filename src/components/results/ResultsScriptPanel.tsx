import React from 'react';
import { Check, Copy } from 'lucide-react';

interface ResultsScriptPanelProps {
  fullScript: string;
  effectiveTotalDuration: number;
  isCopied: boolean;
  onCopyScript: () => void;
  formatSecondsToMinutes: (seconds: number) => string;
}

export const ResultsScriptPanel: React.FC<ResultsScriptPanelProps> = ({
  fullScript,
  effectiveTotalDuration,
  isCopied,
  onCopyScript,
  formatSecondsToMinutes,
}) => (
  <div
    id="full-script-panel"
    className="bg-[#121211] border border-white/15 rounded-[3px] p-4 sm:p-5 space-y-3.5"
  >
    <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
      <h3 className="text-base sm:text-lg font-medium font-display text-white">
        Complete Narrator Script
      </h3>
      <button
        type="button"
        id="copy-clean-script-btn"
        onClick={onCopyScript}
        className="inline-flex items-center px-3 py-1.5 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
      >
        {isCopied ? (
          <>
            <Check size={12} className="mr-1.5 text-black" />
            <span>Copied</span>
          </>
        ) : (
          <>
            <Copy size={12} className="mr-1.5 text-black" />
            <span>Copy Script</span>
          </>
        )}
      </button>
    </div>

    <div className="bg-[#0C0C0B] p-4 border border-white/10 rounded-[3px]">
      <p className="text-sm sm:text-base text-[#F5F5F0] leading-relaxed font-narrative whitespace-pre-wrap selection:bg-white selection:text-black">
        {fullScript}
      </p>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#8C8C86] tabular-nums">
      <span>{fullScript.trim().split(/\s+/).filter(Boolean).length} Words</span>
      <span>Estimated Pacing: ~{formatSecondsToMinutes(effectiveTotalDuration)}</span>
    </div>
  </div>
);
