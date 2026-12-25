import { ActivePage } from '../types';
import { ArrowRight, History as HistoryIcon } from 'lucide-react';

interface HeaderProps {
  activePage: ActivePage;
  onNavigate: (page: ActivePage) => void;
  onLogoClick?: () => void;
  onOpenStudio?: () => void;
  onOpenHistory: () => void;
  onOpenAssistant: () => void;
  historyCount?: number;
  isAssistantOpen?: boolean;
  isHistoryOpen?: boolean;
}

const PAGE_BREADCRUMB: Record<Exclude<ActivePage, 'generator' | 'landing'>, string> = {
  'video-studio': 'Video Studio',
  'ai-usage': 'AI Usage',
  'byok-security': 'BYOK Security',
  guide: 'Help & Guide',
  terms: 'Terms & Conditions',
  privacy: 'Privacy Policy',
};

export default function Header({
  activePage,
  onNavigate,
  onLogoClick,
  onOpenStudio,
  onOpenHistory,
  onOpenAssistant,
  historyCount = 0,
  isAssistantOpen = false,
  isHistoryOpen = false,
}: HeaderProps) {
  const isLanding = activePage === 'landing';
  const isStudio = activePage === 'generator';
  const activeBreadcrumb =
    activePage !== 'generator' && activePage !== 'landing'
      ? PAGE_BREADCRUMB[activePage]
      : null;

  const handleOpenStudio = () => {
    if (onOpenStudio) {
      onOpenStudio();
    } else {
      onNavigate('generator');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <header className="w-full border-b border-white/10 bg-[#0C0C0B]/95 backdrop-blur-sm sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center min-w-0 gap-2 shrink-0">
          <button
            type="button"
            id="logo-brand-button"
            onClick={() => (onLogoClick ? onLogoClick() : onNavigate('landing'))}
            aria-current={isLanding ? 'page' : undefined}
            className="flex items-center space-x-2.5 text-left group focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] min-h-[40px] py-1 px-1 -ml-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <div className="w-7 h-7 border border-white/80 flex items-center justify-center rounded-[2px] transition-colors duration-200 group-hover:bg-white group-hover:text-black">
              <span className="text-xs font-bold font-serif leading-none">S</span>
            </div>
            <span className="text-base sm:text-lg font-normal font-display tracking-tight text-white">
              StoryFrame
            </span>
          </button>
          {activeBreadcrumb && (
            <span className="hidden sm:inline-flex items-center gap-2 text-xs font-mono text-[#8E8E88] truncate">
              <span className="text-white/20" aria-hidden="true">/</span>
              <span className="truncate">{activeBreadcrumb}</span>
            </span>
          )}
        </div>

        {/* Zone 2: Landing Section & Guide Links (only on /) */}
        {isLanding && (
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 font-display text-sm text-[#C4C4BE]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="sf-nav-link py-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('modes')}
              className="sf-nav-link py-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
            >
              Modes
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('guide');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="sf-nav-link py-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
            >
              Help &amp; Guide
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('byok-security');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="sf-nav-link py-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
            >
              BYOK Security
            </button>
          </nav>
        )}

        {/* Zone 3: Context-Aware Action Controls */}
        {isStudio ? (
          <nav className="flex items-center gap-1 sm:gap-2 font-display text-xs sm:text-sm shrink-0">
            <button
              type="button"
              id="nav-assistant-btn"
              onClick={onOpenAssistant}
              aria-expanded={isAssistantOpen}
              aria-controls="assistant-drawer-panel"
              className={`min-h-[38px] inline-flex items-center px-2.5 sm:px-3 rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer whitespace-nowrap shrink-0 ${
                isAssistantOpen
                  ? 'text-white bg-white/10'
                  : 'text-[#C4C4BE] hover:text-white hover:bg-white/[0.05]'
              }`}
              title="Open AI Assistant"
            >
              <span className="sm:hidden">Assistant</span>
              <span className="hidden sm:inline">AI Assistant</span>
            </button>

            <button
              type="button"
              id="nav-history-btn"
              onClick={onOpenHistory}
              aria-expanded={isHistoryOpen}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-[3px] border transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer whitespace-nowrap shrink-0 ${
                isHistoryOpen
                  ? 'border-white/40 bg-[#1B1B19] text-white'
                  : 'border-white/10 bg-[#141412] hover:border-white/25 hover:bg-[#1B1B19] text-[#EDEDE8] hover:text-white'
              }`}
              title="View Previous Story Breakdowns"
            >
              <HistoryIcon className="w-3.5 h-3.5 text-[#9C9C96]" />
              <span>History</span>
              {historyCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-white/12 text-white rounded-[2px] leading-none">
                  {historyCount}
                </span>
              )}
            </button>
          </nav>
        ) : (
          <div className="flex items-center shrink-0">
            <button
              type="button"
              id="nav-open-studio-btn"
              onClick={handleOpenStudio}
              className="group inline-flex items-center justify-center gap-2 min-h-[38px] px-4 py-1.5 bg-white text-black hover:bg-[#EAEAE5] font-display text-xs sm:text-sm font-medium rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Open Studio</span>
              <ArrowRight
                size={13}
                className="transition-transform duration-200 ease-out group-hover:translate-x-0.5"
              />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

