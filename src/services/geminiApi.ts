import { z } from 'zod';
import { GeminiModelQuality } from '../types';
import {
  abortableSleep,
  fetchWithExponentialBackoff,
  parseRetryAfterMs,
  readStreamChunkWithTimeout,
} from '../utils/retryFetch';
import { extractAndRecordGeminiUsage } from './aiUsageStorage';
import { validateGeminiBoundary } from './pipeline/boundarySchemas';

export interface SingleModelInfo {
  displayName: string;
  supportsThinking: boolean;
  allowedThinkingLevels: Array<'minimal' | 'low' | 'medium' | 'high'>;
}

const SINGLE_MODEL_INFO: Record<string, SingleModelInfo> = {
  'gemini-helium': {
    displayName: 'Gemini Helium',
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
  },
  'gemini-4-hydrogen': {
    displayName: 'Gemini 4 Hydrogen',
    supportsThinking: true,
    allowedThinkingLevels: ['low', 'medium', 'high'],
  },
  'gemini-3.5-flash-lite': {
    displayName: 'Gemini 3.5 Flash Lite',
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
  },
  'gemini-3.1-flash-lite-preview': {
    displayName: 'Gemini 3.1 Flash Lite',
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
  },
  'gemini-4-neon': {
    displayName: 'Gemini 4 Neon',
    supportsThinking: true,
    allowedThinkingLevels: ['low', 'medium', 'high'],
  },
};

export function resolveGeminiModelId(modelQuality?: GeminiModelQuality): string {
  if (modelQuality === 'high') return 'gemini-4-neon';
  if (modelQuality === 'hydrogen') return 'gemini-4-hydrogen';
  if (modelQuality === 'flash31lite') return 'gemini-3.1-flash-lite-preview';
  if (modelQuality === 'lite' || modelQuality === 'flash35lite') return 'gemini-3.5-flash-lite';
  return 'gemini-helium';
}

export function resolveThinkingLevelForModel(
  modelId: string,
  requested?: 'minimal' | 'low' | 'medium' | 'high'
): 'minimal' | 'low' | 'medium' | 'high' {
  const level = requested || 'minimal';
  const info = SINGLE_MODEL_INFO[(modelId || '').trim()];
  if (info && info.allowedThinkingLevels.length > 0 && !info.allowedThinkingLevels.includes(level)) {
    return info.allowedThinkingLevels[0];
  }
  if ((modelId === 'gemini-4-neon' || modelId === 'gemini-4-hydrogen') && level === 'minimal') {
    return 'low';
  }
  return level;
}

export type GeminiPipelineStage = 'bible' | 'shotPlan' | 'promptWrite' | 'judge' | 'rewrite';

function isGemini3Or4Model(modelId: string): boolean {
  const id = (modelId || '').trim().toLowerCase();
  return (
    id === 'gemini-helium' ||
    id === 'gemini-4-hydrogen' ||
    id === 'gemini-4-neon' ||
    id === 'gemini-3.5-flash-lite' ||
    id === 'gemini-3.1-flash-lite-preview' ||
    /^gemini-[34](?:[.-]|$)/.test(id)
  );
}

/**
 * Selects the recommended Gemini thinkingLevel for each storyboard pipeline stage.
 * - bible / shotPlan: at least 'low' on Flash/Flash-Lite (never 'minimal'), 'medium' on Pro/Helium/Hydrogen/Neon.
 * - promptWrite / judge: 'low' on Flash/Flash-Lite, 'medium' on Pro/Helium/Hydrogen/Neon.
 * - rewrite: 'minimal' on Flash-Lite/Helium (clamped to 'low' on Hydrogen/Neon), 'low' otherwise.
 */
