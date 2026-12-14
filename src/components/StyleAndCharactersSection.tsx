import { GeminiPipelineTask, StyleProfile } from '../types';
import { TASK_LABELS } from '../services/geminiModelRegistry';
import { getGeminiModelDisplayName } from '../services/geminiApi';
import { Sparkles, Users, MapPin, Copy, Check } from 'lucide-react';

interface StyleAndCharactersProps {
  styleProfile?: StyleProfile;
  characterSheet?: Record<string, string>;
  locationSheet?: Record<string, string>;
  modelsUsed?: Partial<Record<GeminiPipelineTask, string[]>>;
  copiedIndex: string | null;
  onCopy: (text: string, identifier: string) => void;
  onOpenReferencePacket?: (section?: 'characters' | 'locations') => void;
}

export default function StyleAndCharactersSection({
  styleProfile,
  characterSheet,
  locationSheet,
  modelsUsed,
  copiedIndex,
  onCopy,
  onOpenReferencePacket,
}: StyleAndCharactersProps) {
  const characterEntries = characterSheet ? Object.entries(characterSheet) : [];
  const locationEntries = locationSheet ? Object.entries(locationSheet) : [];
  const modelTaskEntries = modelsUsed
    ? (Object.entries(modelsUsed) as Array<[GeminiPipelineTask, string[]]>).filter(
        ([, list]) => Array.isArray(list) && list.length > 0
      )
    : [];

  if (!styleProfile && characterEntries.length === 0 && locationEntries.length === 0) {
    return null;
  }

  return (
    <div className="space-y-5 font-narrative text-[#F5F5F0]">
      {/* Story Style Profile Panel */}
      {styleProfile && (
        <div
          id="modal-style-profile-panel"
          className="bg-[#121211] border border-white/10 rounded-[3px] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center space-x-2">
              <Sparkles size={15} className="text-white shrink-0" />
              <h3 className="font-display text-sm sm:text-base font-medium text-white">
                Visual Style Profile
              </h3>
            </div>
            <button
              type="button"
              id="modal-copy-style-btn"
              onClick={() => {
                const styleLines = [
                  `Art Style: ${styleProfile.artStyle}`,
                  `Color Palette: ${styleProfile.colorPalette}`,
                  `Lighting: ${styleProfile.lighting}`,
                  ...(styleProfile.era ? [`Era: ${styleProfile.era}`] : []),
                  `Setting: ${styleProfile.setting || styleProfile.eraAndSetting}`,
                ];
                onCopy(styleLines.join('\n'), 'modal-style-profile');
              }}
              className="inline-flex items-center font-display text-xs px-3 py-1.5 text-[#D4D4D0] hover:text-white bg-[#1a1a18] hover:bg-[#262624] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedIndex === 'modal-style-profile' ? (
                <>
                  <Check size={12} className="mr-1.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} className="mr-1.5 text-[#9C9C96]" />
                  <span>Copy Style</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1">
              <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                ART STYLE
              </span>
              <p className="text-xs sm:text-sm text-[#F5F5F0] font-narrative leading-relaxed">
                {styleProfile.artStyle}
              </p>
            </div>

            <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1">
              <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                COLOR PALETTE
              </span>
              <p className="text-xs sm:text-sm text-[#F5F5F0] font-narrative leading-relaxed">
                {styleProfile.colorPalette}
              </p>
            </div>

            <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1">
              <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                LIGHTING &amp; ATMOSPHERE
              </span>
              <p className="text-xs sm:text-sm text-[#F5F5F0] font-narrative leading-relaxed">
                {styleProfile.lighting}
              </p>
            </div>

            {styleProfile.era && (
              <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1">
                <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                  ERA
                </span>
                <p className="text-xs sm:text-sm text-[#F5F5F0] font-narrative leading-relaxed">
                  {styleProfile.era}
                </p>
              </div>
            )}

            <div className={`bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1 ${styleProfile.era ? 'sm:col-span-2' : ''}`}>
              <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                SETTING
              </span>
              <p className="text-xs sm:text-sm text-[#F5F5F0] font-narrative leading-relaxed">
                {styleProfile.setting || styleProfile.eraAndSetting}
              </p>
            </div>

            {modelTaskEntries.length > 0 && (
              <div className="sm:col-span-2 bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-1">
                <span className="font-editorial-meta text-[10px] text-[#8C8C86] block">
                  PIPELINE MODELS USED
                </span>
                <p className="text-xs font-mono text-[#B8B8B0] leading-relaxed">
                  {modelTaskEntries
                    .map(([task, list]) => {
                      const label = TASK_LABELS[task] || task;
                      const names = list.map((id) => getGeminiModelDisplayName(id)).join(' -> ');
                      return `${label}: ${names}`;
                    })
                    .join(' · ')}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Character Sheet Panel */}
      {characterEntries.length > 0 && (
        <div
          id="modal-character-sheet-panel"
          className="bg-[#121211] border border-white/10 rounded-[3px] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3 flex-wrap gap-2">
            <div className="flex items-center space-x-2">
              <Users size={15} className="text-white shrink-0" />
              <h3 className="font-display text-sm sm:text-base font-medium text-white">
                Character Continuity Sheet
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {onOpenReferencePacket && (
                <button
                  type="button"
                  id="modal-open-ref-packet-btn"
                  onClick={() => onOpenReferencePacket('characters')}
                  className="inline-flex items-center font-display text-xs px-3 py-1.5 text-white bg-[#1f1f1d] hover:bg-[#2a2a27] border border-white/20 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
                  title="Generate multi-angle character reference plates for Google Flow, Kling, and Runway"
                >
                  <Sparkles size={12} className="mr-1.5 text-amber-400" />
                  <span>Character Plates</span>
                </button>
              )}
              <span className="stamp-chip text-[10px]">
                {characterEntries.length} {characterEntries.length === 1 ? 'CHARACTER' : 'CHARACTERS'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 pt-1">
            {characterEntries.map(([charName, desc]) => {
              const copyId = `modal-char-${charName}`;
              const isCopied = copiedIndex === copyId;
              return (
                <div
                  key={charName}
                  id={`modal-character-card-${charName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                  className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center space-x-2">
                      <span className="inline-block w-1.5 h-1.5 bg-white rounded-[1px]" />
                      <span className="font-display text-sm sm:text-base font-medium text-white tracking-tight">
                        {charName}
                      </span>
                    </div>

                    <button
                      type="button"
                      id={`modal-copy-character-btn-${charName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                      onClick={() => onCopy(desc, copyId)}
                      className="inline-flex items-center font-display text-xs px-2.5 py-1 text-[#D4D4D0] hover:text-white bg-[#1c1c1a] hover:bg-[#262624] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {isCopied ? (
                        <>
                          <Check size={11} className="mr-1 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={11} className="mr-1 text-[#9C9C96]" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <p className="text-xs sm:text-sm leading-relaxed text-[#E6E6E1] font-narrative selection:bg-white selection:text-black">
                    {desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Location Sheet Panel */}
      {locationEntries.length > 0 && (
        <div
          id="modal-location-sheet-panel"
          className="bg-[#121211] border border-white/10 rounded-[3px] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3 flex-wrap gap-2">
            <div className="flex items-center space-x-2">
              <MapPin size={15} className="text-white shrink-0" />
              <h3 className="font-display text-sm sm:text-base font-medium text-white">
                Location Continuity Sheet
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {onOpenReferencePacket && (
                <button
                  type="button"
                  id="modal-open-loc-plate-btn"
                  onClick={() => onOpenReferencePacket('locations')}
                  className="inline-flex items-center font-display text-xs px-3 py-1.5 text-white bg-[#1f1f1d] hover:bg-[#2a2a27] border border-white/20 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
                  title="Generate empty background reference plates for Google Flow Ingredients"
                >
                  <Sparkles size={12} className="mr-1.5 text-amber-400" />
                  <span>Location Plates</span>
                </button>
              )}
              <span className="stamp-chip text-[10px]">
                {locationEntries.length} {locationEntries.length === 1 ? 'LOCATION' : 'LOCATIONS'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 pt-1">
            {locationEntries.map(([locationName, desc]) => {
              const copyId = `modal-loc-${locationName}`;
              const isCopied = copiedIndex === copyId;
              return (
                <div
                  key={locationName}
                  id={`modal-location-card-${locationName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                  className="bg-[#0C0C0B] border border-white/10 rounded-[3px] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center space-x-2">
                      <span className="inline-block w-1.5 h-1.5 bg-white rounded-[1px]" />
                      <span className="font-display text-sm sm:text-base font-medium text-white tracking-tight">
                        {locationName}
                      </span>
                    </div>

                    <button
                      type="button"
                      id={`modal-copy-location-btn-${locationName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                      onClick={() => onCopy(desc, copyId)}
                      className="inline-flex items-center font-display text-xs px-2.5 py-1 text-[#D4D4D0] hover:text-white bg-[#1c1c1a] hover:bg-[#262624] border border-white/15 rounded-[3px] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {isCopied ? (
                        <>
                          <Check size={11} className="mr-1 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={11} className="mr-1 text-[#9C9C96]" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <p className="text-xs sm:text-sm leading-relaxed text-[#E6E6E1] font-narrative selection:bg-white selection:text-black">
                    {desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
