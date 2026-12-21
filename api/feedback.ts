interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (payload: Record<string, unknown>) => void;
  setHeader?: (name: string, value: string) => void;
}

interface FeedbackRequestBody {
  category?: unknown;
  message?: unknown;
  replyEmail?: unknown;
  storyboardFilename?: unknown;
  storyboardContent?: unknown;
}

const RESEND_API_URL = 'https://api.resend.com/emails';
const MAX_STORYBOARD_BYTES = 200 * 1024;
const STORYBOARD_HEADER_MARKER = '# Production Storyboard & Shot List';
const STORYBOARD_FILENAME_RE = /^[a-z0-9][a-z0-9._-]*-storyboard\.md$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_CATEGORIES = new Set([
  'Flagged Beat / Bug',
  'Improvement Idea',
  'Complaint',
  'Other',
]);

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

function containsProfanity(text: string): boolean {
  const normalized = (text || '').replace(/[@]/g, 'a');
  return PROFANITY_PATTERNS.some((rx) => rx.test(normalized));
}

function parseBody(raw: unknown): FeedbackRequestBody | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as FeedbackRequestBody;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as FeedbackRequestBody) : null;
    } catch {
      return null;
    }
  }
  return null;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST');
    res.status(405).json({ success: false, error: 'Method not allowed.' });
    return;
  }

  const resendApiKey = (process.env.RESEND_API_KEY || process.env.Resendapikey || '').trim();
  const feedbackToEmail = (process.env.FEEDBACK_TO_EMAIL || '').trim();
  if (!resendApiKey || !feedbackToEmail) {
    console.error('Feedback endpoint missing RESEND_API_KEY/Resendapikey or FEEDBACK_TO_EMAIL.');
    res.status(500).json({
      success: false,
      error: 'Feedback email delivery is not configured on the server yet.',
    });
    return;
  }

  const body = parseBody(req.body);
  if (!body) {
    res.status(400).json({ success: false, error: 'Invalid feedback request body.' });
    return;
  }

  const rawCategory = typeof body.category === 'string' ? body.category.trim() : '';
  const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'Other';

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < 10 || message.length > 2000) {
    res.status(400).json({
      success: false,
      error: 'Please keep your message between 10 and 2,000 characters.',
    });
    return;
  }
  if (containsProfanity(message)) {
    res.status(400).json({
      success: false,
      error: 'Please keep feedback respectful and remove profanity before sending.',
    });
    return;
  }

  const replyEmail = typeof body.replyEmail === 'string' ? body.replyEmail.trim() : '';
  if (replyEmail && (replyEmail.length > 254 || !EMAIL_RE.test(replyEmail))) {
    res.status(400).json({
      success: false,
      error: 'Please enter a valid email address or leave it blank.',
    });
    return;
  }

  const hasFilename = typeof body.storyboardFilename === 'string' && body.storyboardFilename.trim().length > 0;
  const hasContent = typeof body.storyboardContent === 'string' && body.storyboardContent.length > 0;

  let attachment:
    | { filename: string; content: string; content_type: string }
    | undefined;

  if (hasFilename || hasContent) {
    const filename = typeof body.storyboardFilename === 'string' ? body.storyboardFilename.trim() : '';
    const content = typeof body.storyboardContent === 'string' ? body.storyboardContent : '';
    if (!filename || /[\\/]/.test(filename) || !STORYBOARD_FILENAME_RE.test(filename)) {
      res.status(400).json({
        success: false,
        error: 'Only StoryFrame exported "*-storyboard.md" files can be attached.',
      });
      return;
    }
    const byteLength = Buffer.byteLength(content, 'utf8');
    if (byteLength <= 0 || byteLength > MAX_STORYBOARD_BYTES) {
      res.status(400).json({
        success: false,
        error: 'Storyboard file must be non-empty and under 200 KB.',
      });
      return;
    }
    const cleanedContent = content.replace(/^\uFEFF/, '').trimStart();
    if (!cleanedContent.startsWith(STORYBOARD_HEADER_MARKER)) {
      res.status(400).json({
        success: false,
        error: 'This file does not look like a genuine StoryFrame storyboard export.',
      });
      return;
    }
    attachment = {
      filename,
      content: Buffer.from(content, 'utf8').toString('base64'),
      content_type: 'text/markdown',
    };
  }

  const textLines = [
    `Topic: ${category}`,
    `Reply Email: ${replyEmail || 'Not provided'}`,
    `Attachment: ${attachment ? attachment.filename : 'None'}`,
    '',
    'Message:',
    message,
  ];

  const resendPayload: Record<string, unknown> = {
    from: 'StoryFrame Feedback <onboarding@resend.dev>',
    to: [feedbackToEmail],
    subject: `StoryFrame Feedback: ${category}`,
    text: textLines.join('\n'),
  };
  if (replyEmail) {
    resendPayload.reply_to = replyEmail;
  }
  if (attachment) {
    resendPayload.attachments = [attachment];
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error(`Resend API error (${response.status}):`, errorText);
      res.status(502).json({
        success: false,
        error: 'Could not deliver your feedback email right now. Please try again later.',
      });
      return;
    }

    res.status(200).json({ success: true });
  } catch (err) {
    console.error('Resend network error:', err);
    res.status(502).json({
      success: false,
      error: 'Could not deliver your feedback email right now. Please try again later.',
    });
  }
}
