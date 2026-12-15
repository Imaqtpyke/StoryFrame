import { GeminiModelQuality, GeminiPipelineTask, TaskModelOverrides } from '../types';
import {
  abortableSleep,
  fetchWithExponentialBackoff,
  parseRetryAfterMs,
} from '../utils/retryFetch';
import { extractAndRecordGeminiUsage } from './aiUsageStorage';
import {
  getEarliestRecoveryCooldown,
  getModelCapabilities,
  getTaskModelChain,
  markModelUnhealthy,
  ModelHealthFailureReason,
} from './geminiModelRegistry';

export function resolveGeminiModelId(
  modelQuality?: GeminiModelQuality,
  task?: GeminiPipelineTask,
  taskOverrides?: TaskModelOverrides
): string {
  if (modelQuality === 'auto') {
    return getTaskModelChain('auto', task, taskOverrides)[0] || 'gemini-4-hydrogen';
  }
  if (modelQuality === 'high') return 'gemini-3.1-pro-preview';
  if (modelQuality === 'lite') return 'gemini-3.1-flash-lite';
  return 'gemini-4-hydrogen';
}

export function resolveThinkingLevelForModel(
  modelId: string,
  requested?: 'minimal' | 'low' | 'medium' | 'high'
): 'minimal' | 'low' | 'medium' | 'high' {
  const level = requested || 'minimal';
  const caps = getModelCapabilities(modelId);
  if (caps && caps.allowedThinkingLevels.length > 0 && !caps.allowedThinkingLevels.includes(level)) {
    return caps.allowedThinkingLevels[0];
  }
  if ((modelId === 'gemini-3.1-pro-preview' || modelId === 'gemini-4-hydrogen') && level === 'minimal') {
    return 'low';
  }
  return level;
}

export function getGeminiModelDisplayName(modelId?: string): string {
  if (!modelId) return 'the selected Gemini model';
  const caps = getModelCapabilities(modelId);
  if (caps?.displayName) return caps.displayName;
  return modelId;
}

export function isGeminiThinkingModel(modelId: string): boolean {
  const caps = getModelCapabilities(modelId);
  if (caps) return caps.supportsThinking;
  return (
    modelId === 'gemini-4-hydrogen' ||
    modelId === 'gemini-3.8-flash' ||
    modelId === 'gemini-3.6-flash' ||
    modelId === 'gemini-3.5-flash-lite' ||
    modelId === 'gemini-3.1-pro-preview' ||
    modelId === 'gemini-3.1-flash-lite'
  );
}

export function getGeminiExecutionChain(
  modelQuality?: GeminiModelQuality,
  modelOverride?: string,
  task?: GeminiPipelineTask,
  taskOverrides?: TaskModelOverrides,
  stickyPreferredModel?: string
): string[] {
  if (modelOverride && modelOverride.trim()) {
    return [modelOverride.trim()];
  }
  return getTaskModelChain(modelQuality, task, taskOverrides, stickyPreferredModel);
}