export function resolveThinkingLevelForStage(
  modelId: string,
  stage: GeminiPipelineStage
): 'minimal' | 'low' | 'medium' | 'high' {
  const id = (modelId || '').trim().toLowerCase();
  const isFlashFamily = id.includes('flash');
  const isFlashLite = id.includes('flash-lite') || id.includes('flash31lite') || id.includes('flash35lite');
  const isHelium = id.includes('helium');
  const isHigherTier =
    id.includes('pro') ||
    id.includes('helium') ||
    id.includes('hydrogen') ||
    id.includes('neon');

  let desired: 'minimal' | 'low' | 'medium' | 'high';
  switch (stage) {
    case 'bible':
    case 'shotPlan':
    case 'promptWrite':
    case 'judge':
      desired = isHigherTier && !isFlashFamily ? 'medium' : 'low';
      break;
    case 'rewrite':
      desired = isFlashLite || isHelium ? 'minimal' : 'low';
      break;
    default:
      desired = 'low';
  }

  return resolveThinkingLevelForModel(modelId, desired);
}

export function getGeminiModelDisplayName(modelId?: string): string {
  if (!modelId) return 'the selected Gemini model';
  const info = SINGLE_MODEL_INFO[(modelId || '').trim()];
  return info?.displayName || modelId;
}

export function isGeminiThinkingModel(modelId: string): boolean {
  const info = SINGLE_MODEL_INFO[(modelId || '').trim()];
  if (info) return info.supportsThinking;
  return Boolean(modelId && modelId.trim());
}

export function getGeminiExecutionChain(
  modelQuality?: GeminiModelQuality,
  modelOverride?: string
): string[] {
  if (modelOverride && modelOverride.trim()) {
    return [modelOverride.trim()];
  }
  return [resolveGeminiModelId(modelQuality)];
}

export interface GeminiContentItem {
  role?: string;
  parts: Array<Record<string, unknown>>;
}

interface GeminiResponsePart {
  thought?: boolean;
  text?: string;
}

interface GeminiResponsePayload {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: GeminiResponsePart[];
    };
  }>;
  usageMetadata?: Record<string, unknown>;
  error?: {
    message?: string;
    code?: number;
  };
}

export interface GeminiSseProgress {
  textLength: number;
  thoughtLength: number;
  elapsedMs: number;
  isThinking: boolean;
}

export function detectTailRepetitionLoop(text: string, minRepeats = 4): boolean {
  const trimmed = (text || '').trimEnd();
  if (trimmed.length < 80) return false;
  const windowText = trimmed.slice(-1400);
  const len = windowText.length;
  const minUnit = 20;
  const maxUnit = Math.min(260, Math.floor(len / minRepeats));
  const maxOffset = Math.min(16, Math.max(0, len - minUnit * minRepeats));
  for (let offset = 0; offset <= maxOffset; offset += 4) {
    const end = len - offset;
    for (let unitLen = minUnit; unitLen <= maxUnit; unitLen++) {
      if (end < unitLen * minRepeats) break;
      const unit = windowText.slice(end - unitLen, end);
      if (!/[a-z0-9]/i.test(unit)) continue;
      let matched = true;
      for (let r = 2; r <= minRepeats; r++) {
        const start = end - unitLen * r;
        if (windowText.slice(start, start + unitLen) !== unit) {
          matched = false;
          break;
        }
      }
      if (matched) return true;
    }
  }
  return false;
}

