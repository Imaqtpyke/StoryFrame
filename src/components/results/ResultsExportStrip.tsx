import React from 'react';
import { Download, MessageSquare, RotateCcw } from 'lucide-react';

interface ResultsExportStripProps {
  onOpenAssistant?: () => void;
  onDownloadMarkdown: () => void;
  exportFilename: string;
  defaultExportFilename: string;
  onExportFilenameChange: (nextName: string) => void;
  onResetExportFilename: () => void;
}

export const ResultsExportStrip: React.FC<ResultsExportStripProps> = ({
  onOpenAssistant,
  onDownloadMarkdown,
  exportFilename,
  defaultExportFilename,
  onExportFilenameChange,
  onResetExportFilename,
}) => {
  const isCustomName = exportFilename.trim() !== defaultExportFilename.replace(/\.md$/i, '');

  return (
    <div
      id="production-export-strip"
      className="flex flex-col gap-4 p-4 sm:p-5 bg-[#121211] border border-white/15 rounded-[3px]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <span className="text-sm font-medium font-display text-white block">
            Production Export &amp; Outro Prompts
          </span>
          <p className="text-xs text-[#9C9C96]">
            Save a complete Markdown storyboard with story, continuity sheets, prop/state references, shot list, overlay text-card notes, and beat issue notes, or ask Assistant for Thumbnail &amp; CTA prompts.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {onOpenAssistant && (
            <button
              type="button"
              id="open-assistant-outro-btn"
              onClick={onOpenAssistant}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1C1C1A] hover:bg-[#262624] text-[#E5E5DF] hover:text-white border border-white/15 text-xs font-display font-medium transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquare size={13} className="text-amber-300 shrink-0" />
              <span>Thumbnail &amp; CTA</span>
            </button>
          )}

          <button
            type="button"
            id="download-markdown-btn"
            onClick={onDownloadMarkdown}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold transition-colors rounded-[3px] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download size={13} className="text-black shrink-0" />
            <span>Download Markdown (.md)</span>
          </button>
        </div>
      </div>

      <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center gap-2">
        <label
          htmlFor="markdown-filename-input"
          className="font-display text-xs font-medium text-[#C4C4BE] shrink-0"
        >
          File Name
        </label>
        <div className="flex-1 flex items-center min-w-0 bg-[#0C0C0B] border border-white/15 focus-within:border-white rounded-[3px] transition-colors">
          <input
            type="text"
            id="markdown-filename-input"
            value={exportFilename}
            onChange={(e) => onExportFilenameChange(e.target.value)}
            placeholder={defaultExportFilename.replace(/\.md$/i, '')}
            spellCheck={false}
            className="flex-1 min-w-0 px-3 py-1.5 bg-transparent text-xs font-mono text-[#F5F5F0] placeholder:text-[#666660] focus:outline-none"
          />
          <span className="pr-3 text-xs font-mono text-[#8C8C86] select-none shrink-0">.md</span>
        </div>
        {isCustomName && (
          <button
            type="button"
            id="reset-markdown-filename-btn"
            onClick={onResetExportFilename}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-[#181816] hover:bg-[#222220] text-[#B8B8B2] hover:text-white border border-white/15 text-xs font-display rounded-[3px] transition-colors shrink-0 cursor-pointer"
            title="Reset to auto-generated filename"
          >
            <RotateCcw size={11} />
            <span>Auto Name</span>
          </button>
        )}
      </div>
    </div>
  );
};
