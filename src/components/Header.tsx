import { ActivePage } from '../types';
import { History as HistoryIcon } from 'lucide-react';

interface HeaderProps {
  activePage: ActivePage;
  onNavigate: (page: ActivePage) => void;
  onLogoClick?: () => void;
  onOpenHistory: () => void;
  onOpenAssistant: () => void;
  historyCount?: number;
  isAssistantOpen?: boolean;
  isHistoryOpen?: boolean;
}

const PAGE_BREADCRUMB: Record<Exclude<ActivePage, 'generator'>, string> = {
  'ai-usage': 'AI Usage',
  'byok-security': 'BYOK Security',
  guide: 'Help & Guide',
  terms: 'Terms & Conditions',
  'privacy': 'Privacy Policy',
};

export default function Header({
  activePage,
  onNavigate,
  onLogoClick,
  onOpenHistory,
  onOpenAssistant,
  historyCount = 0,
  isAssistantOpen = false,
  isHistoryOpen = false,
}: HeaderProps) {
  const activeBreadcrumb = activePage !== 'generator' ? PAGE_BREADCRUMB[activePage] : null;

  return (
    <header className="w-full border-b border-white/10 bg-[#0C0C0B]/95 backdrop-blur-sm sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center min-w-0 gap-2">
          <button
            type="button"
            id="logo-brand-button"
            onClick={() => (onLogoClick ? onLogoClick() : onNavigate('generator'))}
            aria-current={activePage === 'generator' ? 'page' : undefined}
            className="flex items-center space-x-2.5 text-left group focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] min-h-[40px] py-1 px-1 -ml-1 cursor-pointer shrink-0"
          >
            <div className="w-7 h-7 border border-white/80 flex items-center justify-center rounded-[2px] transition-colors group-hover:bg-white group-hover:text-black">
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

        <nav className="flex items-center gap-1 sm:gap-2 font-display text-xs sm:text-sm shrink-0">
          <button
            type="button"
            id="nav-assistant-btn"
            onClick={onOpenAssistant}
            aria-expanded={isAssistantOpen}
            aria-controls="assistant-drawer-panel"
            className={`min-h-[38px] inline-flex items-center px-2.5 sm:px-3 rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer ${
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
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-[3px] border transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer ${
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
      </div>
    </header>
  );
}