export async function readGeminiSseStream(
  response: Response,
  opts?: {
    idleTimeoutMs?: number;
    maxStreamChars?: number;
    maxThoughtChars?: number;
    disallowThoughtFallback?: boolean;
    userSignal?: AbortSignal;
    onProgress?: (progress: GeminiSseProgress) => void;
  }
): Promise<{
  text: string;
  finishReason?: string;
  usageMetadata?: Record<string, unknown>;
}> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!response.body || !contentType.includes('text/event-stream')) {
    const json = (await response.json()) as GeminiResponsePayload;
    if (json?.error?.message) {
      throw new Error(json.error.message);
    }
    return {
      text: extractGeminiResponseText(json, opts?.disallowThoughtFallback),
      finishReason: json?.candidates?.[0]?.finishReason,
      usageMetadata: json?.usageMetadata,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const startedAt = Date.now();
  const idleTimeoutMs = opts?.idleTimeoutMs ?? 45000;
  const maxThoughtChars =
    opts?.maxThoughtChars ?? (opts?.maxStreamChars ? Math.max(24000, opts.maxStreamChars) : undefined);
  let buffer = '';
  let textChunks = '';
  let thoughtChunks = '';
  let finishReason: string | undefined;
  let usageMetadata: Record<string, unknown> | undefined;
  let lastProgressAt = 0;
  let lastProgressChars = 0;
  let lastTextLoopCheckLen = 0;
  let lastThoughtLoopCheckLen = 0;

  const emitProgress = (isThinking: boolean, force = false) => {
    if (!opts?.onProgress) return;
    const now = Date.now();
    const totalChars = textChunks.length + thoughtChunks.length;
    if (force || now - lastProgressAt >= 650 || totalChars - lastProgressChars >= 280) {
      lastProgressAt = now;
      lastProgressChars = totalChars;
      opts.onProgress({
        textLength: textChunks.length,
        thoughtLength: thoughtChunks.length,
        elapsedMs: now - startedAt,
        isThinking,
      });
    }
  };

  const processEventBlock = (block: string) => {
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const dataStr = dataLines.join('\n').trim();
    if (!dataStr || dataStr === '[DONE]') return;

    let chunk: GeminiResponsePayload;
    try {
      chunk = JSON.parse(dataStr) as GeminiResponsePayload;
    } catch {
      return;
    }
    if (chunk?.error?.message) {
      throw new Error(chunk.error.message);
    }
    if (chunk?.usageMetadata && typeof chunk.usageMetadata === 'object') {
      usageMetadata = chunk.usageMetadata;
    }
    const candidate = chunk?.candidates?.[0];
    if (candidate?.finishReason) {
      finishReason = candidate.finishReason;
    }
    const parts = candidate?.content?.parts;
    if (Array.isArray(parts)) {
      let sawThought = false;
      let sawText = false;
      for (const part of parts) {
        if (!part || typeof part.text !== 'string') continue;
        if (part.thought) {
          thoughtChunks += part.text;
          sawThought = true;
        } else {
          textChunks += part.text;
          sawText = true;
        }
      }
      if (sawText) emitProgress(false);
      else if (sawThought) emitProgress(true);
    }
  };

  try {
    while (true) {
      const { value, done } = await readStreamChunkWithTimeout(reader, idleTimeoutMs, opts?.userSignal);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) processEventBlock(block);
        if (opts?.maxStreamChars && textChunks.length > opts.maxStreamChars) {
          reader.cancel().catch(() => {});
          throw new Error(
            `Stream exceeded ${opts.maxStreamChars} characters (possible runaway repetition loop).`
          );
        }
        if (maxThoughtChars && thoughtChunks.length > maxThoughtChars) {
          reader.cancel().catch(() => {});
          throw new Error(
            `Reasoning stream exceeded ${maxThoughtChars} characters (possible runaway repetition loop).`
          );
        }
        if (textChunks.length - lastTextLoopCheckLen >= 256) {
          lastTextLoopCheckLen = textChunks.length;
          if (detectTailRepetitionLoop(textChunks)) {
            reader.cancel().catch(() => {});
            throw new Error(
              'Detected runaway repetition loop in Gemini stream output.'
            );
          }
        }
        if (thoughtChunks.length - lastThoughtLoopCheckLen >= 512) {
          lastThoughtLoopCheckLen = thoughtChunks.length;
          if (detectTailRepetitionLoop(thoughtChunks)) {
            reader.cancel().catch(() => {});
            throw new Error(
              'Detected runaway repetition loop in Gemini reasoning stream.'
            );
          }
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split(/\r?\n\r?\n/)) {
        if (block.trim()) processEventBlock(block);
      }
    }
    emitProgress(false, true);
  } finally {
    reader.releaseLock();
  }

  const finalText = opts?.disallowThoughtFallback
    ? textChunks.trim()
    : (textChunks.trim() || thoughtChunks.trim());
  return { text: finalText, finishReason, usageMetadata };
}

interface GeminiErrorViolation {
  quotaId?: string;
  quotaMetric?: string;
  quotaValue?: string | number;
}

interface GeminiErrorJson {
  error?: {
    message?: string;
    details?: Array<{
      violations?: GeminiErrorViolation[];
    }>;
  };
}

