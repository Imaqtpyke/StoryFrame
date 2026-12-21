import { useState, useRef, useEffect, useMemo, ReactNode } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown, Check, Search } from 'lucide-react';

export interface DropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  badgeColor?: 'default' | 'emerald' | 'amber' | 'blue';
  icon?: ReactNode;
}

interface CustomDropdownProps {
  id: string;
  label: string;
  options: DropdownOption[];
  selectedValue: string;
  onSelect: (value: string) => void;
  disabled?: boolean;
  headerBadge?: string;
}

export default function CustomDropdown({
  id,
  label,
  options,
  selectedValue,
  onSelect,
  disabled = false,
  headerBadge,
}: CustomDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [filterQuery, setFilterQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const showFilter = options.length >= 6;

  const filteredOptions = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!showFilter || !q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel && opt.sublabel.toLowerCase().includes(q)) ||
        (opt.badge && opt.badge.toLowerCase().includes(q))
    );
  }, [options, filterQuery, showFilter]);

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === selectedValue)
  );
  const selectedOption = options.find((opt) => opt.value === selectedValue) || options[0];

  const openMenu = (targetIndex = selectedIndex) => {
    setFilterQuery('');
    setIsOpen(true);
    setFocusedIndex(
      options.length > 0 ? Math.min(Math.max(targetIndex, 0), options.length - 1) : -1
    );
    if (showFilter) {
      window.requestAnimationFrame(() => {
        filterInputRef.current?.focus({ preventScroll: true });
      });
    }
  };

  const closeMenu = (restoreFocus = false) => {
    setIsOpen(false);
    setFocusedIndex(-1);
    setFilterQuery('');
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        buttonRef.current?.focus({ preventScroll: true });
      });
    }
  };

  useEffect(() => {
    if (!isOpen || focusedIndex < 0 || showFilter) return;
    const frame = window.requestAnimationFrame(() => {
      const targetOption = optionRefs.current[focusedIndex];
      if (targetOption) {
        targetOption.focus({ preventScroll: true });
        targetOption.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, focusedIndex, showFilter]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeMenu(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openMenu(isOpen ? (focusedIndex + 1) % options.length : selectedIndex);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(isOpen ? (focusedIndex <= 0 ? options.length - 1 : focusedIndex - 1) : selectedIndex);
    } else if (event.key === 'Home' && isOpen) {
      event.preventDefault();
      setFocusedIndex(0);
    } else if (event.key === 'End' && isOpen) {
      event.preventDefault();
      setFocusedIndex(options.length - 1);
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleListboxKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredOptions.length === 0) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu(true);
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setFocusedIndex((prev) => (prev + 1) % filteredOptions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setFocusedIndex((prev) => (prev <= 0 ? filteredOptions.length - 1 : prev - 1));
    } else if (event.key === 'Enter' && showFilter && focusedIndex >= 0 && filteredOptions[focusedIndex]) {
      event.preventDefault();
      onSelect(filteredOptions[focusedIndex].value);
      closeMenu(true);
    } else if (event.key === 'Home' && !showFilter) {
      event.preventDefault();
      setFocusedIndex(0);
    } else if (event.key === 'End' && !showFilter) {
      event.preventDefault();
      setFocusedIndex(filteredOptions.length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'Tab') {
      closeMenu(false);
    }
  };

  const getBadgeClass = (color?: string) => {
    switch (color) {
      case 'emerald':
        return 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/30';
      case 'amber':
        return 'bg-amber-950/60 text-amber-300 border border-amber-500/30';
      case 'blue':
        return 'bg-blue-950/60 text-blue-300 border border-blue-500/30';
      default:
        return 'bg-white/10 text-[#EDEDE8] border border-white/15';
    }
  };

  const activeDescendantId =
    isOpen && focusedIndex >= 0 && filteredOptions[focusedIndex]
      ? `dropdown-item-${id}-${filteredOptions[focusedIndex].value}`
      : undefined;

  return (
    <div className="relative w-full min-w-0 font-narrative" ref={containerRef} id={`dropdown-container-${id}`}>
      <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5 min-w-0">
        <label
          htmlFor={`dropdown-btn-${id}`}
          className="block font-display text-xs font-medium text-[#C4C4BE] whitespace-nowrap truncate"
        >
          {label}
        </label>
        {headerBadge && (
          <span className="font-display text-[11px] text-emerald-400">
            {headerBadge}
          </span>
        )}
      </div>

      <button
        ref={buttonRef}
        type="button"
        id={`dropdown-btn-${id}`}
        disabled={disabled}
        onClick={() => (isOpen ? closeMenu(false) : openMenu(selectedIndex))}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? `dropdown-listbox-${id}` : undefined}
        className={`w-full flex items-center justify-between px-3 sm:px-4 py-2.5 min-h-[46px] bg-[#0E0E0D] hover:bg-[#151513] text-[#F5F5F0] border transition-colors text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[3px] disabled:opacity-50 text-xs sm:text-sm font-narrative cursor-pointer ${
          isOpen ? 'border-white bg-[#161614]' : 'border-white/15 hover:border-white/30'
        }`}
      >
        <div className="flex items-center space-x-2.5 truncate min-w-0 pr-1">
          {selectedOption?.icon && (
            <span className="shrink-0 text-white/80">{selectedOption.icon}</span>
          )}
          <span className="truncate font-medium font-narrative text-[#F5F5F0]">
            {selectedOption ? selectedOption.label : 'Select an option'}
          </span>
          {selectedOption?.badge && (
            <span
              className={`shrink-0 text-[10px] font-display font-medium px-1.5 py-0.5 rounded-[2px] ${getBadgeClass(
                selectedOption.badgeColor
              )}`}
            >
              {selectedOption.badge}
            </span>
          )}
          {selectedOption?.sublabel && (
            <span className="ml-1 text-xs text-[#9C9C96] hidden md:inline">
              ({selectedOption.sublabel})
            </span>
          )}
        </div>
        <ChevronDown
          size={14}
          className={`ml-1.5 sm:ml-2 text-[#9C9C96] transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-white' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-[#121211] border border-white/20 shadow-2xl rounded-[3px] overflow-hidden font-narrative"
            role="listbox"
            id={`dropdown-listbox-${id}`}
            aria-activedescendant={activeDescendantId}
            onKeyDown={handleListboxKeyDown}
          >
            {showFilter && (
              <div className="p-2 border-b border-white/10 bg-[#0E0E0D]">
                <div className="relative flex items-center">
                  <Search size={13} className="absolute left-2.5 text-[#8E8E88] pointer-events-none" />
                  <input
                    ref={filterInputRef}
                    type="text"
                    value={filterQuery}
                    onChange={(e) => {
                      setFilterQuery(e.target.value);
                      setFocusedIndex(0);
                    }}
                    placeholder="Filter options..."
                    aria-label={`Filter ${label}`}
                    className="w-full pl-8 pr-2.5 py-1.5 bg-[#161614] text-[#F5F5F0] placeholder:text-[#787872] border border-white/15 focus:border-white rounded-[3px] text-xs focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="py-1.5 max-h-72 overflow-y-auto">
              {filteredOptions.length === 0 ? (
                <div className="px-4 py-3 text-xs text-[#8E8E88]">
                  No matching options.
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === selectedValue;
                  const isFocused = idx === focusedIndex;
                  return (
                    <button
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      key={opt.value}
                      id={`dropdown-item-${id}-${opt.value}`}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setFocusedIndex(idx)}
                      onClick={() => {
                        onSelect(opt.value);
                        closeMenu(true);
                      }}
                      className={`w-full flex items-start justify-between px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm text-left transition-colors focus:outline-none cursor-pointer ${
                        isSelected
                          ? 'bg-[#1F1F1C] text-white'
                          : isFocused
                            ? 'bg-[#1A1A18] text-white'
                            : 'text-[#D4D4D0] hover:bg-[#1A1A18] hover:text-white'
                      } ${isFocused ? 'ring-1 ring-inset ring-white/35' : ''}`}
                    >
                      <div className="flex items-start space-x-2.5 min-w-0 pr-2">
                        {opt.icon && (
                          <span className="shrink-0 mt-0.5 text-white/80">{opt.icon}</span>
                        )}
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center space-x-2 flex-wrap">
                            <span className={`font-narrative ${isSelected ? 'font-semibold text-white' : 'font-medium'}`}>
                              {opt.label}
                            </span>
                            {opt.badge && (
                              <span
                                className={`text-[10px] font-display font-medium px-1.5 py-0.5 rounded-[2px] shrink-0 ${getBadgeClass(
                                  opt.badgeColor
                                )}`}
                              >
                                {opt.badge}
                              </span>
                            )}
                            {opt.sublabel && (
                              <span className="text-xs text-[#8E8E88]">
                                ({opt.sublabel})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      {isSelected && (
                        <span className="shrink-0 text-white mt-1 ml-2">
                          <Check size={14} className="stroke-[2.5]" />
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
