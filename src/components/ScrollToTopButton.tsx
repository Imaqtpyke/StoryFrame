import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronUp } from 'lucide-react';

export default function ScrollToTopButton() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsVisible(window.scrollY > 280);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.button
          key="scroll-to-top-button"
          type="button"
          id="scroll-to-top-button"
          onClick={scrollToTop}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          aria-label="Scroll to top of page"
          className="fixed bottom-[4.5rem] right-4 sm:bottom-6 sm:right-6 z-30 p-2.5 min-w-[40px] min-h-[40px] bg-[#141412]/90 hover:bg-[#1E1E1C] active:bg-[#282826] text-white border border-white/20 hover:border-white rounded-[3px] transition-colors shadow-xl backdrop-blur-sm group flex items-center justify-center focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
        >
          <ChevronUp size={20} className="transition-transform duration-200 group-hover:-translate-y-0.5" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