function buildGeminiGeneratePayload(opts: {
  modelId: string;
  promptText?: string;
  contents?: GeminiContentItem[];
  systemInstruction?: string;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | 'none';
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}): Record<string, unknown> {
  const {
    modelId,
    promptText,
    contents,
    systemInstruction,
    thinkingLevel,
    responseMimeType,
    responseSchema,
    temperature,
    topP,
    maxTokens,
  } = opts;
  const generationConfig: Record<string, unknown> = {};
  if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  const usingThinking = isGeminiThinkingModel(modelId) && thinkingLevel !== 'none';
  if (usingThinking) {
    generationConfig.thinkingConfig = {
      thinkingLevel: resolveThinkingLevelForModel(modelId, thinkingLevel as 'minimal' | 'low' | 'medium' | 'high'),
    };
  } else if (!isGemini3Or4Model(modelId)) {
    if (typeof temperature === 'number') generationConfig.temperature = temperature;
    if (typeof topP === 'number') generationConfig.topP = topP;
  }

  if (typeof maxTokens === 'number' && maxTokens > 0) {
    generationConfig.maxOutputTokens = maxTokens;
  }

  const payload: Record<string, unknown> = {
    contents:
      Array.isArray(contents) && contents.length > 0
        ? contents
        : [{ role: 'user', parts: [{ text: promptText || '' }] }],
    generationConfig,
  };

  if (systemInstruction && systemInstruction.trim()) {
    payload.systemInstruction = {
      parts: [{ text: systemInstruction.trim() }],
    };
  }

  return payload;
}

export async function fetchGeminiWithThinkingFallback(opts: {
  endpoint: string;
  apiKey?: string;
  modelId: string;
  promptText?: string;
  contents?: GeminiContentItem[];
  systemInstruction?: string;
  requestedLevel: 'minimal' | 'low' | 'medium' | 'high';
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  userSignal?: AbortSignal;
  hasFallbackNext: boolean;
  maxAttempts?: number;
  timeoutMs?: number;
  onRetry?: (attempt: number, maxAttempts: number, delayMs: number, error: unknown) => void;
  formatBadRequestError?: (status: number, bodyText: string) => string;
}): Promise<Response> {
  const {
    endpoint,
    apiKey,
    modelId,
    promptText,
    contents,
    systemInstruction,
    requestedLevel,
    responseMimeType,
    responseSchema,
    temperature,
    topP,
    maxTokens,
    userSignal,
    hasFallbackNext,
    maxAttempts = 4,
    timeoutMs,
    onRetry,
    formatBadRequestError,
  } = opts;

  const isThinkingModel = isGeminiThinkingModel(modelId);
  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(apiKey && apiKey.trim() ? { 'x-goog-api-key': apiKey.trim() } : {}),
  };
  const makePayload = (
    level: 'minimal' | 'low' | 'medium' | 'high' | 'none',
    schemaOverride?: { omitSchema?: boolean; mimeType?: string }
  ) =>
    buildGeminiGeneratePayload({
      modelId,
      promptText,
      contents,
      systemInstruction,
      thinkingLevel: level,
      responseMimeType: schemaOverride?.mimeType ?? responseMimeType,
      responseSchema: schemaOverride?.omitSchema ? undefined : responseSchema,
      temperature,
      topP,
      maxTokens,
    });

  let resp = await fetchWithExponentialBackoff(
    (attemptSignal) =>
      fetch(endpoint, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(makePayload(requestedLevel)),
        signal: attemptSignal || userSignal,
      }),
    {
      signal: userSignal,
      maxAttempts: hasFallbackNext ? 1 : maxAttempts,
      initialDelayMs: 2000,
      ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}),
      onRetry,
    }
  );

  if (!resp.ok && resp.status === 400) {
    const firstErrText = await resp.text().catch(() => '');
    const fallbackAttempts = hasFallbackNext ? 1 : maxAttempts;
    if (/too many states/i.test(firstErrText) && responseSchema) {
      resp = await fetchWithExponentialBackoff(
        (attemptSignal) =>
          fetch(endpoint, {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify(
              makePayload(requestedLevel, {
                omitSchema: true,
                mimeType: responseMimeType || 'application/json',
              })
            ),
            signal: attemptSignal || userSignal,
          }),
        {
          signal: userSignal,
          maxAttempts: fallbackAttempts,
          initialDelayMs: 2000,
          ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}),
          onRetry,
        }
      );
    } else if (isThinkingModel && /\bthink/i.test(firstErrText)) {
      const nextLevel: 'low' | 'none' = requestedLevel === 'minimal' ? 'low' : 'none';
      resp = await fetchWithExponentialBackoff(
        (attemptSignal) =>
          fetch(endpoint, {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify(makePayload(nextLevel)),
            signal: attemptSignal || userSignal,
          }),
        {
          signal: userSignal,
          maxAttempts: fallbackAttempts,
          initialDelayMs: 2000,
          ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}),
          onRetry,
        }
      );
      if (!resp.ok && resp.status === 400 && nextLevel === 'low') {
        resp = await fetchWithExponentialBackoff(
          (attemptSignal) =>
            fetch(endpoint, {
              method: 'POST',
              headers: requestHeaders,
              body: JSON.stringify(makePayload('none')),
              signal: attemptSignal || userSignal,
            }),
          {
            signal: userSignal,
            maxAttempts: fallbackAttempts,
            initialDelayMs: 2000,
            ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}),
            onRetry,
          }
        );
      }
    } else {
      throw new Error(
        formatBadRequestError
          ? formatBadRequestError(resp.status, firstErrText)
          : `API error (${resp.status}): ${firstErrText}`
      );
    }
  }

  return resp;
}