function buildGeminiGeneratePayload(opts: {
  modelId: string;
  promptText?: string;
  contents?: any[];
  systemInstruction?: string;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | 'none';
  responseMimeType?: string;
  responseSchema?: Record<string, any>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}): Record<string, any> {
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
  const generationConfig: Record<string, any> = {};
  if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  const usingThinking = isGeminiThinkingModel(modelId) && thinkingLevel !== 'none';
  if (usingThinking) {
    generationConfig.thinkingConfig = {
      thinkingLevel: resolveThinkingLevelForModel(modelId, thinkingLevel as 'minimal' | 'low' | 'medium' | 'high'),
    };
  } else {
    if (typeof temperature === 'number') generationConfig.temperature = temperature;
    if (typeof topP === 'number') generationConfig.topP = topP;
  }

  if (typeof maxTokens === 'number' && maxTokens > 0) {
    generationConfig.maxOutputTokens = maxTokens;
  }

  const payload: Record<string, any> = {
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
  contents?: any[];
  systemInstruction?: string;
  requestedLevel: 'minimal' | 'low' | 'medium' | 'high';
  responseMimeType?: string;
  responseSchema?: Record<string, any>;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  userSignal?: AbortSignal;
  hasFallbackNext: boolean;
  maxAttempts?: number;
  timeoutMs?: number;
  onRetry?: (attempt: number, maxAttempts: number, delayMs: number, error: any) => void;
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
  const makePayload = (level: 'minimal' | 'low' | 'medium' | 'high' | 'none') =>
    buildGeminiGeneratePayload({
      modelId,
      promptText,
      contents,
      systemInstruction,
      thinkingLevel: level,
      responseMimeType,
      responseSchema,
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

  if (!resp.ok && resp.status === 400 && isThinkingModel) {
    const firstErrText = await resp.text().catch(() => '');
    if (/\bthink/i.test(firstErrText)) {
      const nextLevel: 'low' | 'none' = requestedLevel === 'minimal' ? 'low' : 'none';
      resp = await fetchWithExponentialBackoff(
        (attemptSignal) =>
          fetch(endpoint, {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify(makePayload(nextLevel)),
            signal: attemptSignal || userSignal,
          }),
        { signal: userSignal, maxAttempts: 3, ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}) }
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
          { signal: userSignal, maxAttempts: 3, ...(typeof timeoutMs === 'number' ? { timeoutMs } : {}) }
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

function isRetryableBusyStatusOrError(status?: number, errMessage?: string): boolean {
  if (typeof status === 'number') {
    if (status === 503 || status === 429 || status === 404 || status >= 500) return true;
  }
  const msg = String(errMessage || '').toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('overloaded') ||
    msg.includes('service unavailable') ||
    msg.includes('temporarily busy') ||
    msg.includes('timed out') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('resource_exhausted')
  );
}

export function classifyModelHealthFailure(
  status?: number,
  errText?: string
): { reason: ModelHealthFailureReason; retryAfterMs?: number } | null {
  const lower = String(errText || '').toLowerCase();
  if (status === 404 || lower.includes('not_found') || lower.includes('is not found')) {
    return { reason: 'not_found' };
  }
  if (status === 429 || lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    if (/\blimit:\s*0\b/i.test(lower) || /"quotavalue"\s*:\s*"?0"?/i.test(lower)) {
      return { reason: 'zero_quota' };
    }
    if (/(?:perday|requestsperday|tokensperday|generaterequestsperday|daily quota|per[- ]day limit|permonth)/i.test(lower)) {
      return { reason: 'daily_quota' };
    }
    const retryMs = parseRetryAfterMs(undefined, errText);
    return { reason: 'rate_limit', retryAfterMs: retryMs ?? undefined };
  }
  if (status === 503 || (typeof status === 'number' && status >= 500) || lower.includes('503') || lower.includes('overloaded')) {
    return { reason: 'overloaded' };
  }
  return null;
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
  let extractedJson: any = null;
  const jsonStart = cleanedText.indexOf('{');
  if (jsonStart !== -1) {
    try {
      extractedJson = JSON.parse(cleanedText.slice(jsonStart));
    } catch {
      extractedJson = null;
    }
  }

  const rawMessage: string = String(extractedJson?.error?.message || cleanedText || '');
  const details: any[] = Array.isArray(extractedJson?.error?.details) ? extractedJson.error.details : [];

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
    return `Gemini quota is 0 for ${modelLabel} (429). This model does not have active Free Tier quota on your project. Switch Gemini Model to Gemini 3.1 Flash Lite or Gemini 4 Hydrogen in Settings, or check billing at https://aistudio.google.com/usage.`;
  }
  if (isDailyLimit) {
    return `Gemini daily quota exhausted for ${modelLabel} (429). Daily quotas reset at midnight Pacific Time. Switch to Gemini 3.1 Flash Lite in Settings or check usage at https://aistudio.google.com/usage.`;
  }
  if (isTokenLimit) {
    return `Gemini tokens-per-minute limit reached for ${modelLabel} (429).${waitSentence} Wait briefly or switch to Gemini 3.1 Flash Lite in Settings.`;
  }
  return `Gemini rate limit exceeded (429) on ${modelLabel}.${waitSentence} Wait briefly or switch to Gemini 3.1 Flash Lite in Settings.`;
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

export function extractGeminiResponseText(resJson: any): string {
  const parts = resJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  const nonThoughtText = parts
    .filter((p: any) => p && !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('')
    .trim();
  if (nonThoughtText) return nonThoughtText;
  return parts
    .filter((p: any) => p && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('')
    .trim();
}

export function robustJsonParse<T = any>(rawText: string): T {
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

export async function executeGeminiSchemaCall<T = any>(params: {
  apiKey: string;
  prompt: string;
  systemInstruction?: string;
  modelQuality?: GeminiModelQuality;
  task?: GeminiPipelineTask;
  taskOverrides?: TaskModelOverrides;
  stickyPreferredModel?: string;
  modelOverride?: string;
  onModelUsed?: (modelId: string) => void;
  responseSchema?: Record<string, any>;
  responseMimeType?: string;
  temperature?: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  errorContext?: string;
  userSignal?: AbortSignal;
  onStatusMessage?: (msg: string) => void;
  maxAttempts?: number;
  timeoutMs?: number;
}): Promise<T> {
  const {
    apiKey,
    prompt,
    systemInstruction,
    modelQuality = 'standard',
    task,
    taskOverrides,
    stickyPreferredModel,
    modelOverride,
    onModelUsed,
    responseSchema,
    responseMimeType = 'application/json',
    temperature = 0.2,
    thinkingLevel = 'minimal',
    errorContext = 'Gemini request',
    userSignal,
    onStatusMessage,
    maxAttempts = 4,
    timeoutMs = 50000,
  } = params;

  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Gemini API key is required. Please apply your key under Model & API Settings.');
  }

  let modelChain = getGeminiExecutionChain(
    modelQuality,
    modelOverride,
    task,
    taskOverrides,
    stickyPreferredModel
  );
  const isMockOrTestKey =
    /^(?:mock|test|dummy|fake)/i.test(trimmedKey) || /^AIzaSy(?:Mock|Test|Dummy|Fake)/i.test(trimmedKey);
  if (modelQuality === 'auto' && !modelOverride && modelChain.length > 0 && !isMockOrTestKey) {
    const recovery = getEarliestRecoveryCooldown(modelChain);
    if (recovery && recovery.waitMs > 0) {
      const waitSec = Math.ceil(recovery.waitMs / 1000);
      onStatusMessage?.(
        `All Flash models are briefly busy. Waiting ${waitSec}s before resuming on ${getGeminiModelDisplayName(recovery.modelId)}...`
      );
      await abortableSleep(recovery.waitMs, userSignal);
      modelChain = getGeminiExecutionChain(
        modelQuality,
        modelOverride,
        task,
        taskOverrides,
        stickyPreferredModel
      );
    }
  }
  let lastModelName = modelChain[0];
  const attemptNotes: string[] = [];

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const modelName = modelChain[mIdx];
    lastModelName = modelName;
    const hasFallbackNext = mIdx < modelChain.length - 1;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
    const requestedLevel = resolveThinkingLevelForModel(modelName, thinkingLevel);

    try {
      const response = await fetchGeminiWithThinkingFallback({
        endpoint: url,
        apiKey: trimmedKey,
        modelId: modelName,
        promptText: prompt,
        systemInstruction,
        requestedLevel,
        responseMimeType,
        responseSchema,
        temperature,
        userSignal,
        hasFallbackNext,
        maxAttempts,
        timeoutMs,
        onRetry: (attempt, maxAttemptsCount, delayMs, err) => {
          if (onStatusMessage) {
            const sec = Math.ceil(delayMs / 1000);
            const reason = String(err?.message || '').includes('429') ? 'Gemini rate limit (429)' : 'Gemini busy (503)';
            onStatusMessage(`${reason} on ${getGeminiModelDisplayName(modelName)}. Retrying in ${sec}s (${attempt}/${maxAttemptsCount})...`);
          }
        },
        formatBadRequestError: (status, bodyText) =>
          sanitizeGeminiErrorMessage(`${errorContext} (${status}): ${bodyText}`, trimmedKey, modelName),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        if (hasFallbackNext && isRetryableBusyStatusOrError(response.status, errText)) {
          const healthFailure = classifyModelHealthFailure(response.status, errText);
          if (healthFailure) {
            markModelUnhealthy(modelName, healthFailure.reason, healthFailure.retryAfterMs);
          }
          attemptNotes.push(`${getGeminiModelDisplayName(modelName)} (${response.status})`);
          if (onStatusMessage) {
            onStatusMessage(
              `${getGeminiModelDisplayName(modelName)} returned ${response.status}. Switching to ${getGeminiModelDisplayName(modelChain[mIdx + 1])}...`
            );
          }
          continue;
        }
        const formatted = sanitizeGeminiErrorMessage(
          `${errorContext} (${response.status}): ${errText}`,
          trimmedKey,
          modelName
        );
        if (attemptNotes.length > 0) {
          throw new Error(`${errorContext} failed after trying ${[...attemptNotes, `${getGeminiModelDisplayName(modelName)} (${response.status})`].join(' -> ')}. ${formatted}`);
        }
        throw new Error(formatted);
      }

      const json = await response.json();
      extractAndRecordGeminiUsage(json, modelName);
      const rawText = extractGeminiResponseText(json);
      if (!rawText) {
        if (hasFallbackNext) {
          attemptNotes.push(`${getGeminiModelDisplayName(modelName)} (empty)`);
          continue;
        }
        throw new Error(`Empty response from ${errorContext}`);
      }

      if (responseMimeType === 'application/json') {
        try {
          const parsed = robustJsonParse<T>(rawText);
          onModelUsed?.(modelName);
          return parsed;
        } catch (parseErr: any) {
          if (hasFallbackNext) {
            attemptNotes.push(`${getGeminiModelDisplayName(modelName)} (invalid JSON)`);
            if (onStatusMessage) {
              onStatusMessage(
                `${getGeminiModelDisplayName(modelName)} returned malformed JSON. Switching to ${getGeminiModelDisplayName(modelChain[mIdx + 1])}...`
              );
            }
            continue;
          }
          throw parseErr;
        }
      }
      onModelUsed?.(modelName);
      return rawText as unknown as T;
    } catch (err: any) {
      if (userSignal?.aborted || err?.name === 'AbortError') {
        throw new DOMException('Generation request was cancelled by user.', 'AbortError');
      }
      if (hasFallbackNext && isRetryableBusyStatusOrError(undefined, err?.message)) {
        const healthFailure = classifyModelHealthFailure(undefined, err?.message);
        if (healthFailure) {
          markModelUnhealthy(modelName, healthFailure.reason, healthFailure.retryAfterMs);
        }
        attemptNotes.push(`${getGeminiModelDisplayName(modelName)} (busy)`);
        if (onStatusMessage) {
          onStatusMessage(
            `${getGeminiModelDisplayName(modelName)} is busy or timed out. Switching to ${getGeminiModelDisplayName(modelChain[mIdx + 1])}...`
          );
        }
        continue;
      }
      const baseMsg = sanitizeGeminiErrorMessage(err?.message || `${errorContext} failed`, trimmedKey, lastModelName);
      if (attemptNotes.length > 0 && !baseMsg.includes('failed after trying')) {
        throw new Error(`${errorContext} failed after trying ${[...attemptNotes, getGeminiModelDisplayName(lastModelName)].join(' -> ')}. ${baseMsg}`);
      }
      throw new Error(baseMsg);
    }
  }

  throw new Error(sanitizeGeminiErrorMessage(`${errorContext} failed`, trimmedKey, lastModelName));
}
