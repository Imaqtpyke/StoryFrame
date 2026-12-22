import { ActivePage } from '../types';

interface FooterProps {
  activePage?: ActivePage;
  onNavigate: (page: ActivePage) => void;
  onOpenStudio?: () => void;
  onOpenFeedback?: () => void;
}

export default function Footer({
  activePage,
  onNavigate,
  onOpenStudio,
  onOpenFeedback,
}: FooterProps) {
  const isLanding = activePage === 'landing';

  const handleOpenPage = (page: ActivePage) => {
    onNavigate(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenStudio = () => {
    if (onOpenStudio) {
      onOpenStudio();
    } else {
      handleOpenPage('generator');
    }
  };

  return (
    <footer className="w-full border-t border-white/10 bg-[#0C0C0B] pt-4 pb-16 sm:py-5 mt-8 sm:mt-12 relative z-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 font-narrative">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-6">
          <button
            type="button"
            onClick={() => handleOpenPage('landing')}
            className="text-[#E5E5DF] hover:text-white font-medium text-sm sm:text-base font-display tracking-tight whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] cursor-pointer"
          >
            StoryFrame
          </button>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center justify-center gap-x-5 sm:gap-x-6 gap-y-2 font-display text-xs sm:text-sm"
          >
            {isLanding && (
              <button
                type="button"
                id="footer-open-studio-btn"
                onClick={handleOpenStudio}
                className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Studio
              </button>
            )}

            {onOpenFeedback && (
              <button
                type="button"
                id="footer-feedback-btn"
                onClick={onOpenFeedback}
                className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                title="Send feedback or report a flagged beat"
              >
                Feedback
              </button>
            )}

            <button
              type="button"
              id="footer-ai-usage-btn"
              onClick={() => handleOpenPage('ai-usage')}
              className="min-h-[32px] inline-flex items-center gap-1.5 text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
              title="Open AI Usage page"
            >
              <span>AI Usage</span>
            </button>

            {!isLanding && (
              <>
                <button
                  type="button"
                  id="footer-nav-security"
                  onClick={() => handleOpenPage('byok-security')}
                  className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  BYOK Security
                </button>

                <button
                  type="button"
                  id="footer-nav-help"
                  onClick={() => handleOpenPage('guide')}
                  className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Help &amp; Guide
                </button>

                <button
                  type="button"
                  id="footer-nav-terms"
                  onClick={() => handleOpenPage('terms')}
                  className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Terms &amp; Conditions
                </button>

                <button
                  type="button"
                  id="footer-nav-privacy"
                  onClick={() => handleOpenPage('privacy')}
                  className="min-h-[32px] inline-flex items-center text-[#9C9C96] hover:text-white hover:underline underline-offset-4 transition-colors py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Privacy Policy
                </button>
              </>
            )}
          </nav>
        </div>
      </div>
    </footer>
  );
}