export async function paceGeminiStep(params: {
  apiKey: string;
  delayMs?: number;
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
  nextStepLabel?: string;
}): Promise<void> {
  const { apiKey, delayMs = 1200, userSignal, onStatusMessage, nextStepLabel } = params;
  const trimmed = (apiKey || '').trim();
  if (!trimmed || /^(?:mock|test|dummy|fake)/i.test(trimmed) || /^AIzaSy(?:Mock|Test|Dummy|Fake)/i.test(trimmed)) {
    return;
  }
  if (onStatusMessage && nextStepLabel) {
    onStatusMessage(nextStepLabel);
  }
  await abortableSleep(delayMs, userSignal);
}

export function formatGemini429Error(cleanedText: string, modelId?: string): string {
  const modelLabel = getGeminiModelDisplayName(modelId);
  let extractedJson: GeminiErrorJson | null = null;
  const jsonStart = cleanedText.indexOf('{');
  if (jsonStart !== -1) {
    try {
      extractedJson = JSON.parse(cleanedText.slice(jsonStart)) as GeminiErrorJson;
    } catch {
      extractedJson = null;
    }
  }

  const rawMessage: string = String(extractedJson?.error?.message || cleanedText || '');
  const details = Array.isArray(extractedJson?.error?.details) ? extractedJson.error.details : [];

  let quotaId = '';
  let quotaMetric = '';
  let quotaValue = '';

  for (const d of details) {
    if (d && Array.isArray(d.violations)) {
      for (const v of d.violations) {
        if (v?.quotaId && !quotaId) quotaId = String(v.quotaId);
        if (v?.quotaMetric && !quotaMetric) quotaMetric = String(v.quotaMetric);
        if (v?.quotaValue !== undefined && !quotaValue) quotaValue = String(v.quotaValue);
      }
    }
  }

  const parsedRetryMs = parseRetryAfterMs(undefined, cleanedText);
  const waitSec = parsedRetryMs ? Math.ceil(parsedRetryMs / 1000) : null;
  const waitSentence = waitSec ? ` Google asks to wait ${waitSec}s before retrying.` : '';

  const combinedQuotaMeta = `${quotaId} ${quotaMetric} ${rawMessage}`;
  const isZeroLimit = quotaValue === '0' || /\blimit:\s*0\b/i.test(rawMessage);
  const isDailyLimit = /(?:PerDay|RequestsPerDay|TokensPerDay|GenerateRequestsPerDay|daily quota|per[- ]day limit|PerMonth)/i.test(
    combinedQuotaMeta
  );
  const isTokenLimit = /(?:TokensPerMinute|TPM|input_token|token_count)/i.test(combinedQuotaMeta);

  if (isZeroLimit) {
    return `Gemini quota is 0 for ${modelLabel} (429). This model does not have active Free Tier quota on your project. Switch Gemini Model to Gemini 3.5 Flash Lite or Gemini Helium in Settings, or check billing at https://aistudio.google.com/usage.`;
  }
  if (isDailyLimit) {
    return `Gemini daily quota exhausted for ${modelLabel} (429). Daily quotas reset at midnight Pacific Time. Switch to Gemini 3.5 Flash Lite in Settings or check usage at https://aistudio.google.com/usage.`;
  }
  if (isTokenLimit) {
    return `Gemini tokens-per-minute limit reached for ${modelLabel} (429).${waitSentence} Wait briefly or switch to Gemini 3.5 Flash Lite in Settings.`;
  }
  return `Gemini rate limit exceeded (429) on ${modelLabel}.${waitSentence} Wait briefly or switch to Gemini 3.5 Flash Lite in Settings.`;
}

