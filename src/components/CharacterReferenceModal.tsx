import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Copy, Check, User, Sparkles, BookOpen, Layers, MapPin } from 'lucide-react';
import { StyleProfile } from '../types';
import {
  generateCharacterReferencePacket,
  generateLocationMasterPlate,
  CharacterReferencePacket,
  LocationMasterPlate,
} from '../services/characterContinuity';
import { copyTextToClipboard } from '../utils/clipboard';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';

interface CharacterReferenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  characterSheet: Record<string, string>;
  locationSheet?: Record<string, string>;
  initialSection?: 'characters' | 'locations';
  styleProfile?: StyleProfile;
  format?: 'short' | 'long';
}

export default function CharacterReferenceModal({
  isOpen,
  onClose,
  characterSheet,
  locationSheet = {},
  initialSection = 'characters',
  styleProfile,
  format = 'short',
}: CharacterReferenceModalProps) {
  const characters = Object.entries(characterSheet || {});
  const locations = Object.entries(locationSheet || {});

  const [activeSection, setActiveSection] = useState<'characters' | 'locations'>(() =>
    initialSection === 'locations' && locations.length > 0 ? 'locations' : 'characters'
  );
  const [selectedCharName, setSelectedCharName] = useState<string>(characters[0]?.[0] || '');
  const [selectedLocName, setSelectedLocName] = useState<string>(locations[0]?.[0] || '');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const modalActive = isOpen && (characters.length > 0 || locations.length > 0);

  useDialogAccessibility({
    isOpen: modalActive,
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      if (initialSection === 'locations' && locations.length > 0) {
        setActiveSection('locations');
      } else if (characters.length > 0) {
        setActiveSection('characters');
      } else if (locations.length > 0) {
        setActiveSection('locations');
      }
    }
  }, [isOpen, initialSection, characters.length, locations.length]);

  useEffect(() => {
    if (characters.length > 0 && (!selectedCharName || !characterSheet[selectedCharName])) {
      setSelectedCharName(characters[0][0]);
    }
  }, [characters, selectedCharName, characterSheet]);

  useEffect(() => {
    if (locations.length > 0 && (!selectedLocName || !locationSheet[selectedLocName])) {
      setSelectedLocName(locations[0][0]);
    }
  }, [locations, selectedLocName, locationSheet]);

  if (!modalActive) return null;

  const isLocView = activeSection === 'locations' && locations.length > 0;
  const activeCharName = selectedCharName && characterSheet[selectedCharName] ? selectedCharName : characters[0]?.[0] || '';
  const activeLocName = selectedLocName && locationSheet[selectedLocName] ? selectedLocName : locations[0]?.[0] || '';

  const packet: CharacterReferencePacket | null =
    characters.length > 0
      ? generateCharacterReferencePacket(activeCharName, characterSheet[activeCharName] || '', styleProfile, format)
      : null;

  const locationPlate: LocationMasterPlate | null =
    locations.length > 0
      ? generateLocationMasterPlate(activeLocName, locationSheet[activeLocName] || '', styleProfile, format)
      : null;

  const handleCopy = async (text: string, id: string) => {
    const copied = await copyTextToClipboard(text);
    if (!copied) return;
    setCopiedId(id);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedId((curr) => (curr === id ? null : curr));
    }, 2000);
  };

  const handleCopyFullPacket = () => {
    if (isLocView && locationPlate) {
      const text = `# Empty Environment Master Plate: ${locationPlate.locationName}
Location Anchor Summary: ${locationPlate.locationSummary}

## Empty Set Master Plate (Zero Characters)
${locationPlate.emptySetPrompt}

## Environment Anchor Keywords
${locationPlate.lightingAndAnchorTags.join(', ')}

## Workflow Instructions
${locationPlate.workflowAdvice}
`;
      handleCopy(text, 'full-packet');
      return;
    }

    if (!packet) return;
    const text = `# Character Reference Packet: ${packet.characterName}
Identity Summary: ${packet.identitySummary}

## Angle 1: Front-Facing Portrait (Face & Expression Anchor)
${packet.frontPortraitPrompt}

## Angle 2: Three-Quarter Medium Angle (Hair, Jawline & Silhouette)
${packet.threeQuarterPrompt}

## Angle 3: Full-Body Action Stance (Wardrobe & Proportions)
${packet.fullBodyActionPrompt}

## Video Model Consistency Keywords
${packet.videoModelAnchorTags.join(', ')}

## Continuity Instructions
${packet.midjourneyCrefAdvice}
`;
    handleCopy(text, 'full-packet');
  };

  return createPortal(
    <div
      id="character-reference-modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reference-packet-title"
        className="w-full max-w-3xl max-h-[90vh] bg-[#121210] border border-white/20 rounded-lg shadow-2xl flex flex-col overflow-hidden font-narrative text-[#F5F5F0] focus:outline-none"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 bg-[#171715] border-b border-white/10 shrink-0">
          <div className="flex items-center space-x-2.5">
            {isLocView ? (
              <MapPin size={18} className="text-amber-300 shrink-0" />
            ) : (
              <User size={18} className="text-white shrink-0" />
            )}
            <div>
              <h3 id="reference-packet-title" className="font-display text-sm sm:text-base font-medium text-white">
                {isLocView ? 'Location Master Plates' : 'Character Reference Packets'}
              </h3>
              <p className="text-[10px] sm:text-xs text-[#9C9C96] font-narrative">
                Style-native reference Ingredient prompts for Google Flow, Nano Banana, Kling, and Runway.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#9C9C96] hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            title="Close"
            aria-label="Close reference modal"
          >
            <X size={16} />
          </button>
        </div>

        {/* Section Switcher: Characters vs Locations */}
        {characters.length > 0 && locations.length > 0 && (
          <div className="flex items-center gap-2 px-4 sm:px-6 py-2 bg-[#111110] border-b border-white/10 shrink-0">
            <button
              type="button"
              id="ref-tab-characters"
              onClick={() => setActiveSection('characters')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-display font-medium rounded-[3px] transition-colors cursor-pointer ${
                !isLocView
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#A0A09A] hover:text-white bg-[#181816] border border-white/10'
              }`}
            >
              <User size={12} />
              <span>Cast Ingredients ({characters.length})</span>
            </button>
            <button
              type="button"
              id="ref-tab-locations"
              onClick={() => setActiveSection('locations')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-display font-medium rounded-[3px] transition-colors cursor-pointer ${
                isLocView
                  ? 'bg-amber-400 text-black font-semibold'
                  : 'text-[#A0A09A] hover:text-white bg-[#181816] border border-white/10'
              }`}
            >
              <MapPin size={12} />
              <span>Location Master Plates ({locations.length})</span>
            </button>
          </div>
        )}

        {/* Item Tab Selector */}
        {!isLocView && characters.length > 1 && (
          <div className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-[#0E0E0D] border-b border-white/5 overflow-x-auto shrink-0 scrollbar-none">
            {characters.map(([name]) => (
              <button
                key={name}
                type="button"
                onClick={() => setSelectedCharName(name)}
                className={`px-3 py-1 text-xs font-display font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeCharName === name
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#A0A09A] hover:text-white hover:bg-white/5'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {isLocView && locations.length > 1 && (
          <div className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-[#0E0E0D] border-b border-white/5 overflow-x-auto shrink-0 scrollbar-none">
            {locations.map(([name]) => (
              <button
                key={name}
                type="button"
                onClick={() => setSelectedLocName(name)}
                className={`px-3 py-1 text-xs font-display font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeLocName === name
                    ? 'bg-amber-400 text-black font-semibold'
                    : 'text-[#A0A09A] hover:text-white hover:bg-white/5'
                }`}
              >
                {name.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        )}

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5">
          {isLocView && locationPlate ? (
            <>
              <div className="p-3.5 bg-[#171715] border border-white/10 rounded-md space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-[#8C8C86] uppercase tracking-wider">
                    Location Anchor Blueprint
                  </span>
                  <span className="font-editorial-meta text-[10px] text-amber-300">
                    {locationPlate.locationName.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#E6E6E1] leading-relaxed">
                  {locationPlate.locationSummary}
                </p>
              </div>

              <div className="bg-[#171715] border border-amber-700/40 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-amber-300 font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <MapPin size={12} className="text-amber-300" />
                    <span>Empty Set Master Plate (Zero Characters)</span>
                  </span>
                  <button
                    type="button"
                    id="copy-location-master-plate-btn"
                    onClick={() => handleCopy(locationPlate.emptySetPrompt, 'location-empty-plate')}
                    className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded transition-colors cursor-pointer"
                  >
                    {copiedId === 'location-empty-plate' ? (
                      <>
                        <Check size={11} className="mr-1 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} className="mr-1" />
                        <span>Copy Plate</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                  {locationPlate.emptySetPrompt}
                </p>
              </div>

              <div className="p-3 bg-[#111110] border border-white/10 rounded-md space-y-1 text-xs text-[#A8A8A2] leading-relaxed">
                <span className="font-medium text-white block">Google Flow Environment Anchor Guide:</span>
                <span>{locationPlate.workflowAdvice}</span>
              </div>
            </>
          ) : packet ? (
            <>
              {/* Identity Summary Card */}
              <div className="p-3.5 bg-[#171715] border border-white/10 rounded-md space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-[#8C8C86] uppercase tracking-wider">
                    Character Identity Blueprint
                  </span>
                  <span className="font-editorial-meta text-[10px] text-[#A0A09A]">
                    {packet.characterName}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#E6E6E1] leading-relaxed">
                  {packet.identitySummary}
                </p>
              </div>

              {/* Reference Angle 1 */}
              <div className="bg-[#171715] border border-white/10 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles size={12} className="text-white" />
                    <span>Angle 1: Front-Facing Portrait (Face Reference)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(packet.frontPortraitPrompt, 'front-portrait')}
                    className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded transition-colors cursor-pointer"
                  >
                    {copiedId === 'front-portrait' ? (
                      <>
                        <Check size={11} className="mr-1 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} className="mr-1" />
                        <span>Copy Prompt</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                  {packet.frontPortraitPrompt}
                </p>
              </div>

              {/* Reference Angle 2 */}
              <div className="bg-[#171715] border border-white/10 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <Layers size={12} className="text-white" />
                    <span>Angle 2: Three-Quarter Profile (Silhouette &amp; Hair)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(packet.threeQuarterPrompt, 'three-quarter')}
                    className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded transition-colors cursor-pointer"
                  >
                    {copiedId === 'three-quarter' ? (
                      <>
                        <Check size={11} className="mr-1 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} className="mr-1" />
                        <span>Copy Prompt</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                  {packet.threeQuarterPrompt}
                </p>
              </div>

              {/* Reference Angle 3 */}
              <div className="bg-[#171715] border border-white/10 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <BookOpen size={12} className="text-white" />
                    <span>Angle 3: Full-Body Standing (Wardrobe &amp; Proportions)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(packet.fullBodyActionPrompt, 'full-body')}
                    className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded transition-colors cursor-pointer"
                  >
                    {copiedId === 'full-body' ? (
                      <>
                        <Check size={11} className="mr-1 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} className="mr-1" />
                        <span>Copy Prompt</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                  {packet.fullBodyActionPrompt}
                </p>
              </div>

              {/* Best Practices Note */}
              <div className="p-3 bg-[#111110] border border-white/10 rounded-md space-y-1 text-xs text-[#A8A8A2] leading-relaxed">
                <span className="font-medium text-white block">Google Flow Ingredients Best Practice:</span>
                <span>{packet.midjourneyCrefAdvice}</span>
              </div>
            </>
          ) : null}
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3 bg-[#171715] border-t border-white/10 flex items-center justify-between shrink-0">
          <span className="text-[10px] font-editorial-meta text-[#8C8C86]">
            {isLocView ? '1 EMPTY ENVIRONMENT PLATE PREPARED' : '3 REFERENCE ANGLES PREPARED'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyFullPacket}
              className="px-3.5 py-1.5 bg-white text-black hover:bg-neutral-200 text-xs font-display font-medium rounded-md transition-colors shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedId === 'full-packet' ? (
                <>
                  <Check size={12} className="text-black" />
                  <span>Full Packet Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} className="text-black" />
                  <span>{isLocView ? 'Copy Plate Packet' : 'Copy Full Packet'}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 bg-[#222220] hover:bg-[#2d2d2a] text-[#E6E6E1] text-xs font-display rounded-md transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
