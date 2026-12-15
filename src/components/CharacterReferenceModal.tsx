import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Copy, Check, User, Sparkles, BookOpen, Layers, MapPin, Package, Sun } from 'lucide-react';
import { StoryBible, StyleProfile } from '../types';
import {
  generateCharacterReferencePacket,
  generateLocationMasterPlate,
  generatePropReferencePlate,
  CharacterReferencePacket,
  LocationMasterPlate,
  PropPlateInput,
  PropReferencePlate,
} from '../services/characterContinuity';
import { copyTextToClipboard } from '../utils/clipboard';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';

interface CharacterReferenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  characterSheet: Record<string, string>;
  locationSheet?: Record<string, string>;
  storyBible?: StoryBible;
  initialSection?: 'characters' | 'locations' | 'props';
  styleProfile?: StyleProfile;
  format?: 'short' | 'long';
}

export default function CharacterReferenceModal({
  isOpen,
  onClose,
  characterSheet,
  locationSheet = {},
  storyBible,
  initialSection = 'characters',
  styleProfile,
  format = 'short',
}: CharacterReferenceModalProps) {
  const characters = useMemo(() => Object.entries(characterSheet || {}), [characterSheet]);
  const locations = useMemo(() => Object.entries(locationSheet || {}), [locationSheet]);

  const propEntries = useMemo<PropPlateInput[]>(() => {
    const map = new Map<string, PropPlateInput>();
    for (const p of storyBible?.props || []) {
      const name = String(p.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      map.set(key, {
        name,
        description: p.shortLock || p.exteriorLock || p.interiorLock || '',
        detailLock: p.detailLock,
        stateVariants: p.stateVariants,
      });
    }
    for (const hero of storyBible?.heroObjects || []) {
      const name = String(hero.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        map.set(key, {
          ...existing,
          requiredFeatures: hero.requiredFeatures,
        });
      } else {
        map.set(key, {
          name,
          description: (hero.requiredFeatures || []).join(', '),
          requiredFeatures: hero.requiredFeatures,
        });
      }
    }
    return Array.from(map.values());
  }, [storyBible?.props, storyBible?.heroObjects]);

  const [activeSection, setActiveSection] = useState<'characters' | 'locations' | 'props'>(() => {
    if (initialSection === 'props' && propEntries.length > 0) return 'props';
    if (initialSection === 'locations' && locations.length > 0) return 'locations';
    if (characters.length > 0) return 'characters';
    if (locations.length > 0) return 'locations';
    return propEntries.length > 0 ? 'props' : 'characters';
  });
  const [selectedCharName, setSelectedCharName] = useState<string>(characters[0]?.[0] || '');
  const [selectedLocName, setSelectedLocName] = useState<string>(locations[0]?.[0] || '');
  const [selectedPropName, setSelectedPropName] = useState<string>(propEntries[0]?.name || '');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const modalActive =
    isOpen && (characters.length > 0 || locations.length > 0 || propEntries.length > 0);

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
      if (initialSection === 'props' && propEntries.length > 0) {
        setActiveSection('props');
      } else if (initialSection === 'locations' && locations.length > 0) {
        setActiveSection('locations');
      } else if (characters.length > 0) {
        setActiveSection('characters');
      } else if (locations.length > 0) {
        setActiveSection('locations');
      } else if (propEntries.length > 0) {
        setActiveSection('props');
      }
    }
  }, [isOpen, initialSection, characters.length, locations.length, propEntries.length]);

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

  useEffect(() => {
    if (
      propEntries.length > 0 &&
      (!selectedPropName || !propEntries.some((p) => p.name === selectedPropName))
    ) {
      setSelectedPropName(propEntries[0].name);
    }
  }, [propEntries, selectedPropName]);

  const isLocView = activeSection === 'locations' && locations.length > 0;
  const isPropView = activeSection === 'props' && propEntries.length > 0;

  const activeCharName =
    selectedCharName && characterSheet[selectedCharName]
      ? selectedCharName
      : characters[0]?.[0] || '';
  const activeLocName =
    selectedLocName && locationSheet[selectedLocName]
      ? selectedLocName
      : locations[0]?.[0] || '';
  const activePropEntry =
    propEntries.find((p) => p.name === selectedPropName) || propEntries[0] || null;

  const matchedCastMember = useMemo(() => {
    if (!storyBible?.cast || !activeCharName) return undefined;
    const low = activeCharName.trim().toLowerCase();
    return storyBible.cast.find(
      (c) => c.name.trim().toLowerCase() === low || c.id.trim().toLowerCase() === low
    );
  }, [storyBible?.cast, activeCharName]);

  const matchedLocationData = useMemo(() => {
    if (!storyBible?.locations || !activeLocName) return undefined;
    const low = activeLocName.trim().toLowerCase();
    return storyBible.locations.find(
      (l) => l.name.trim().toLowerCase() === low || l.id.trim().toLowerCase() === low
    );
  }, [storyBible?.locations, activeLocName]);

  const packet: CharacterReferencePacket | null =
    characters.length > 0
      ? generateCharacterReferencePacket(
          activeCharName,
          characterSheet[activeCharName] || '',
          styleProfile,
          format,
          matchedCastMember,
          storyBible?.stateTimeline
        )
      : null;

  const locationPlate: LocationMasterPlate | null =
    locations.length > 0
      ? generateLocationMasterPlate(
          activeLocName,
          locationSheet[activeLocName] || '',
          styleProfile,
          format,
          matchedLocationData
        )
      : null;

  const propPlate: PropReferencePlate | null = activePropEntry
    ? generatePropReferencePlate(activePropEntry, styleProfile, format)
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
    if (isPropView && propPlate) {
      const stateLines = (propPlate.stateVariants || [])
        .map((sv) => `\n## State Variant: ${sv.state}\n${sv.prompt}`)
        .join('\n');
      const detailLine = propPlate.detailPlatePrompt
        ? `\n## Macro Detail Plate\n${propPlate.detailPlatePrompt}\n`
        : '';
      const text = `# Prop Reference Plate: ${propPlate.propName}
Prop Summary: ${propPlate.propSummary}

## Isolated Studio Object Plate
${propPlate.isolatedPlatePrompt}
${detailLine}${stateLines}
## Object Anchor Keywords
${propPlate.anchorTags.join(', ')}

## Workflow Instructions
${propPlate.workflowAdvice}
`;
      handleCopy(text, 'full-packet');
      return;
    }

    if (isLocView && locationPlate) {
      const detailSection = locationPlate.detailSurfacePrompt
        ? `\n## Surface Detail Texture Plate\n${locationPlate.detailSurfacePrompt}\n`
        : '';
      const lightingSection = (locationPlate.lightingVariants || [])
        .map((lv) => `\n## Lighting Variant: ${lv.lighting}\n${lv.prompt}`)
        .join('\n');
      const text = `# Empty Environment Master Plate: ${locationPlate.locationName}
Location Anchor Summary: ${locationPlate.locationSummary}

## Empty Set Master Plate (Zero Characters)
${locationPlate.emptySetPrompt}
${detailSection}${lightingSection}
## Environment Anchor Keywords
${locationPlate.lightingAndAnchorTags.join(', ')}

## Workflow Instructions
${locationPlate.workflowAdvice}
`;
      handleCopy(text, 'full-packet');
      return;
    }

    if (!packet) return;
    const stateSection = (packet.stateVariants || [])
      .map((sv) => `\n## Persistent Story State Variant: ${sv.condition}\n${sv.prompt}`)
      .join('\n');
    const text = `# Character Reference Packet: ${packet.characterName}
Identity Summary: ${packet.identitySummary}

## Angle 1: Front-Facing Portrait (Face & Expression Anchor)
${packet.frontPortraitPrompt}

## Angle 2: Three-Quarter Medium Angle (Hair, Jawline & Silhouette)
${packet.threeQuarterPrompt}

## Angle 3: Full-Body Action Stance (Wardrobe & Proportions)
${packet.fullBodyActionPrompt}
${stateSection}
## Video Model Consistency Keywords
${packet.videoModelAnchorTags.join(', ')}

## Continuity Instructions
${packet.midjourneyCrefAdvice}
`;
    handleCopy(text, 'full-packet');
  };

  const tabCount =
    (characters.length > 0 ? 1 : 0) +
    (locations.length > 0 ? 1 : 0) +
    (propEntries.length > 0 ? 1 : 0);

  return createPortal(
    <AnimatePresence>
      {modalActive && (
        <motion.div
          key="character-reference-modal-backdrop"
          id="character-reference-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reference-packet-title"
            initial={{ scale: 0.98, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.98, opacity: 0, y: 8 }}
            transition={{ type: 'spring', damping: 26, stiffness: 300 }}
            className="w-full max-w-3xl max-h-[90vh] bg-[#121210] border border-white/20 rounded-[4px] shadow-2xl flex flex-col overflow-hidden font-narrative text-[#F5F5F0] focus:outline-none"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 bg-[#161614] border-b border-white/10 shrink-0">
              <div className="flex items-center space-x-2.5">
                {isPropView ? (
                  <Package size={18} className="text-emerald-300 shrink-0" />
                ) : isLocView ? (
                  <MapPin size={18} className="text-amber-300 shrink-0" />
                ) : (
                  <User size={18} className="text-white shrink-0" />
                )}
                <div>
                  <h3 id="reference-packet-title" className="font-display text-sm sm:text-base font-medium text-white">
                    {isPropView
                      ? 'Prop Reference Plates'
                      : isLocView
                        ? 'Location Reference Plates'
                        : 'Character Reference Plates'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-[#9C9C96] hover:text-white hover:bg-white/10 rounded-[3px] transition-colors cursor-pointer"
                title="Close"
                aria-label="Close reference modal"
              >
                <X size={16} />
              </button>
            </div>

            {/* Section Switcher: Characters vs Locations vs Props */}
            {tabCount > 1 && (
              <div className="flex items-center gap-2 px-4 sm:px-6 py-2 bg-[#111110] border-b border-white/10 shrink-0 flex-wrap">
                {characters.length > 0 && (
                  <button
                    type="button"
                    id="ref-tab-characters"
                    onClick={() => setActiveSection('characters')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-display font-medium rounded-[3px] transition-colors cursor-pointer ${
                      !isLocView && !isPropView
                        ? 'bg-white text-black font-semibold'
                        : 'text-[#A0A09A] hover:text-white bg-[#181816] border border-white/10'
                    }`}
                  >
                    <User size={12} />
                    <span>Character Plates ({characters.length})</span>
                  </button>
                )}
                {locations.length > 0 && (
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
                    <span>Location Plates ({locations.length})</span>
                  </button>
                )}
                {propEntries.length > 0 && (
                  <button
                    type="button"
                    id="ref-tab-props"
                    onClick={() => setActiveSection('props')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-display font-medium rounded-[3px] transition-colors cursor-pointer ${
                      isPropView
                        ? 'bg-emerald-400 text-black font-semibold'
                        : 'text-[#A0A09A] hover:text-white bg-[#181816] border border-white/10'
                    }`}
                  >
                    <Package size={12} />
                    <span>Prop Plates ({propEntries.length})</span>
                  </button>
                )}
              </div>
            )}

            {/* Item Tab Selector */}
            {!isLocView && !isPropView && characters.length > 1 && (
              <div className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-[#0E0E0D] border-b border-white/5 overflow-x-auto shrink-0 scrollbar-hide">
                {characters.map(([name]) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSelectedCharName(name)}
                    className={`px-3 py-1 text-xs font-display font-medium rounded-[3px] transition-colors whitespace-nowrap cursor-pointer ${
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
              <div className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-[#0E0E0D] border-b border-white/5 overflow-x-auto shrink-0 scrollbar-hide">
                {locations.map(([name]) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setSelectedLocName(name)}
                    className={`px-3 py-1 text-xs font-display font-medium rounded-[3px] transition-colors whitespace-nowrap cursor-pointer ${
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

            {isPropView && propEntries.length > 1 && (
              <div className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-[#0E0E0D] border-b border-white/5 overflow-x-auto shrink-0 scrollbar-hide">
                {propEntries.map((prop) => (
                  <button
                    key={prop.name}
                    type="button"
                    onClick={() => setSelectedPropName(prop.name)}
                    className={`px-3 py-1 text-xs font-display font-medium rounded-[3px] transition-colors whitespace-nowrap cursor-pointer ${
                      activePropEntry?.name === prop.name
                        ? 'bg-emerald-400 text-black font-semibold'
                        : 'text-[#A0A09A] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {prop.name}
                  </button>
                ))}
              </div>
            )}

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5">
              {isPropView && propPlate ? (
                <>
                  <div className="p-3.5 bg-[#161614] border border-white/10 rounded-[3px] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-[#8C8C86] uppercase tracking-wider">
                        Prop Object Anchor Blueprint
                      </span>
                      <span className="font-editorial-meta text-[10px] text-emerald-300">
                        {propPlate.propName}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#E6E6E1] leading-relaxed">
                      {propPlate.propSummary}
                    </p>
                  </div>

                  <div className="bg-[#161614] border border-emerald-700/40 rounded-[3px] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-emerald-300 font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <Package size={12} className="text-emerald-300" />
                        <span>Isolated Prop Studio Plate</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(propPlate.isolatedPlatePrompt, 'prop-isolated')}
                        className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
                      >
                        {copiedId === 'prop-isolated' ? (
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
                    <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                      {propPlate.isolatedPlatePrompt}
                    </p>
                  </div>

                  {propPlate.detailPlatePrompt && (
                    <div className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                          <Sparkles size={12} className="text-emerald-300" />
                          <span>Macro Prop Detail Plate</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(propPlate.detailPlatePrompt!, 'prop-detail')}
                          className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
                        >
                          {copiedId === 'prop-detail' ? (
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
                      <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                        {propPlate.detailPlatePrompt}
                      </p>
                    </div>
                  )}

                  {(propPlate.stateVariants || []).map((sv, idx) => {
                    const id = `prop-state-${idx}`;
                    return (
                      <div key={sv.state} className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-editorial-meta text-[10px] text-amber-300 font-medium uppercase tracking-wider">
                            State Variant: {sv.state}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(sv.prompt, id)}
                            className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
                          >
                            {copiedId === id ? (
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
                        <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                          {sv.prompt}
                        </p>
                      </div>
                    );
                  })}
                </>
              ) : isLocView && locationPlate ? (
                <>
                  <div className="p-3.5 bg-[#161614] border border-white/10 rounded-[3px] space-y-1.5">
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
                    {locationPlate.fixedElements && locationPlate.fixedElements.length > 0 && (
                      <p className="text-[11px] font-mono text-[#A8A8A2]">
                        Fixed Elements: {locationPlate.fixedElements.join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="bg-[#161614] border border-amber-700/40 rounded-[3px] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-amber-300 font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <MapPin size={12} className="text-amber-300" />
                        <span>Empty Set Master Plate (Zero Characters)</span>
                      </span>
                      <button
                        type="button"
                        id="copy-location-master-plate-btn"
                        onClick={() => handleCopy(locationPlate.emptySetPrompt, 'location-empty-plate')}
                        className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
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
                    <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                      {locationPlate.emptySetPrompt}
                    </p>
                  </div>

                  {locationPlate.detailSurfacePrompt && (
                    <div className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                          <Layers size={12} className="text-amber-300" />
                          <span>Surface Texture Detail Plate</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(locationPlate.detailSurfacePrompt!, 'loc-detail-surface')}
                          className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
                        >
                          {copiedId === 'loc-detail-surface' ? (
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
                      <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                        {locationPlate.detailSurfacePrompt}
                      </p>
                    </div>
                  )}

                  {(locationPlate.lightingVariants || []).map((lv, idx) => {
                    const id = `loc-lighting-${idx}`;
                    return (
                      <div key={lv.lighting} className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-editorial-meta text-[10px] text-amber-200 font-medium uppercase tracking-wider flex items-center gap-1.5">
                            <Sun size={12} className="text-amber-300" />
                            <span>Lighting Variant: {lv.lighting}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(lv.prompt, id)}
                            className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
                          >
                            {copiedId === id ? (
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
                        <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                          {lv.prompt}
                        </p>
                      </div>
                    );
                  })}
                </>
              ) : packet ? (
                <>
                  {/* Identity Summary Card */}
                  <div className="p-3.5 bg-[#161614] border border-white/10 rounded-[3px] space-y-1.5">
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
                    {packet.signatureFeatures && packet.signatureFeatures.length > 0 && (
                      <p className="text-[11px] font-mono text-amber-200/90">
                        Signatures: {packet.signatureFeatures.join(', ')}
                      </p>
                    )}
                  </div>

                  {/* Reference Angle 1 */}
                  <div className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <Sparkles size={12} className="text-white" />
                        <span>Angle 1: Front-Facing Portrait (Face Reference)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(packet.frontPortraitPrompt, 'front-portrait')}
                        className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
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
                    <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                      {packet.frontPortraitPrompt}
                    </p>
                  </div>

                  {/* Reference Angle 2 */}
                  <div className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <Layers size={12} className="text-white" />
                        <span>Angle 2: Three-Quarter Profile (Silhouette &amp; Hair)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(packet.threeQuarterPrompt, 'three-quarter')}
                        className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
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
                    <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                      {packet.threeQuarterPrompt}
                    </p>
                  </div>

                  {/* Reference Angle 3 */}
                  <div className="bg-[#161614] border border-white/10 rounded-[3px] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-editorial-meta text-[10px] text-white font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <BookOpen size={12} className="text-white" />
                        <span>Angle 3: Full-Body Standing (Wardrobe &amp; Proportions)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(packet.fullBodyActionPrompt, 'full-body')}
                        className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer"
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
                    <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                      {packet.fullBodyActionPrompt}
                    </p>
                  </div>

                  {/* Persistent Story State Variants */}
                  {(packet.stateVariants || []).map((sv, idx) => {
                    const id = `char-state-${idx}`;
                    return (
                      <div key={sv.condition} className="bg-[#161614] border border-amber-700/35 rounded-[3px] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-editorial-meta text-[10px] text-amber-300 font-medium uppercase tracking-wider">
                            Persistent State Plate: {sv.condition}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(sv.prompt, id)}
                            className="inline-flex items-center text-[10px] font-editorial-meta px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] transition-colors cursor-pointer shrink-0"
                          >
                            {copiedId === id ? (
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
                        <p className="p-2.5 bg-[#0A0A09] border border-white/5 rounded-[3px] font-mono text-xs text-[#D8D8D2] leading-relaxed select-all">
                          {sv.prompt}
                        </p>
                      </div>
                    );
                  })}
                </>
              ) : null}
            </div>

            {/* Modal Footer */}
            <div className="px-4 sm:px-6 py-3 bg-[#161614] border-t border-white/10 flex items-center justify-between shrink-0">
              <span className="text-[10px] font-editorial-meta text-[#8C8C86]">
                {isPropView
                  ? `${1 + (propPlate?.detailPlatePrompt ? 1 : 0) + (propPlate?.stateVariants?.length || 0)} PROP PLATE(S) PREPARED`
                  : isLocView
                    ? `${1 + (locationPlate?.detailSurfacePrompt ? 1 : 0) + (locationPlate?.lightingVariants?.length || 0)} ENVIRONMENT PLATE(S) PREPARED`
                    : `${3 + (packet?.stateVariants?.length || 0)} CHARACTER PLATE(S) PREPARED`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyFullPacket}
                  className="px-3.5 py-1.5 bg-white text-black hover:bg-neutral-200 text-xs font-display font-medium rounded-[3px] transition-colors shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'full-packet' ? (
                    <>
                      <Check size={12} className="text-black" />
                      <span>Full Packet Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} className="text-black" />
                      <span>{isLocView || isPropView ? 'Copy Plate Packet' : 'Copy Full Packet'}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 bg-[#222220] hover:bg-[#2d2d2a] text-[#E6E6E1] text-xs font-display rounded-[3px] transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