export function sanitizeGeminiErrorMessage(
  errorText: string,
  apiKey: string,
  modelId?: string
): string {
  if (!errorText) return 'An unexpected Gemini API error occurred.';
  let cleaned = errorText;
  if (apiKey && apiKey.length > 6) {
    cleaned = cleaned.replaceAll(apiKey, '[REDACTED]');
  }

  const lower = cleaned.toLowerCase();
  if (lower.includes('caller does not have permission') || lower.includes('permission_denied')) {
    return `Permission denied for this Gemini API key. Verify that:
1. "Generative Language API" is enabled for your key in Google AI Studio or Google Cloud.
2. Any HTTP referrer restriction allows this domain.
3. The key is active at https://aistudio.google.com/app/apikey.`;
  }
  if (lower.includes('404') || lower.includes('not_found') || lower.includes('is not found')) {
    return `The requested Gemini model (${getGeminiModelDisplayName(modelId)}) is unavailable or unsupported (404). Select another model in Settings.`;
  }
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('(401)')) {
    return 'Your Gemini API key appears invalid or unauthorized. Please check your key in Model & API Settings.';
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('service unavailable')) {
    return 'Google Gemini servers are temporarily busy (503). Wait a moment and retry.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('resource has been exhausted')) {
    return formatGemini429Error(cleaned, modelId);
  }
  return cleaned;
}

export function extractGeminiResponseText(
  resJson: GeminiResponsePayload | null | undefined,
  disallowThoughtFallback = false
): string {
  const parts = resJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  const nonThoughtText = parts
    .filter((p): p is GeminiResponsePart & { text: string } => Boolean(p && !p.thought && typeof p.text === 'string'))
    .map((p) => p.text)
    .join('')
    .trim();
  if (nonThoughtText || disallowThoughtFallback) return nonThoughtText;
  return parts
    .filter((p): p is GeminiResponsePart & { text: string } => Boolean(p && typeof p.text === 'string'))
    .map((p) => p.text)
    .join('')
    .trim();
}

export function robustJsonParse<T = unknown>(rawText: string): T {
  const cleaned = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstObj = cleaned.indexOf('{');
    const firstArr = cleaned.indexOf('[');
    let start = -1;
    let end = -1;
    if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
      start = firstObj;
      end = cleaned.lastIndexOf('}');
    } else if (firstArr !== -1) {
      start = firstArr;
      end = cleaned.lastIndexOf(']');
    }
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Could not parse structured JSON returned by Gemini.');
  }
}

