import React from 'react';
import { Download, MessageSquare } from 'lucide-react';

interface ResultsExportStripProps {
  onOpenAssistant?: () => void;
  onDownloadMarkdown: () => void;
}

export const ResultsExportStrip: React.FC<ResultsExportStripProps> = ({
  onOpenAssistant,
  onDownloadMarkdown,
}) => (
  <div
    id="production-export-strip"
    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 sm:p-5 bg-[#121211] border border-white/15 rounded-[3px]"
  >
    <div className="space-y-0.5">
      <span className="text-sm font-medium font-display text-white block">
        Production Export &amp; Outro Prompts
      </span>
      <p className="text-xs text-[#9C9C96]">
        Save a complete Markdown storyboard with story, continuity sheets, prop/state references, shot list, overlay text-card notes, and beat issue notes, or ask Assistant for Thumbnail &amp; CTA prompts.
      </p>
    </div>

    <div className="flex items-center gap-2 flex-wrap">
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
);
