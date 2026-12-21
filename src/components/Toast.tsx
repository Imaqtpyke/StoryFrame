import { useEffect } from 'react';
import { Check, AlertCircle, X } from 'lucide-react';

export interface ToastNotice {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface ToastProps {
  notice: ToastNotice | null;
  onDismiss: () => void;
}

export default function Toast({ notice, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      onDismiss();
    }, notice.tone === 'error' ? 4500 : 2600);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  if (!notice) return null;

  const isError = notice.tone === 'error';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className="fixed bottom-5 right-5 z-[60] max-w-sm"
    >
      <div
        className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-[4px] border shadow-xl text-xs font-display ${
          isError
            ? 'bg-[#1C1212] border-red-500/45 text-red-100'
            : notice.tone === 'success'
              ? 'bg-[#121914] border-emerald-500/40 text-emerald-100'
              : 'bg-[#161614] border-white/20 text-[#F5F5F0]'
        }`}
      >
        {isError ? (
          <AlertCircle size={14} className="text-red-400 shrink-0" />
        ) : (
          <Check size={14} className="text-emerald-400 shrink-0" />
        )}
        <span className="leading-snug">{notice.message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss Notification"
          className="ml-1 p-0.5 text-[#9C9C96] hover:text-white rounded-[2px] cursor-pointer"
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
}