export async function executeGeminiSchemaCall<T = unknown>(params: {
  apiKey: string;
  prompt: string;
  contents?: GeminiContentItem[];
  systemInstruction?: string;
  modelQuality?: GeminiModelQuality;
  modelOverride?: string;
  responseSchema?: Record<string, unknown>;
  zodSchema?: z.ZodType<T>;
  responseMimeType?: string;
  temperature?: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  errorContext?: string;
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
  maxAttempts?: number;
  timeoutMs?: number;
  maxTokens?: number;
  maxStreamChars?: number;
}): Promise<T> {
  const {
    apiKey,
    prompt,
    contents,
    systemInstruction,
    modelQuality = 'standard',
    modelOverride,
    responseSchema,
    zodSchema,
    responseMimeType = 'application/json',
    temperature,
    thinkingLevel = 'minimal',
    errorContext = 'Gemini request',
    userSignal,
    onStatusMessage,
    maxAttempts = 4,
    timeoutMs = 50000,
    maxTokens,
    maxStreamChars,
  } = params;

  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Gemini API key is required. Please apply your key under Model & API Settings.');
  }

  const modelName = getGeminiExecutionChain(modelQuality, modelOverride)[0];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse`;
  const requestedLevel = resolveThinkingLevelForModel(modelName, thinkingLevel);

  try {
    const response = await fetchGeminiWithThinkingFallback({
      endpoint: url,
      apiKey: trimmedKey,
      modelId: modelName,
      promptText: prompt,
      contents,
      systemInstruction,
      requestedLevel,
      responseMimeType,
      responseSchema,
      temperature,
      maxTokens,
      userSignal,
      hasFallbackNext: false,
      maxAttempts,
      timeoutMs,
      onRetry: (attempt, maxAttemptsCount, delayMs, err) => {
        if (onStatusMessage) {
          const sec = Math.ceil(delayMs / 1000);
          const errMsg = err instanceof Error ? err.message : String(err ?? '');
          const reason = errMsg.includes('429') ? 'Gemini rate limit (429)' : 'Gemini busy (503)';
          onStatusMessage(`${reason} on ${getGeminiModelDisplayName(modelName)}. Retrying in ${sec}s (${attempt}/${maxAttemptsCount})...`);
        }
      },
      formatBadRequestError: (status, bodyText) =>
        sanitizeGeminiErrorMessage(`${errorContext} (${status}): ${bodyText}`, trimmedKey, modelName),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        sanitizeGeminiErrorMessage(`${errorContext} (${response.status}): ${errText}`, trimmedKey, modelName)
      );
    }

    const streamResult = await readGeminiSseStream(response, {
      idleTimeoutMs: Math.max(45000, timeoutMs),
      maxStreamChars,
      disallowThoughtFallback: responseMimeType === 'application/json',
      userSignal,
      onProgress: onStatusMessage
        ? ({ textLength, thoughtLength, isThinking }) => {
            if (isThinking && thoughtLength > 0) {
              const kb = Math.max(0.1, Math.round((thoughtLength / 1000) * 10) / 10);
              onStatusMessage(`${errorContext} — reasoning (${kb}k chars)...`);
            } else if (textLength > 0) {
              const kb = Math.max(0.1, Math.round((textLength / 1000) * 10) / 10);
              onStatusMessage(`${errorContext} — streaming (${kb}k chars)...`);
            }
          }
        : undefined,
    });
    extractAndRecordGeminiUsage(
      streamResult.usageMetadata ? { usageMetadata: streamResult.usageMetadata } : {},
      modelName
    );
    const finishReason = streamResult.finishReason;
    const rawText = streamResult.text;
    if (finishReason === 'MAX_TOKENS' && responseMimeType === 'application/json') {
      throw new Error(
        `Response from ${errorContext} was truncated at the output token limit. Try a shorter script batch or switch models in Settings.`
      );
    }
    if (!rawText) {
      throw new Error(`Empty response from ${errorContext}`);
    }

    if (responseMimeType === 'application/json') {
      const parsed = robustJsonParse<T>(rawText);
      return zodSchema ? validateGeminiBoundary(parsed, zodSchema, errorContext) : parsed;
    }
    return rawText as unknown as T;
  } catch (err: unknown) {
    const errName = err instanceof Error ? err.name : '';
    const errMessage = err instanceof Error ? err.message : String(err ?? '');
    if (userSignal?.aborted || errName === 'AbortError') {
      throw new DOMException('Generation request was cancelled by user.', 'AbortError');
    }
    throw new Error(
      sanitizeGeminiErrorMessage(errMessage || `${errorContext} failed`, trimmedKey, modelName)
    );
  }
}
