import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Film, CheckCircle, Clock, Copy, Check, Sparkles, AlertCircle } from 'lucide-react';
import { SeriesEpisode } from '../services/scriptParser';
import { copyTextToClipboard } from '../utils/clipboard';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';

interface SeriesRoadmapModalProps {
  isOpen: boolean;
  onClose: () => void;
  seriesTitle?: string;
  roadmap?: SeriesEpisode[];
  onSelectEpisodeForGeneration?: (episode: SeriesEpisode) => void;
  onSaveContinuity?: () => void;
  isSaved?: boolean;
}

export default function SeriesRoadmapModal({
  isOpen,
  onClose,
  seriesTitle = 'Series Continuity Roadmap',
  roadmap = [],
  onSelectEpisodeForGeneration,
  onSaveContinuity,
  isSaved = false,
}: SeriesRoadmapModalProps) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogAccessibility({
    isOpen,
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

  const episodes: SeriesEpisode[] = roadmap;

  const handleCopyEpisode = async (index: number, text: string) => {
    const copied = await copyTextToClipboard(text);
    if (!copied) return;
    setCopiedIndex(index);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedIndex(null);
      copyTimerRef.current = null;
    }, 2000);
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="series-roadmap-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ scale: 0.98, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.98, opacity: 0, y: 8 }}
            transition={{ type: 'spring', damping: 26, stiffness: 300 }}
            className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-[#121210] border border-white/20 rounded-[4px] shadow-2xl overflow-hidden text-[#F5F5F0] focus:outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby="series-roadmap-title"
          >
            {/* Header */}
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-white/10 bg-[#161614] shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/5 border border-white/10 rounded-[3px] text-white">
                  <Film className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="series-roadmap-title" className="text-base sm:text-lg font-display font-medium text-white tracking-tight">
                    Series Continuity: {episodes.length} {episodes.length === 1 ? 'Episode' : 'Episodes'}
                  </h2>
                  <p className="text-xs text-[#8C8C86] font-narrative">
                    {seriesTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-[#8C8C86] hover:text-white hover:bg-white/10 rounded-[3px] transition-colors cursor-pointer"
                aria-label="Close series roadmap"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 font-narrative">
              {/* Continuity Anchor */}
              <div className="p-3.5 bg-[#161614] border border-white/10 rounded-[3px] space-y-1">
                <div className="flex items-center gap-2 text-xs font-display font-semibold text-[#D6D6CE]">
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#8C8C86]" />
                  <span>Continuity Anchor</span>
                </div>
                <p className="text-xs text-[#A0A09A] leading-relaxed">
                  Style locks, character sheets, and recurring locations carry forward across drafted episodes.
                </p>
              </div>

              {/* Episode List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-display font-semibold uppercase tracking-wider text-[#7A7A74]">
                    {episodes.length}-Episode Production Arc
                  </span>
                </div>

                {episodes.length === 0 ? (
                  <div className="p-4 rounded-[3px] border border-white/10 bg-[#161614] text-xs text-[#8C8C86]">
                    No multi-episode roadmap entries were supplied with this script. Save continuity to carry your Style Profile and Character Sheet into future drafts.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {episodes.map((ep, idx) => {
                      const isCompleted = ep.status === 'completed';
                      return (
                        <div
                          key={ep.episodeNumber}
                          className={`p-3.5 rounded-[3px] border transition-colors ${
                            isCompleted
                              ? 'bg-white/[0.04] border-white/25'
                              : 'bg-[#161614] border-white/10 hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-display font-semibold text-white">
                                  {ep.title}
                                </span>
                                {isCompleted ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                                    <CheckCircle className="w-3 h-3" />
                                    Active Storyboard
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#7A7A74]">
                                    <Clock className="w-3 h-3" />
                                    Planned
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#9C9C96] leading-relaxed">
                                {ep.description}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleCopyEpisode(idx, `${ep.title}\n${ep.description}`)}
                                className="p-1.5 text-[#8C8C86] hover:text-white hover:bg-white/5 rounded-[3px] transition-colors cursor-pointer"
                                title="Copy episode outline"
                                aria-label={`Copy ${ep.title} outline`}
                              >
                                {copiedIndex === idx ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>

                              {onSelectEpisodeForGeneration && !isCompleted && (
                                <button
                                  type="button"
                                  onClick={() => onSelectEpisodeForGeneration(ep)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-display font-medium text-black bg-white hover:bg-[#EAEAE5] rounded-[3px] transition-colors cursor-pointer"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>Draft Episode</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-white/10 bg-[#161614] flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                {isSaved ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-display font-medium">
                    <CheckCircle className="w-4 h-4" />
                    <span>Continuity Saved &amp; Locked in Storage</span>
                  </span>
                ) : (
                  <span className="text-xs text-[#7A7A74]">
                    Character Sheet &amp; Style Profile will persist across future episode generations.
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {onSaveContinuity && (
                  <button
                    type="button"
                    onClick={onSaveContinuity}
                    className="px-3 py-1.5 text-xs font-display font-medium text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-[3px] transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isSaved ? 'Re-Save Continuity' : 'Approve & Save Continuity'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-1.5 text-xs font-display font-medium text-white bg-[#222220] hover:bg-[#2d2d2a] border border-white/15 rounded-[3px] transition-colors cursor-pointer"
                >
                  Close Roadmap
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
