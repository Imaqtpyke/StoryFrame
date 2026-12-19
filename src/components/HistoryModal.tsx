import { useEffect, useState, useMemo, useRef, ChangeEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { HistoryItem } from '../types';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';
import {
  buildWorkspaceBackup,
  getStorageEngineLabel,
} from '../services/workspaceStorage';
import {
  ALLOWED_STORYFRAME_EXPORT_EXTENSIONS,
  importAnyStoryFrameFile,
} from '../services/universalImport';
import {
  X,
  History,
  Trash2,
  Film,
  Clock,
  ExternalLink,
  AlertTriangle,
  Search,
  Clapperboard,
  Image as ImageIcon,
  Download,
  Upload,
  CopyPlus,
  SlidersHorizontal,
} from 'lucide-react';

interface HistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: HistoryItem[];
  onSelectStory: (item: HistoryItem) => void;
  onCloneStory?: (item: HistoryItem) => void;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
}

type ModeFilter = 'all' | 'image' | 'video';
type FormatFilter = 'all' | 'short' | 'long';
type SortOrder = 'newest' | 'oldest' | 'most_beats';

export default function HistoryModal({
  isOpen,
  onClose,
  items,
  onSelectStory,
  onCloneStory,
  onDeleteItem,
  onClearAll,
}: HistoryModalProps) {
  const [isMobile, setIsMobile] = useState<boolean>(false);
  const [showClearConfirm, setShowClearConfirm] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [sortBy, setSortBy] = useState<SortOrder>('newest');
  const [backupFeedback, setBackupFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isImportingBackup, setIsImportingBackup] = useState<boolean>(false);
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState<boolean>(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const revokeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revokeUrlRef = useRef<string | null>(null);
  const storageEngine = getStorageEngineLabel();

  useDialogAccessibility({
    isOpen,
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    const checkScreen = () => {
      setIsMobile(window.innerWidth < 640);
    };
    checkScreen();
    window.addEventListener('resize', checkScreen);
    return () => {
      window.removeEventListener('resize', checkScreen);
      if (revokeTimerRef.current) {
        clearTimeout(revokeTimerRef.current);
      }
      if (revokeUrlRef.current) {
        URL.revokeObjectURL(revokeUrlRef.current);
        revokeUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setShowClearConfirm(false);
      setBackupFeedback(null);
      setIsMobileFiltersOpen(false);
    }
  }, [isOpen]);

  const handleExportWorkspaceBackup = () => {
    try {
      const payload = buildWorkspaceBackup();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const dateSlug = new Date().toISOString().slice(0, 10);
      anchor.href = url;
      anchor.download = `storyframe-backup-${dateSlug}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      if (revokeTimerRef.current) {
        clearTimeout(revokeTimerRef.current);
      }
      if (revokeUrlRef.current) {
        URL.revokeObjectURL(revokeUrlRef.current);
      }
      revokeUrlRef.current = url;
      revokeTimerRef.current = setTimeout(() => {
        revokeTimerRef.current = null;
        if (revokeUrlRef.current === url) {
          revokeUrlRef.current = null;
        }
        URL.revokeObjectURL(url);
      }, 1000);
      setBackupFeedback({
        type: 'success',
        message: `Exported ${payload.history.length} stories and ${payload.stylePresets.length} presets.`,
      });
    } catch {
      setBackupFeedback({
        type: 'error',
        message: 'Could not export workspace backup.',
      });
    }
  };

  const handleImportBackupChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsImportingBackup(true);
    setBackupFeedback(null);
    try {
      const text = await file.text();
      const outcome = await importAnyStoryFrameFile(file.name, text);
      setBackupFeedback({
        type: 'success',
        message: outcome.message,
      });
    } catch (err: unknown) {
      setBackupFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not import the selected file.',
      });
    } finally {
      setIsImportingBackup(false);
    }
  };

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      const itemMode = item.result.generationMode === 'video' || item.request.generationMode === 'video' ? 'video' : 'image';
      if (modeFilter !== 'all' && itemMode !== modeFilter) {
        return false;
      }
      const itemFormat = item.request.format === 'long' ? 'long' : 'short';
      if (formatFilter !== 'all' && itemFormat !== formatFilter) {
        return false;
      }
      if (!query) return true;
      return (
        item.storyTitle.toLowerCase().includes(query) ||
        (item.request.characterStyle || '').toLowerCase().includes(query) ||
        (item.request.platform || '').toLowerCase().includes(query)
      );
    });
    const sorted = [...list];
    if (sortBy === 'oldest') {
      sorted.sort((a, b) => a.timestamp - b.timestamp);
    } else if (sortBy === 'most_beats') {
      sorted.sort((a, b) => {
        const aBeats = a.result.scenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
        const bBeats = b.result.scenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
        return bBeats - aBeats || b.timestamp - a.timestamp;
      });
    } else {
      sorted.sort((a, b) => b.timestamp - a.timestamp);
    }
    return sorted;
  }, [items, searchQuery, modeFilter, formatFilter, sortBy]);

  const formatDate = (timestamp: number) => {
    try {
      const now = Date.now();
      const diffMinutes = Math.floor((now - timestamp) / 60000);
      if (diffMinutes < 1) return 'Just now';
      if (diffMinutes < 60) return `${diffMinutes}m ago`;
      const diffHours = Math.floor(diffMinutes / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays < 7) return `${diffDays}d ago`;

      const date = new Date(timestamp);
      return date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
      });
    } catch {
      return 'Recently';
    }
  };

  const activeFilterCount =
    (modeFilter !== 'all' ? 1 : 0) + (formatFilter !== 'all' ? 1 : 0) + (sortBy !== 'newest' ? 1 : 0);

  const hasActiveFilters = searchQuery.trim() !== '' || activeFilterCount > 0;

  const resetHistoryFilters = () => {
    setSearchQuery('');
    setModeFilter('all');
    setFormatFilter('all');
    setSortBy('newest');
  };

  const renderFilterControlsBody = () => (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex p-0.5 bg-[#0C0C0B] border border-white/15 rounded-[3px] shrink-0">
          {(['all', 'image', 'video'] as ModeFilter[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setModeFilter(mode)}
              className={`px-2.5 min-h-[40px] sm:min-h-0 sm:py-1 text-xs font-display text-center rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                modeFilter === mode
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#9C9C96] hover:text-white'
              }`}
            >
              {mode === 'all' ? 'All' : mode === 'image' ? 'Image' : 'Video'}
            </button>
          ))}
        </div>

        <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex p-0.5 bg-[#0C0C0B] border border-white/15 rounded-[3px] shrink-0">
          {(['all', 'short', 'long'] as FormatFilter[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => setFormatFilter(fmt)}
              className={`px-2.5 min-h-[40px] sm:min-h-0 sm:py-1 text-xs font-display text-center rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                formatFilter === fmt
                  ? 'bg-white text-black font-semibold'
                  : 'text-[#9C9C96] hover:text-white'
              }`}
            >
              {fmt === 'all' ? 'Any Ratio' : fmt === 'short' ? '9:16' : '16:9'}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 w-full sm:w-auto">
        {hasActiveFilters && (
          <button
            type="button"
            id="history-reset-filters-inline"
            onClick={resetHistoryFilters}
            className="px-3 min-h-[40px] sm:min-h-0 sm:py-1.5 text-xs font-display text-[#C4C4BE] hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Reset
          </button>
        )}
        <select
          aria-label="Sort history breakdowns"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortOrder)}
          className="flex-1 sm:flex-initial px-2.5 min-h-[40px] sm:min-h-0 sm:py-1.5 bg-[#0C0C0B] border border-white/15 focus:border-white rounded-[3px] text-xs font-display text-[#E5E5DF] focus:outline-none cursor-pointer"
        >
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="most_beats">Most Beats</option>
        </select>
      </div>
    </div>
  );

  const renderFilterBar = () => (
    <div className="px-3.5 py-2.5 sm:px-6 sm:py-3.5 border-b border-white/10 bg-[#141412] space-y-2.5 sm:space-y-3 shrink-0">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7D7D76]" />
          <input
            type="text"
            id="history-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search titles, styles, or platforms..."
            className="w-full min-h-[44px] sm:min-h-0 pl-9 pr-8 py-2 bg-[#0C0C0B] border border-white/15 focus:border-white rounded-[3px] text-xs sm:text-sm text-white placeholder:text-[#666660] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C8C86] hover:text-white cursor-pointer p-1"
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {isMobile && (
          <button
            type="button"
            id="history-mobile-filters-toggle"
            onClick={() => setIsMobileFiltersOpen((prev) => !prev)}
            aria-expanded={isMobileFiltersOpen}
            className={`min-h-[44px] px-3 rounded-[3px] border text-xs font-display inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isMobileFiltersOpen || activeFilterCount > 0
                ? 'bg-white text-black border-white font-semibold'
                : 'bg-[#0C0C0B] text-[#E5E5DF] border-white/15 hover:border-white/30'
            }`}
          >
            <SlidersHorizontal size={13} />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="font-mono tabular-nums text-[11px]">({activeFilterCount})</span>
            )}
          </button>
        )}
      </div>

      {(!isMobile || isMobileFiltersOpen) && (
        <div className={isMobile ? 'pt-0.5' : ''}>{renderFilterControlsBody()}</div>
      )}
    </div>
  );

  const renderClearConfirmBanner = () =>
    showClearConfirm && (
      <div className="px-4 sm:px-6 py-2.5 bg-red-950/40 border-b border-red-500/20 text-xs text-red-200 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {!isMobile && <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />}
          <span>
            {isMobile
              ? `Clear all ${items.length} saved stories?`
              : `Delete all ${items.length} saved story breakdowns from local browser storage?`}
          </span>
        </div>
        <div className="flex space-x-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClearAll();
              setShowClearConfirm(false);
            }}
            className="px-2.5 sm:px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-xs font-display font-medium rounded-[3px] transition-colors cursor-pointer"
          >
            {isMobile ? 'Yes, Clear' : 'Confirm Delete'}
          </button>
          <button
            type="button"
            onClick={() => setShowClearConfirm(false)}
            className="px-2.5 sm:px-3 py-1 bg-white/10 hover:bg-white/20 text-white text-xs font-display rounded-[3px] transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    );

  const renderHistoryList = () => (
    <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-3 sm:space-y-3.5">
      {items.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center text-center px-4">
          <div className="w-12 h-12 rounded-[3px] bg-white/5 border border-white/10 flex items-center justify-center mb-3.5">
            <History className="w-6 h-6 text-[#7D7D76]" />
          </div>
          <h3 className="text-sm sm:text-base font-medium text-white font-display">
            No Saved Breakdowns
          </h3>
          <p className="text-xs sm:text-sm text-[#8C8C86] mt-1.5 max-w-sm font-narrative">
            Generated storyboards are saved here automatically.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="py-12 sm:py-14 flex flex-col items-center justify-center text-center space-y-3">
          <p className="text-sm font-display text-white">No breakdowns match your search or filter</p>
          <button
            type="button"
            onClick={resetHistoryFilters}
            className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-display rounded-[3px] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        filteredItems.map((item) => {
          const totalBeats = item.result.scenes.reduce(
            (acc, scene) => acc + (scene.beats?.length || 0),
            0
          );
          const isItemVideo =
            item.result.generationMode === 'video' || item.request.generationMode === 'video';
          return (
            <div
              key={item.id}
              className="p-3 sm:p-4 rounded-[3px] bg-[#181816] border border-white/10 hover:border-white/25 hover:bg-[#1B1B19] transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 text-left"
            >
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[11px] sm:text-xs font-mono text-[#8C8C86] flex-wrap">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#7D7D76]" />
                        {formatDate(item.timestamp)}
                      </span>
                      <span className="text-white/20">·</span>
                      <span className="text-white/75">
                        {item.request.format === 'short' ? '9:16' : '16:9'} ·{' '}
                        {item.request.platform || 'General'}
                      </span>
                    </div>

                    <h3 className="text-sm sm:text-base font-medium text-white font-display line-clamp-2 leading-snug">
                      {item.storyTitle}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteItem(item.id);
                    }}
                    className="md:hidden p-1.5 text-[#7D7D76] hover:text-red-400 hover:bg-white/5 rounded-[3px] transition-colors cursor-pointer shrink-0"
                    title="Delete this breakdown"
                    aria-label="Delete saved breakdown"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#9C9C96] pt-0.5">
                  <span
                    className={`stamp-chip text-[9px] sm:text-[10px] inline-flex items-center gap-1 ${
                      isItemVideo
                        ? 'bg-amber-950/60 text-amber-300 border-amber-700/60'
                        : 'bg-[#121211] border-white/15'
                    }`}
                  >
                    {isItemVideo ? (
                      <Clapperboard className="w-3 h-3" />
                    ) : (
                      <ImageIcon className="w-3 h-3" />
                    )}
                    <span>{isItemVideo ? 'Video' : 'Image'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums text-[#C4C4BE]">
                    <Film className="w-3 h-3 text-[#8C8C86]" />
                    {item.result.scenes.length}S · {totalBeats}B
                    {item.result.totalDurationSeconds > 0
                      ? ` · ~${item.result.totalDurationSeconds}s`
                      : ''}
                  </span>
                  {item.request.characterStyle && (
                    <span className="text-xs text-[#8C8C86] truncate max-w-xs font-narrative italic">
                      {item.request.characterStyle}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 md:self-center shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onSelectStory(item);
                    onClose();
                  }}
                  className="flex-1 md:flex-initial py-2 px-3 sm:px-3.5 bg-white text-black hover:bg-[#E5E5E0] text-xs font-semibold font-display rounded-[3px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>Load Breakdown</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
                {onCloneStory && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloneStory(item);
                      onClose();
                    }}
                    className="py-2 px-2.5 sm:px-3 bg-[#22221F] hover:bg-[#2C2C28] text-[#E6E6E0] hover:text-white border border-white/15 text-xs font-display rounded-[3px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Clone story and settings to editor for a fresh generation"
                  >
                    <CopyPlus className="w-3.5 h-3.5" />
                    <span>Clone</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteItem(item.id)}
                  className="hidden md:inline-flex p-2 text-[#7D7D76] hover:text-red-400 hover:bg-white/5 rounded-[3px] transition-colors cursor-pointer"
                  title="Delete this record"
                  aria-label="Delete saved breakdown"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  const renderBackupFeedback = () =>
    backupFeedback && (
      <div
        className={`px-4 sm:px-6 py-2 border-t text-xs font-narrative shrink-0 ${
          backupFeedback.type === 'success'
            ? 'bg-emerald-950/40 border-emerald-500/20 text-emerald-200'
            : 'bg-red-950/40 border-red-500/20 text-red-200'
        }`}
      >
        {backupFeedback.message}
      </div>
    );

  const renderFooter = () => (
    <div className="p-3 sm:px-6 sm:py-3.5 border-t border-white/10 bg-[#161614] flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-3 text-xs shrink-0">
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-2 order-1 sm:order-2">
          <button
            type="button"
            id="export-workspace-backup-btn"
            onClick={handleExportWorkspaceBackup}
            className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 py-1.5 sm:py-1 px-2.5 bg-white/10 hover:bg-white/15 text-white text-xs font-display rounded-[3px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            title="Export all saved stories and style presets"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Backup</span>
          </button>
          <button
            type="button"
            id="import-workspace-backup-btn"
            disabled={isImportingBackup}
            onClick={() => backupFileInputRef.current?.click()}
            className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-0 py-1.5 sm:py-1 px-2.5 bg-white/10 hover:bg-white/15 text-white text-xs font-display rounded-[3px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="Import a saved backup or exported StoryFrame storyboard"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isImportingBackup ? 'Importing...' : 'Import'}</span>
          </button>
        </div>

        <div className="flex items-center justify-between sm:justify-start gap-2 order-2 sm:order-1 pt-1 sm:pt-0">
          <span className="text-xs text-[#8C8C86] font-mono tabular-nums">
            {items.length > 0
              ? `Showing ${filteredItems.length} of ${items.length} (${storageEngine})`
              : `Storage: ${storageEngine}`}
          </span>
          {items.length > 0 && isMobile && (
            <button
              type="button"
              id="clear-all-history-mobile"
              onClick={() => setShowClearConfirm(true)}
              className="text-xs text-red-400 hover:text-red-300 font-display flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && !isMobile && (
        <button
          type="button"
          id="clear-all-history-desktop"
          onClick={() => setShowClearConfirm(true)}
          className="text-xs text-red-400 hover:text-red-300 font-display flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear All History</span>
        </button>
      )}
    </div>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <div key="history-modal-root" className="fixed inset-0 z-50 flex items-center justify-center">
          <input
            ref={backupFileInputRef}
            type="file"
            accept={ALLOWED_STORYFRAME_EXPORT_EXTENSIONS.join(',')}
            onChange={handleImportBackupChange}
            className="hidden"
            aria-hidden="true"
          />
          <motion.div
            id="history-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm"
            aria-hidden="true"
          />

          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            id={isMobile ? 'history-drawer-mobile' : 'history-modal-desktop'}
            initial={isMobile ? { x: '100%' } : { scale: 0.98, opacity: 0, y: 8 }}
            animate={isMobile ? { x: 0 } : { scale: 1, opacity: 1, y: 0 }}
            exit={isMobile ? { x: '100%' } : { scale: 0.98, opacity: 0, y: 8 }}
            transition={
              isMobile
                ? { type: 'spring', damping: 28, stiffness: 280 }
                : { type: 'spring', damping: 25, stiffness: 300 }
            }
            className={
              isMobile
                ? 'fixed inset-y-0 right-0 w-[92vw] max-w-[380px] h-full bg-[#111110] border-l border-white/15 flex flex-col z-50 shadow-2xl text-[#F5F5F0] focus:outline-none'
                : 'relative w-full max-w-3xl max-h-[85vh] bg-[#121210] border border-white/15 rounded-[4px] shadow-2xl flex flex-col z-50 overflow-hidden text-[#F5F5F0] mx-4 focus:outline-none'
            }
            role="dialog"
            aria-modal="true"
            aria-labelledby={isMobile ? 'history-heading' : 'history-heading-desktop'}
          >
            {/* Header */}
            <div className="p-4 sm:px-6 sm:py-4 border-b border-white/10 flex items-center justify-between bg-[#161614] shrink-0">
              <div className="flex items-center space-x-2 sm:space-x-3">
                <div className="hidden sm:flex w-8 h-8 rounded-[3px] bg-white/10 border border-white/15 items-center justify-center">
                  <History className="w-4 h-4 text-white" />
                </div>
                <History className="w-4 h-4 text-white sm:hidden" />
                <div>
                  <h2
                    id={isMobile ? 'history-heading' : 'history-heading-desktop'}
                    className="text-sm sm:text-base font-medium font-display tracking-tight text-white flex items-center gap-2"
                  >
                    <span>Story History</span>
                    {items.length > 0 && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-white/10 sm:bg-white text-white sm:text-black sm:font-bold rounded-[2px] leading-none">
                        {items.length}
                      </span>
                    )}
                  </h2>
                  <p className="hidden sm:block text-xs text-[#8C8C86] font-narrative">
                    Stored locally in {storageEngine}
                  </p>
                </div>
              </div>
              <button
                type="button"
                id={isMobile ? 'close-history-drawer-mobile' : 'close-history-modal-desktop'}
                onClick={onClose}
                className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#8C8C86] hover:text-white hover:bg-white/10 transition-colors focus:outline-none cursor-pointer"
                aria-label="Close history"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {items.length > 0 && renderFilterBar()}
            {renderClearConfirmBanner()}
            {renderHistoryList()}
            {renderBackupFeedback()}
            {renderFooter()}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
