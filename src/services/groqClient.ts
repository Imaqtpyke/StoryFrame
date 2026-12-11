// Direct client-side execution for Groq Cloud API.
// Dispatched directly from the browser to Groq's OpenAI-compatible endpoint.
// Keys remain strictly in client sessionStorage and are never transmitted to third-party servers.

import { GeminiModelQuality } from '../types';
import { fetchWithExponentialBackoff, parseRetryAfterMs } from '../utils/retryFetch';
import { extractAndRecordGroqUsage } from './aiUsageStorage';

export const GROQ_API_BASE_URL = 'https://api.groq.com/openai/v1/chat/completions';

export function resolveDefaultGroqModel(
  groqModel?: string,
  modelQuality?: GeminiModelQuality
): string {
  const cleaned = typeof groqModel === 'string' ? groqModel.trim() : '';
  if (cleaned && cleaned.toLowerCase() !== 'custom') {
    return cleaned;
  }
  if (modelQuality === 'lite') {
    return 'openai/gpt-oss-20b';
  }
  return 'openai/gpt-oss-120b';
}

export function getGroqExecutionChain(primaryModel: string, hasImages: boolean = false): string[] {
  const clean = (primaryModel || '').trim() || 'openai/gpt-oss-120b';
  if (hasImages) {
    return [clean];
  }
  if (clean === 'openai/gpt-oss-120b' || clean === 'qwen/qwen3.8-27b') {
    return [clean, 'openai/gpt-oss-20b'];
  }
  return [clean];
}

export type GroqChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface GroqChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | GroqChatContentPart[];
}

export interface GroqChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  includeReasoningOptions?: boolean;
  signal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
}

/**
 * Normalizes special unicode characters (non-breaking hyphens, non-breaking spaces, smart quotes)
 * into standard ASCII to prevent tokenizer and JSON syntax errors.
 */
