import { useState, useRef, ChangeEvent, FormEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, MessageSquare, Upload, FileText, Trash2, AlertCircle, Send } from 'lucide-react';
import { useDialogAccessibility } from '../hooks/useDialogAccessibility';
import {
  WEB3FORMS_ENDPOINT,
  validateFeedbackMessage,
  validateStoryboardMarkdownFile,
} from '../utils/feedbackValidation';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const DEFAULT_WEB3FORMS_ACCESS_KEY = '84b75552-ef1a-41aa-bd96-9b277a79258d';

const FEEDBACK_CATEGORIES = [
  'Flagged Beat / Bug',
  'Improvement Idea',
  'Complaint',
  'Other',
] as const;

type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

interface AttachedStoryboard {
  name: string;
  size: number;
  content: string;
}

function resolveWeb3FormsAccessKey(): string {
  const viteEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, unknown> }).env
      : undefined;
  const fromEnv =
    typeof viteEnv?.VITE_WEB3FORMS_ACCESS_KEY === 'string'
      ? viteEnv.VITE_WEB3FORMS_ACCESS_KEY.trim()
      : '';
  return fromEnv || DEFAULT_WEB3FORMS_ACCESS_KEY;
}

export default function FeedbackModal({ isOpen, onClose, onSuccess }: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>('Flagged Beat / Bug');
  const [message, setMessage] = useState('');
  const [replyEmail, setReplyEmail] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedStoryboard | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useDialogAccessibility({
    isOpen,
    containerRef: dialogRef,
    onClose: () => {
      if (!isSubmitting) onClose();
    },
  });

  const resetForm = () => {
    setCategory('Flagged Beat / Bug');
    setMessage('');
    setReplyEmail('');
    setAttachedFile(null);
    setMessageError(null);
    setFileError(null);
    setEmailError(null);
    setSubmitError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFileError(null);
    setSubmitError(null);

    if (!file) {
      setAttachedFile(null);
      return;
    }

    try {
      const content = await file.text();
      const check = validateStoryboardMarkdownFile({ name: file.name, size: file.size }, content);
      if (!check.valid) {
        setAttachedFile(null);
        setFileError(check.error);
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
      setAttachedFile({ name: file.name, size: file.size, content });
    } catch {
      setAttachedFile(null);
      setFileError('Could not read that file. Please try exporting and selecting it again.');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveFile = () => {
    setAttachedFile(null);
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setMessageError(null);
    setEmailError(null);
    setSubmitError(null);

    const msgCheck = validateFeedbackMessage(message);
    if (!msgCheck.valid) {
      setMessageError(msgCheck.error);
      return;
    }

    const trimmedEmail = replyEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address or leave this field blank.');
      return;
    }

    if (attachedFile) {
      const recheck = validateStoryboardMarkdownFile(
        { name: attachedFile.name, size: attachedFile.size },
        attachedFile.content
      );
      if (!recheck.valid) {
        setFileError(recheck.error);
        return;
      }
    }

    const accessKey = resolveWeb3FormsAccessKey();
    if (!accessKey) {
      setSubmitError('Feedback is not configured right now. Please try again later.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Record<string, string> = {
        access_key: accessKey,
        subject: `StoryFrame Feedback: ${category}`,
        from_name: 'StoryFrame Feedback Form',
        category,
        message: message.trim(),
      };
      if (trimmedEmail) {
        payload.replyto = trimmedEmail;
        payload.email = trimmedEmail;
      }
      if (attachedFile) {
        payload.storyboard_filename = attachedFile.name;
        payload.storyboard_markdown = attachedFile.content;
      }

      const res = await fetch(WEB3FORMS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Could not send feedback right now.');
      }

      resetForm();
      onSuccess?.();
      onClose();
    } catch (err) {
      console.error('Feedback submission failed:', err);
      setSubmitError('Could not send your feedback right now. Your message is still here, please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => {
            if (!isSubmitting) onClose();
          }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-modal-title"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#121211] border border-white/15 rounded-[3px] shadow-2xl text-[#F5F5F0] font-narrative"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <MessageSquare size={17} className="text-[#E5E5DF] shrink-0" />
                <h2 id="feedback-modal-title" className="text-base font-display font-medium text-white">
                  Send Feedback
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                aria-label="Close feedback dialog"
                className="p-1.5 text-[#9C9C96] hover:text-white rounded-[3px] transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-white"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4" noValidate>
              <p className="text-xs text-[#9C9C96] leading-relaxed">
                Report a flagged beat, share a complaint, or suggest an improvement. Please keep messages respectful.
              </p>

              <div className="space-y-1.5">
                <label htmlFor="feedback-category" className="block text-xs font-display font-medium text-[#E5E5DF]">
                  Topic
                </label>
                <select
                  id="feedback-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                  disabled={isSubmitting}
                  className="w-full px-3 py-2 text-sm bg-[#0C0C0B] border border-white/15 rounded-[3px] text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-white disabled:opacity-60"
                >
                  {FEEDBACK_CATEGORIES.map((item) => (
                    <option key={item} value={item} className="bg-[#121211] text-white">
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="feedback-message" className="block text-xs font-display font-medium text-[#E5E5DF]">
                  Message
                </label>
                <textarea
                  id="feedback-message"
                  rows={4}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (messageError) setMessageError(null);
                    if (submitError) setSubmitError(null);
                  }}
                  disabled={isSubmitting}
                  maxLength={2000}
                  placeholder="Describe what happened, what looked wrong, or what we should improve..."
                  aria-invalid={Boolean(messageError)}
                  className={`w-full px-3 py-2 text-sm bg-[#0C0C0B] border rounded-[3px] text-white placeholder:text-[#6E6E68] focus:outline-none focus-visible:ring-1 resize-y min-h-[104px] disabled:opacity-60 ${
                    messageError
                      ? 'border-red-500/70 focus-visible:ring-red-400'
                      : 'border-white/15 focus-visible:ring-white'
                  }`}
                />
                <div className="flex items-start justify-between gap-2">
                  {messageError ? (
                    <p className="text-xs text-red-400 flex items-center gap-1.5">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{messageError}</span>
                    </p>
                  ) : (
                    <span className="text-[11px] text-[#7A7A74]">No profanity allowed.</span>
                  )}
                  <span className="text-[11px] text-[#7A7A74] shrink-0">{message.length}/2000</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="feedback-email" className="block text-xs font-display font-medium text-[#E5E5DF]">
                  Your Email <span className="text-[#8C8C86] font-normal">(Optional)</span>
                </label>
                <input
                  id="feedback-email"
                  type="email"
                  autoComplete="email"
                  value={replyEmail}
                  onChange={(e) => {
                    setReplyEmail(e.target.value);
                    if (emailError) setEmailError(null);
                  }}
                  disabled={isSubmitting}
                  placeholder="Only if you want a reply"
                  aria-invalid={Boolean(emailError)}
                  className={`w-full px-3 py-2 text-sm bg-[#0C0C0B] border rounded-[3px] text-white placeholder:text-[#6E6E68] focus:outline-none focus-visible:ring-1 disabled:opacity-60 ${
                    emailError
                      ? 'border-red-500/70 focus-visible:ring-red-400'
                      : 'border-white/15 focus-visible:ring-white'
                  }`}
                />
                {emailError && (
                  <p className="text-xs text-red-400 flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{emailError}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="feedback-file" className="block text-xs font-display font-medium text-[#E5E5DF]">
                  Exported Storyboard File <span className="text-[#8C8C86] font-normal">(Optional)</span>
                </label>
                <input
                  ref={fileInputRef}
                  id="feedback-file"
                  type="file"
                  accept=".md,text/markdown"
                  onChange={handleFileChange}
                  disabled={isSubmitting}
                  className="hidden"
                />

                {attachedFile ? (
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0C0C0B] border border-white/15 rounded-[3px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText size={15} className="text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs text-white truncate">{attachedFile.name}</p>
                        <p className="text-[11px] text-[#8C8C86]">
                          {(attachedFile.size / 1024).toFixed(1)} KB
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveFile}
                      disabled={isSubmitting}
                      className="p-1.5 text-[#9C9C96] hover:text-red-400 rounded-[3px] transition-colors cursor-pointer disabled:opacity-50"
                      aria-label="Remove attached file"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSubmitting}
                    className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-display bg-[#0C0C0B] hover:bg-[#171715] border rounded-[3px] text-[#D8D8D2] hover:text-white transition-colors cursor-pointer disabled:opacity-60 ${
                      fileError ? 'border-red-500/70' : 'border-white/15 border-dashed'
                    }`}
                  >
                    <Upload size={14} />
                    <span>Upload Exported *-storyboard.md File</span>
                  </button>
                )}

                {fileError ? (
                  <p className="text-xs text-red-400 flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{fileError}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-[#7A7A74]">
                    Only genuine StoryFrame *-storyboard.md exports (max 200 KB) are accepted.
                  </p>
                )}
              </div>

              {submitError && (
                <div className="p-3 bg-red-950/30 border border-red-500/40 rounded-[3px] text-xs text-red-300 flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-display text-[#9C9C96] hover:text-white bg-transparent border border-white/15 hover:border-white/30 rounded-[3px] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="feedback-submit-btn"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-display font-semibold bg-white text-black hover:bg-[#EAEAE5] rounded-[3px] transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Send size={13} />
                  <span>{isSubmitting ? 'Sending...' : 'Send Feedback'}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
