import { useState, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, ArrowLeft, RefreshCw, RotateCcw, Sliders, Copy, Check, Zap } from 'lucide-react';
import { GroundedCheckpointProgress } from '../services/groundedCheckpoint';
import { GeminiModelQuality } from '../types';
import { copyTextToClipboard } from '../utils/clipboard';

interface ResultsErrorViewProps {
  errorMessage: string;
  onBackToEdit: () => void;
  onRetry: () => void;
  onStartFresh?: () => void;
  onSwitchToFlashLiteRetry?: () => void;
  onRetryQuotaSaver?: () => void;
  quotaSaverMode?: boolean;
  modelQuality?: GeminiModelQuality;
  resumeProgress?: GroundedCheckpointProgress | null;
  onOpenModelOptions?: () => void;
}

export default function ResultsErrorView({
  errorMessage,
  onBackToEdit,
  onRetry,
  onStartFresh,
  onSwitchToFlashLiteRetry,
  onRetryQuotaSaver,
  quotaSaverMode = false,
  modelQuality,
  resumeProgress,
  onOpenModelOptions,
}: ResultsErrorViewProps) {
  const [copiedError, setCopiedError] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const isKeyError =
    errorMessage.toLowerCase().includes('api key') ||
    errorMessage.toLowerCase().includes('quota') ||
    errorMessage.toLowerCase().includes('rate limit') ||
    errorMessage.toLowerCase().includes('unauthenticated') ||
    errorMessage.toLowerCase().includes('permission');

  const hasSavedProgress = Boolean(
    resumeProgress &&
      (resumeProgress.completedScenes > 0 || resumeProgress.totalScenes > 0 || resumeProgress.hasBible)
  );

  const handleCopyError = async () => {
    const ok = await copyTextToClipboard(errorMessage);
    if (!ok) return;
    setCopiedError(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedError(false);
    }, 2000);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="w-full max-w-3xl mx-auto space-y-6 font-narrative text-[#F5F5F0] py-6 sm:py-10"
    >
      <div className="flex items-center justify-between pb-4 border-b border-white/10">
        <button
          type="button"
          onClick={onBackToEdit}
          className="inline-flex items-center text-xs sm:text-sm text-[#9C9C96] hover:text-white transition-colors py-1 font-display cursor-pointer"
        >
          <ArrowLeft size={13} className="mr-1.5 shrink-0 sm:w-3.5 sm:h-3.5" />
          Back to Generator
        </button>

        <button
          type="button"
          onClick={handleCopyError}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-display text-[#9C9C96] hover:text-white bg-[#141412] hover:bg-[#1B1B19] border border-white/10 rounded-[3px] transition-colors cursor-pointer"
          title="Copy error diagnostics"
        >
          {copiedError ? (
            <>
              <Check size={12} className="text-emerald-400" />
              <span>Copied Error</span>
            </>
          ) : (
            <>
              <Copy size={12} />
              <span>Copy Error</span>
            </>
          )}
        </button>
      </div>

      <div className="p-6 sm:p-8 bg-[#121211] border border-red-500/30 rounded-[3px] corner-bracket-container shadow-2xl space-y-5">
        <div className="flex items-start space-x-3.5">
          <div className="p-2 bg-red-950/40 border border-red-500/40 rounded-[3px] shrink-0 text-red-400 mt-0.5">
            <AlertCircle size={20} />
          </div>
          <div className="space-y-1.5 flex-1 min-w-0">
            <h2 className="text-base sm:text-lg font-display font-medium text-white">
              Unable to Complete Story Breakdown
            </h2>
            <p className="text-xs sm:text-sm text-[#C4C4BE] leading-relaxed break-words">
              {errorMessage}
            </p>
          </div>
        </div>

        {hasSavedProgress && resumeProgress && (
          <div className="p-3.5 bg-emerald-950/25 border border-emerald-500/35 rounded-[3px] text-xs text-emerald-200 leading-relaxed">
            {resumeProgress.totalScenes > 0 && resumeProgress.completedScenes > 0 ? (
              <p>
                Saved checkpoint: {resumeProgress.completedScenes} of {resumeProgress.totalScenes} scenes completed. Click Resume Breakdown to continue from Scene {resumeProgress.completedScenes + 1} without re-running finished scenes.
              </p>
            ) : (
              <p>
                Saved checkpoint: Story Bible is saved. Click Resume Breakdown to continue writing visual prompts.
              </p>
            )}
          </div>
        )}

        <div className="p-3.5 bg-[#171715] border border-white/10 rounded-[3px] text-xs text-[#9C9C96] leading-relaxed">
          {isKeyError ? (
            <p>
              Verify your Google Gemini API key and quota. Your story and settings are preserved.
            </p>
          ) : (
            <p>
              Your story and settings are preserved. Retry now or return to the form to adjust options.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center px-4 py-2 bg-white text-black font-semibold text-xs font-display rounded-[3px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className="mr-1.5" />
            {hasSavedProgress ? 'Resume Breakdown' : 'Retry Breakdown'}
          </button>

          {onSwitchToFlashLiteRetry && modelQuality !== 'lite' && (
            <button
              type="button"
              onClick={onSwitchToFlashLiteRetry}
              className="inline-flex items-center px-4 py-2 bg-[#1A1A18] text-white border border-white/20 hover:border-white text-xs font-display rounded-[3px] transition-colors cursor-pointer"
            >
              <Zap size={13} className="mr-1.5 text-amber-400" />
              Switch to Flash Lite and Retry
            </button>
          )}

          {onRetryQuotaSaver && !quotaSaverMode && isKeyError && (
            <button
              type="button"
              id="retry-quota-saver-btn"
              onClick={onRetryQuotaSaver}
              className="inline-flex items-center px-4 py-2 bg-[#1A1A18] text-white border border-white/20 hover:border-white text-xs font-display rounded-[3px] transition-colors cursor-pointer"
            >
              <Zap size={13} className="mr-1.5 text-emerald-400" />
              {hasSavedProgress ? 'Resume in Low-Call Mode' : 'Retry in Low-Call Mode'}
            </button>
          )}

          {hasSavedProgress && onStartFresh && (
            <button
              type="button"
              onClick={onStartFresh}
              className="inline-flex items-center px-4 py-2 bg-[#1A1A18] text-white border border-white/20 hover:border-white text-xs font-display rounded-[3px] transition-colors cursor-pointer"
            >
              <RotateCcw size={13} className="mr-1.5" />
              Start Fresh
            </button>
          )}

          {isKeyError && onOpenModelOptions && (
            <button
              type="button"
              onClick={onOpenModelOptions}
              className="inline-flex items-center px-3 py-2 text-[#9C9C96] hover:text-white text-xs font-display transition-colors cursor-pointer ml-auto"
            >
              <Sliders size={13} className="mr-1.5" />
              Open Model &amp; API Settings
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}