export function sanitizePromptText(text: string): string {
  if (!text) return '';
  return text
    .replace(/[\u2010\u2011\u2012]/g, '-')
    .replace(/[\u2013\u2014]/g, ', ')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

/**
 * Attempts to repair truncated JSON strings by balancing unclosed quotes, brackets, and braces.
 */
export function stripReasoningWrappers(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  // Remove complete <think>...</think> blocks emitted by reasoning models before JSON
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // If an unclosed <think> block is still open with no closing tag, inspect after any closing tag only
  if (/^<think>/i.test(text) && !/<\/think>/i.test(text)) {
    return '';
  }
  return text;
}

export function getGroqReasoningOptions(model: string): Record<string, any> {
  const m = (model || '').toLowerCase();
  if (/qwen/.test(m)) {
    return { reasoning_effort: 'none', reasoning_format: 'hidden' };
  }
  if (/gpt-oss/.test(m)) {
    return { reasoning_effort: 'low', reasoning_format: 'hidden' };
  }
  return {};
}

export function tryRepairTruncatedJson(raw: string): any {
  if (!raw || typeof raw !== 'string') return null;
  let text = stripReasoningWrappers(raw) || raw.trim();

  // Strip code fences if present
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }

  // Find start of JSON object or array
  const startIdx = text.search(/[{\[]/);
  if (startIdx === -1) return null;
  text = text.slice(startIdx);

  // If already valid JSON
  try {
    return JSON.parse(text);
  } catch {
    // Continue with repair heuristics
  }

  // Trim trailing invalid partial tokens (like trailing commas, unclosed keys or values)
  text = text.replace(/,\s*$/, '').trim();

  // State machine to close open quotes and track bracket stack
  let inString = false;
  let isEscaped = false;
  const stack: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (ch === '\\') {
        isEscaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else {
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        stack.push('}');
      } else if (ch === '[') {
        stack.push(']');
      } else if (ch === '}' || ch === ']') {
        if (stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
        }
      }
    }
  }

  // If cut off inside an open string, close the string
  let repaired = text;
  if (inString) {
    repaired += '"';
  }

  // Remove any trailing comma that preceded closure
  repaired = repaired.replace(/,\s*([}\]]|$)/g, '$1');

  // Close remaining unclosed brackets in reverse LIFO order
  while (stack.length > 0) {
    const closeChar = stack.pop();
    repaired += closeChar;
  }

  try {
    return JSON.parse(repaired);
  } catch {
    // Second-pass: try aggressively rolling back to the last complete item in an array/object
    const lastValidComma = repaired.lastIndexOf(',');
    if (lastValidComma > startIdx) {
      let sub = repaired.slice(0, lastValidComma);
      // Re-balance stack
      const subStack: string[] = [];
      let subInStr = false;
      let subEsc = false;
      for (const ch of sub) {
        if (subInStr) {
          if (subEsc) subEsc = false;
          else if (ch === '\\') subEsc = true;
          else if (ch === '"') subInStr = false;
        } else {
          if (ch === '"') subInStr = true;
          else if (ch === '{') subStack.push('}');
          else if (ch === '[') subStack.push(']');
          else if (ch === '}' || ch === ']') {
            if (subStack.length > 0 && subStack[subStack.length - 1] === ch) subStack.pop();
          }
        }
      }
      while (subStack.length > 0) {
        sub += subStack.pop();
      }
      try {
        return JSON.parse(sub);
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Executes a chat completion call directly to Groq Cloud API with robust JSON mode error recovery.
 */
export async function callGroqChatCompletion(
  apiKey: string,
  messages: GroqChatMessage[],
  options: GroqChatOptions = {}
): Promise<string> {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Groq API Key is required. Please add your key in Model & API Settings.');
  }

  const model = options.model || 'openai/gpt-oss-120b';
  const temperature = options.temperature ?? 0.2;
  // Default to 8192 max tokens to prevent premature JSON truncation on multi-scene storyboards
  const maxTokens = options.maxTokens || 8192;

  // Sanitize non-breaking hyphens and unusual whitespace in user prompts (handles string or multimodal parts)
  const sanitizedMessages = messages.map((m) => ({
    role: m.role,
    content: Array.isArray(m.content)
      ? m.content.map((part) =>
          part.type === 'text'
            ? { type: 'text' as const, text: sanitizePromptText(part.text) }
            : part
        )
      : sanitizePromptText(m.content),
  }));

  const shouldApplyReasoning = options.includeReasoningOptions !== false;
  const payload: Record<string, any> = {
    model,
    messages: sanitizedMessages,
    temperature,
    max_tokens: maxTokens,
    ...(shouldApplyReasoning ? getGroqReasoningOptions(model) : {}),
  };

  if (options.jsonMode) {
    payload.response_format = { type: 'json_object' };
  }

  const executeRequest = async (currentPayload: Record<string, any>) => {
    return fetchWithExponentialBackoff(
      (attemptSignal) =>
        fetch(GROQ_API_BASE_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${trimmedKey}`,
          },
          body: JSON.stringify(currentPayload),
          signal: attemptSignal || options.signal,
        }),
      {
        initialDelayMs: 2000,
        maxAttempts: 4,
        signal: options.signal,
        onRetry: (attempt, _max, delayMs) => {
          if (options.onStatusMessage) {
            options.onStatusMessage(
              `Groq API rate limit or server busy. Retrying (Attempt ${attempt}/4, waiting ${Math.round(delayMs / 1000)}s)...`
            );
          }
        },
      }
    );
  };

  let response = await executeRequest(payload);

  if (!response.ok) {
    let errorDetail = '';
    let failedGen: string | undefined = undefined;

    let errJson: any = null;
    try {
      errJson = await response.json();
      errorDetail = errJson?.error?.message || JSON.stringify(errJson);
      failedGen = errJson?.error?.failed_generation;
    } catch {
      errorDetail = await response.text().catch(() => 'Unknown network error');
    }

    // 1. If Groq failed JSON validation or rejected reasoning params, check failed_generation first
    const isJsonValidateErr =
      response.status === 400 &&
      (errorDetail.includes('Failed to validate JSON') || errorDetail.includes('json_validate_failed'));
    const isUnsupportedParamErr =
      response.status === 400 &&
      /(?:reasoning_effort|reasoning_format|response_format|stream_options|unsupported|unknown field|extra_forbidden)/i.test(errorDetail);
    const rejectedReasoningParam =
      response.status === 400 &&
      /(?:reasoning_effort|reasoning_format|include_reasoning)/i.test(errorDetail);

    if (isJsonValidateErr) {
      if (failedGen && typeof failedGen === 'string' && failedGen.trim().length > 10) {
        const repaired = tryRepairTruncatedJson(failedGen);
        if (repaired && typeof repaired === 'object') {
          extractAndRecordGroqUsage(errJson || {}, model);
          return JSON.stringify(repaired);
        }
      }
    }

    if (isJsonValidateErr || isUnsupportedParamErr) {
      // 2. Retry once WITHOUT response_format: json_object (keeping reasoning controls unless Groq rejected them)
      // so client-side extractCleanJson cleanly extracts structured JSON, or non-JSON chat proceeds cleanly.
      if (options.jsonMode || isUnsupportedParamErr) {
        if (options.onStatusMessage && options.jsonMode) {
          options.onStatusMessage('Re-requesting from Groq with resilient JSON mode...');
        }
        const keepReasoning = shouldApplyReasoning && !rejectedReasoningParam;
        const fallbackPayload: Record<string, any> = {
          model,
          messages: options.jsonMode
            ? [
                ...sanitizedMessages,
                {
                  role: 'user',
                  content:
                    'CRITICAL INSTRUCTION: Your output MUST be strictly valid, raw JSON only starting with {. Do not include markdown formatting or commentary.',
                },
              ]
            : sanitizedMessages,
          temperature,
          max_tokens: maxTokens,
          ...(keepReasoning ? getGroqReasoningOptions(model) : {}),
        };

        const fallbackResp = await executeRequest(fallbackPayload);
        if (fallbackResp.ok) {
          const fallbackData = await fallbackResp.json();
          extractAndRecordGroqUsage(fallbackData, model);
          const fallbackContent = fallbackData?.choices?.[0]?.message?.content;
          if (fallbackContent && typeof fallbackContent === 'string') {
            return fallbackContent;
          }
          throw new Error('Empty response received from Groq API.');
        }

        let fallbackErrDetail = '';
        try {
          const fallbackErrJson = await fallbackResp.json();
          fallbackErrDetail = fallbackErrJson?.error?.message || JSON.stringify(fallbackErrJson);
        } catch {
          fallbackErrDetail = await fallbackResp.text().catch(() => 'Unknown network error');
        }
        response = fallbackResp;
        errorDetail = fallbackErrDetail;
      }
    }

    throw new Error(
      formatGroqHttpError(
        response.status,
        errorDetail,
        trimmedKey,
        model,
        response.headers?.get?.('retry-after')
      )
    );
  }

  const data = await response.json();
  extractAndRecordGroqUsage(data, model);
  const rawContent = data?.choices?.[0]?.message?.content;
  if (!rawContent || typeof rawContent !== 'string') {
    throw new Error('Empty response received from Groq API.');
  }

  return rawContent;
}

/**
 * Robust JSON extractor from model text (removes markdown code fences and extraneous text).
 */
export function extractCleanJson(raw: string): any {
  if (!raw || typeof raw !== 'string') {
    throw new Error('Empty response received from LLM.');
  }

  const cleaned = (stripReasoningWrappers(raw) || raw).trim();

  // 1. Try direct parse first
  try {
    return JSON.parse(cleaned);
  } catch {
    // Continue with markdown fence removal
  }

  // 2. Remove markdown code fences like ```json ... ```
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Continue to bracket search
    }
  }

  // 3. Find outermost JSON object
  const startObj = cleaned.indexOf('{');
  const endObj = cleaned.lastIndexOf('}');
  if (startObj !== -1 && endObj !== -1 && endObj > startObj) {
    try {
      return JSON.parse(cleaned.slice(startObj, endObj + 1));
    } catch {
      // Continue
    }
  }

  // 4. Find outermost JSON array
  const startArr = cleaned.indexOf('[');
  const endArr = cleaned.lastIndexOf(']');
  if (startArr !== -1 && endArr !== -1 && endArr > startArr) {
    try {
      return JSON.parse(cleaned.slice(startArr, endArr + 1));
    } catch {
      // Continue
    }
  }

  // 5. Try heuristic repair on truncated JSON
  const repaired = tryRepairTruncatedJson(cleaned);
  if (repaired && typeof repaired === 'object') {
    return repaired;
  }

  throw new Error(`Failed to parse structured JSON from model response: ${cleaned.slice(0, 160)}...`);
}

export function formatGroqHttpError(
  status: number,
  errorDetail: string,
  keyToRedact?: string,
  modelId?: string,
  retryAfterHeader?: string | null
): string {
  const cleaned = redactGroqKeys(errorDetail || '', keyToRedact);
  const modelLabel = modelId ? ` (${modelId})` : '';

  if (status === 401) {
    return 'Groq API key is invalid or unauthorized (401). Please verify your API key from console.groq.com/keys.';
  }
  if (status === 403) {
    return `Groq access denied (403) for model${modelLabel}. Verify your Groq organization permissions or switch models under Model & API Settings.`;
  }
  if (status === 404) {
    return `Groq model${modelLabel} was not found or is unsupported (404). Check active model IDs at console.groq.com/docs/models or switch models under Model & API Settings.`;
  }
  if (status === 413) {
    return `Request payload or token size exceeds Groq limits for${modelLabel || ' this model'} (413). Shorten the story, reduce reference images, or switch to a larger-context model.`;
  }
  if (status === 429) {
    const retryResp = retryAfterHeader ? { headers: new Headers({ 'retry-after': retryAfterHeader }) } : undefined;
    const retryMs = parseRetryAfterMs(retryResp, cleaned);
    const waitHint = retryMs ? ` Wait ${Math.ceil(retryMs / 1000)}s before retrying.` : '';
    const isTpm = /tokens?\s*per\s*minute|\bTPM\b|request too large/i.test(cleaned);
    const isDaily = /tokens?\s*per\s*day|\bTPD\b|requests?\s*per\s*day|\bRPD\b/i.test(cleaned);
    if (isDaily) {
      return `Groq daily free-tier rate limit exhausted${modelLabel} (429). Switch to another Groq model (such as OpenAI GPT-OSS 20B) or Google Gemini under Model & API Settings.`;
    }
    if (isTpm) {
      return `Groq tokens-per-minute (TPM) rate limit reached${modelLabel} (429).${waitHint} Try a lighter Groq model (such as OpenAI GPT-OSS 20B) or switch to Google Gemini.`;
    }
    return `Groq free-tier rate limit reached${modelLabel} (429).${waitHint} Please wait a few seconds or switch models under Model & API Settings.`;
  }
  if (status === 503 || status >= 500) {
    return `Groq Cloud servers are temporarily busy (${status})${modelLabel}. Please wait a moment and try again.`;
  }
  return `Groq API error (${status}): ${cleaned || 'Unknown error'}`;
}

function redactGroqKeys(msg: string, keyToRedact?: string): string {
  let sanitized = msg || '';
  if (keyToRedact && keyToRedact.length > 6) {
    sanitized = sanitized.split(keyToRedact).join('[REDACTED]');
  }
  return sanitized.replace(/gsk_[a-zA-Z0-9_-]+/g, '[REDACTED_GROQ_KEY]');
}

/**
 * Redacts any accidental leakage of API keys from error messages and maps raw Groq HTTP errors cleanly.
 */
export function sanitizeGroqErrorMessage(msg: string, keyToRedact?: string, modelId?: string): string {
  const cleaned = redactGroqKeys(msg, keyToRedact);
  const lower = cleaned.toLowerCase();

  if (/\b401\b/.test(lower) || lower.includes('invalid api key') || lower.includes('unauthorized')) {
    return formatGroqHttpError(401, cleaned, keyToRedact, modelId);
  }
  if (/\b403\b/.test(lower) || lower.includes('permission') || lower.includes('forbidden')) {
    return formatGroqHttpError(403, cleaned, keyToRedact, modelId);
  }
  if (/\b404\b/.test(lower) || lower.includes('model_not_found') || lower.includes('does not exist')) {
    return formatGroqHttpError(404, cleaned, keyToRedact, modelId);
  }
  if (/\b413\b/.test(lower) || lower.includes('payload too large') || lower.includes('request entity too large')) {
    return formatGroqHttpError(413, cleaned, keyToRedact, modelId);
  }
  if (/\b429\b/.test(lower) || lower.includes('rate limit') || lower.includes('rate_limit_exceeded')) {
    return formatGroqHttpError(429, cleaned, keyToRedact, modelId);
  }
  if (/\b503\b/.test(lower) || lower.includes('service unavailable') || lower.includes('overloaded')) {
    return formatGroqHttpError(503, cleaned, keyToRedact, modelId);
  }

  return cleaned;
}
