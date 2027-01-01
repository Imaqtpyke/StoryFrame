import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Layers, MapPin, User } from 'lucide-react';
import { StoryBible, StoryFormat, StyleProfile } from '../../types';
import { buildMasterReferenceSheets } from '../../services/storyReferences';

interface MasterReferenceSheetsPanelProps {
  bible?: StoryBible;
  format: StoryFormat;
  styleProfile?: StyleProfile;
  copiedIndex: string | null;
  onCopy: (text: string, identifier: string) => Promise<boolean> | void;
}

export const MasterReferenceSheetsPanel: React.FC<MasterReferenceSheetsPanelProps> = ({
  bible,
  format,
  styleProfile,
  copiedIndex,
  onCopy,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const { characters: characterSheets, locations: locationSheets } = useMemo(
    () => buildMasterReferenceSheets(bible, format, styleProfile),
    [bible, format, styleProfile]
  );

  const allSheets = useMemo(
    () => [...characterSheets, ...locationSheets],
    [characterSheets, locationSheets]
  );

  if (allSheets.length === 0) {
    return null;
  }

  const allSheetsText = allSheets
    .map((item) => `[${item.title} - ${item.subtitle}]\n${item.prompt}`)
    .join('\n\n');
  const isAllCopied = copiedIndex === 'master-ref-all';

  return (
    <section
      id="master-reference-sheets-panel"
      aria-label="Master Reference Sheets"
      className="bg-[#121211] border border-white/15 rounded-[3px] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-[#161614] border-b border-white/10">
        <button
          type="button"
          id="toggle-master-reference-sheets-btn"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
        >
          <Layers size={15} className="text-[#C4C4BE] shrink-0" />
          <div className="min-w-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="font-display text-sm font-medium text-white whitespace-nowrap">
              Master Reference Sheets
            </span>
            <span className="text-xs font-mono text-[#8C8C86] tabular-nums">
              {characterSheets.length} {characterSheets.length === 1 ? 'Character' : 'Characters'} ·{' '}
              {locationSheets.length} {locationSheets.length === 1 ? 'Location' : 'Locations'}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            id="copy-all-master-references-btn"
            onClick={() => void onCopy(allSheetsText, 'master-ref-all')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-display text-[#D4D4D0] hover:text-white bg-[#1f1f1d] hover:bg-[#2a2a27] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
            title="Copy all character turnaround and location master plate prompts"
          >
            {isAllCopied ? (
              <>
                <Check size={11} className="text-emerald-400 shrink-0" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy size={11} className="shrink-0" />
                <span>Copy All Sheets</span>
              </>
            )}
          </button>

          <button
            type="button"
            aria-label={isExpanded ? 'Collapse master reference sheets' : 'Expand master reference sheets'}
            onClick={() => setIsExpanded((prev) => !prev)}
            className="p-1 text-[#9C9C96] hover:text-white cursor-pointer rounded-[3px]"
          >
            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="p-4 sm:p-5 space-y-5">
          <p className="text-xs text-[#9C9C96] leading-relaxed">
            Generate these master character turnaround sheets and empty location plates first, then attach the matching references listed on each beat to lock faces, outfits, and room layouts across shots.
          </p>

          {characterSheets.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-display font-medium text-[#D4D4D0]">
                <User size={13} className="text-[#9C9C96] shrink-0" />
                <span>Character Turnaround Sheets</span>
              </div>
              <div className="space-y-2.5">
                {characterSheets.map((item) => {
                  const copyKey = `master-ref-${item.id}`;
                  const isCopied = copiedIndex === copyKey;
                  return (
                    <div
                      key={item.id}
                      id={`master-ref-card-${item.id}`}
                      className="p-3 bg-[#0E0E0D] border border-white/10 rounded-[3px] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                          <span className="font-display text-xs font-semibold text-white">
                            {item.title}
                          </span>
                          <span className="text-[11px] font-mono text-[#8C8C86]">
                            {item.subtitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          id={`copy-master-ref-${item.id}`}
                          onClick={() => void onCopy(item.prompt, copyKey)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-display text-[#D4D4D0] hover:text-white bg-[#1B1B19] hover:bg-[#262623] border border-white/15 rounded-[3px] transition-colors shrink-0 cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check size={11} className="text-emerald-400 shrink-0" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={11} className="shrink-0" />
                              <span>Copy Prompt</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-xs font-mono text-[#DFDFDA] leading-relaxed bg-[#0A0A09] border border-white/[0.07] rounded-[3px] p-2.5 selection:bg-white selection:text-black">
                        {item.prompt}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {locationSheets.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-display font-medium text-[#D4D4D0]">
                <MapPin size={13} className="text-[#9C9C96] shrink-0" />
                <span>Location Master Plates</span>
              </div>
              <div className="space-y-2.5">
                {locationSheets.map((item) => {
                  const copyKey = `master-ref-${item.id}`;
                  const isCopied = copiedIndex === copyKey;
                  return (
                    <div
                      key={item.id}
                      id={`master-ref-card-${item.id}`}
                      className="p-3 bg-[#0E0E0D] border border-white/10 rounded-[3px] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                          <span className="font-display text-xs font-semibold text-white">
                            {item.title}
                          </span>
                          <span className="text-[11px] font-mono text-[#8C8C86]">
                            {item.subtitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          id={`copy-master-ref-${item.id}`}
                          onClick={() => void onCopy(item.prompt, copyKey)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-display text-[#D4D4D0] hover:text-white bg-[#1B1B19] hover:bg-[#262623] border border-white/15 rounded-[3px] transition-colors shrink-0 cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check size={11} className="text-emerald-400 shrink-0" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={11} className="shrink-0" />
                              <span>Copy Prompt</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-xs font-mono text-[#DFDFDA] leading-relaxed bg-[#0A0A09] border border-white/[0.07] rounded-[3px] p-2.5 selection:bg-white selection:text-black">
                        {item.prompt}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
