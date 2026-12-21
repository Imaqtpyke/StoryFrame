export const WEB3FORMS_ENDPOINT = 'https://api.web3forms.com/submit';
export const MAX_STORYBOARD_FEEDBACK_BYTES = 200 * 1024;
export const STORYBOARD_HEADER_MARKER = '# Production Storyboard & Shot List';
export const STORYBOARD_FILENAME_RE = /^[a-z0-9][a-z0-9._-]*-storyboard\.md$/i;

const PROFANITY_PATTERNS: RegExp[] = [
  /\bf+[\s._*-]*[u*]+[\s._*-]*c+[\s._*-]*k+(?:er|ers|ing|ed|s)?\b/i,
  /\bs+[\s._*-]*h+[\s._*-]*[i1!*]+[\s._*-]*t+(?:ty|ting|ter|s|head)?\b/i,
  /\bb+[\s._*-]*[i1!*]+[\s._*-]*t+[\s._*-]*c+[\s._*-]*h+(?:es|ing|y)?\b/i,
  /\ba+[\s._*-]*[s$*]+[\s._*-]*[s$*]+[\s._*-]*h+[\s._*-]*[o0*]+[\s._*-]*l+[\s._*-]*e+s?\b/i,
  /\bb+[\s._*-]*a+[\s._*-]*s+[\s._*-]*t+[\s._*-]*a+[\s._*-]*r+[\s._*-]*d+s?\b/i,
  /\bd+[\s._*-]*[i1!*]+[\s._*-]*c+[\s._*-]*k+(?:head|s)?\b/i,
  /\bc+[\s._*-]*[u*]+[\s._*-]*n+[\s._*-]*t+s?\b/i,
  /\bp+[\s._*-]*[u*]+[\s._*-]*s+[\s._*-]*s+[\s._*-]*y+\b/i,
  /\bs+[\s._*-]*l+[\s._*-]*[u*]+[\s._*-]*t+s?\b/i,
  /\bw+[\s._*-]*h+[\s._*-]*[o0*]+[\s._*-]*r+[\s._*-]*e+s?\b/i,
  /\bm+[\s._*-]*[o0*]+[\s._*-]*t+[\s._*-]*h+[\s._*-]*e+[\s._*-]*r+[\s._*-]*f+[\s._*-]*[u*]+[\s._*-]*c+[\s._*-]*k+(?:er|ers|ing)?\b/i,
  /\bn+[\s._*-]*[i1!*]+[\s._*-]*g+[\s._*-]*g+[\s._*-]*(?:a|er)s?\b/i,
  /\bf+[\s._*-]*[a*]+[\s._*-]*g+(?:ot|ots|s)?\b/i,
  /\br+[\s._*-]*e+[\s._*-]*t+[\s._*-]*a+[\s._*-]*r+[\s._*-]*d+(?:ed|s)?\b/i,
  /\bk+[\s._*-]*y+[\s._*-]*s+\b/i,
  /\b(?:putangina|puta|gago|tarantado|ulol|bobo|tanga|leche)\b/i,
];

export type FeedbackValidationResult =
  | { valid: true }
  | { valid: false; error: string };

export function containsProfanity(text: string): boolean {
  const normalized = (text || '').replace(/[@]/g, 'a');
  return PROFANITY_PATTERNS.some((rx) => rx.test(normalized));
}

export function validateFeedbackMessage(raw: string): FeedbackValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Please write a short message before sending.' };
  }
  if (trimmed.length < 10) {
    return { valid: false, error: 'Please add a little more detail (at least 10 characters).' };
  }
  if (trimmed.length > 2000) {
    return { valid: false, error: 'Please keep your message under 2,000 characters.' };
  }
  if (containsProfanity(trimmed)) {
    return {
      valid: false,
      error: 'Please keep feedback respectful and remove profanity before sending.',
    };
  }
  return { valid: true };
}

export function validateStoryboardMarkdownFile(
  file: { name: string; size: number },
  content: string
): FeedbackValidationResult {
  const fileName = (file?.name || '').trim();
  if (!fileName || /[\\/]/.test(fileName) || !STORYBOARD_FILENAME_RE.test(fileName)) {
    return {
      valid: false,
      error: 'Only StoryFrame exported "*-storyboard.md" files can be uploaded.',
    };
  }
  if (!file.size || file.size <= 0) {
    return { valid: false, error: 'That storyboard file appears to be empty.' };
  }
  if (file.size > MAX_STORYBOARD_FEEDBACK_BYTES) {
    return {
      valid: false,
      error: 'Storyboard file is too large. Please upload a file under 200 KB.',
    };
  }
  const cleanedContent = (content || '').replace(/^\uFEFF/, '').trimStart();
  if (!cleanedContent.startsWith(STORYBOARD_HEADER_MARKER)) {
    return {
      valid: false,
      error: 'This file does not look like a genuine StoryFrame storyboard export.',
    };
  }
  return { valid: true };
}
