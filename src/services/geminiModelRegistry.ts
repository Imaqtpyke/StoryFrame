import { GeminiModelQuality, GeminiPipelineTask, TaskModelOverrides } from '../types';

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface GeminiModelCapabilities {
  id: string;
  displayName: string;
  freeTier: boolean;
  supportsThinking: boolean;
  allowedThinkingLevels: ThinkingLevel[];
  supportsComplexSchema: boolean;
  supportsMultimodal: boolean;
  roleSummary: string;
}

export const GEMINI_MODEL_CATALOG: Record<string, GeminiModelCapabilities> = {
  'gemini-4-hydrogen': {
    id: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    freeTier: true,
    supportsThinking: true,
    allowedThinkingLevels: ['low', 'medium', 'high'],
    supportsComplexSchema: true,
    supportsMultimodal: true,
    roleSummary: 'Strongest free reasoning for Story Bible locks & continuity audits',
  },
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    displayName: 'Gemini 3.8 Flash',
    freeTier: true,
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    supportsComplexSchema: true,
    supportsMultimodal: true,
    roleSummary: 'Fast creative workhorse for scene batch prompt writing & vision',
  },
  'gemini-3.6-flash': {
    id: 'gemini-3.6-flash',
    displayName: 'Gemini 3.6 Flash',
    freeTier: true,
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    supportsComplexSchema: true,
    supportsMultimodal: true,
    roleSummary: 'Balanced Flash fallback for scene writing & multimodal chat',
  },
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    freeTier: true,
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    supportsComplexSchema: false,
    supportsMultimodal: true,
    roleSummary: 'Ultra-fast free model for Quick Rewrite & lightweight chat',
  },
  'gemini-3.1-flash-lite': {
    id: 'gemini-3.1-flash-lite',
    displayName: 'Gemini 3.1 Flash Lite',
    freeTier: true,
    supportsThinking: true,
    allowedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    supportsComplexSchema: false,
    supportsMultimodal: true,
    roleSummary: 'Legacy lightweight free-tier fallback',
  },
  'gemini-3.1-pro-preview': {
    id: 'gemini-3.1-pro-preview',
    displayName: 'Gemini 3.1 Pro Preview',
    freeTier: false,
    supportsThinking: true,
    allowedThinkingLevels: ['low', 'medium', 'high'],
    supportsComplexSchema: true,
    supportsMultimodal: true,
    roleSummary: 'Paid-tier high-reasoning preview model',
  },
};

export const TASK_LABELS: Record<GeminiPipelineTask, string> = {
  story_bible: 'Story Bible & Locks',
  scene_writer: 'Scene Prompt Writing',
  continuity_repair: 'Continuity Audit & Repair',
  beat_rewrite: 'Quick Beat Rewrite',
  assistant_text: 'Assistant Chat',
  assistant_multimodal: 'Reference Image & Video Analysis',
};

export const AUTO_TASK_CHAINS: Record<GeminiPipelineTask, string[]> = {
  story_bible: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  scene_writer: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  continuity_repair: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'],
  beat_rewrite: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'],
  assistant_text: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'],
  assistant_multimodal: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
};

export function getTaskSelectableModels(_task?: GeminiPipelineTask): GeminiModelCapabilities[] {
  return Object.values(GEMINI_MODEL_CATALOG);
}

export type ModelHealthFailureReason = 'not_found' | 'zero_quota' | 'daily_quota' | 'rate_limit' | 'overloaded';

interface ModelHealthEntry {
  reason: ModelHealthFailureReason;
  expiresAt: number;
  stickyPermanent: boolean;
}

const sessionModelHealth = new Map<string, ModelHealthEntry>();

export function resetModelHealthCache(): void {
  sessionModelHealth.clear();
}

export function markModelUnhealthy(
  modelId: string,
  reason: ModelHealthFailureReason,
  retryAfterMs?: number
): void {
  const clean = (modelId || '').trim();
  if (!clean) return;
  const now = Date.now();
  if (reason === 'not_found' || reason === 'zero_quota') {
    sessionModelHealth.set(clean, {
      reason,
      expiresAt: Number.POSITIVE_INFINITY,
      stickyPermanent: true,
    });
    return;
  }
  if (reason === 'daily_quota') {
    sessionModelHealth.set(clean, {
      reason,
      expiresAt: now + 60 * 60 * 1000,
      stickyPermanent: false,
    });
    return;
  }
  const cooldownMs =
    typeof retryAfterMs === 'number' && retryAfterMs > 0
      ? Math.min(Math.max(retryAfterMs, 10_000), 60_000)
      : 25_000;
  sessionModelHealth.set(clean, {
    reason,
    expiresAt: now + cooldownMs,
    stickyPermanent: false,
  });
}

export function getModelHealthStatus(modelId: string): ModelHealthEntry | null {
  const clean = (modelId || '').trim();
  if (!clean) return null;
  const entry = sessionModelHealth.get(clean);
  if (!entry) return null;
  if (!entry.stickyPermanent && Date.now() >= entry.expiresAt) {
    sessionModelHealth.delete(clean);
    return null;
  }
  return entry;
}

export function isModelHealthy(modelId: string): boolean {
  return getModelHealthStatus(modelId) === null;
}

export function prioritizeHealthyModels(
  chain: string[],
  stickyPreferredModel?: string
): string[] {
  const deduped: string[] = [];
  if (stickyPreferredModel && stickyPreferredModel.trim()) {
    deduped.push(stickyPreferredModel.trim());
  }
  for (const id of chain) {
    const clean = (id || '').trim();
    if (clean && !deduped.includes(clean)) {
      deduped.push(clean);
    }
  }
  if (deduped.length <= 1) return deduped;

  const healthy = deduped.filter((id) => isModelHealthy(id));
  if (healthy.length > 0) {
    const temporaryCooldown = deduped.filter((id) => {
      const status = getModelHealthStatus(id);
      return status !== null && !status.stickyPermanent;
    });
    return [...healthy, ...temporaryCooldown];
  }

  // All models had an entry: pick non-permanent models sorted by earliest expiry, else fallback to original list
  const nonPermanent = deduped
    .filter((id) => {
      const status = getModelHealthStatus(id);
      return !status || !status.stickyPermanent;
    })
    .sort((a, b) => {
      const ea = getModelHealthStatus(a)?.expiresAt ?? 0;
      const eb = getModelHealthStatus(b)?.expiresAt ?? 0;
      return ea - eb;
    });
  return nonPermanent.length > 0 ? nonPermanent : [deduped[0]];
}

export function getEarliestRecoveryCooldown(
  chain: string[]
): { modelId: string; waitMs: number } | null {
  if (!Array.isArray(chain) || chain.length === 0) return null;
  const now = Date.now();
  let best: { modelId: string; waitMs: number } | null = null;
  for (const id of chain) {
    const entry = getModelHealthStatus(id);
    if (!entry) return null; // At least one model is healthy right now
    if (entry.stickyPermanent || entry.reason === 'daily_quota') continue;
    const waitMs = Math.max(0, entry.expiresAt - now);
    if (waitMs > 0 && waitMs <= 45_000 && (!best || waitMs < best.waitMs)) {
      best = { modelId: id, waitMs };
    }
  }
  return best;
}

export function getModelCapabilities(modelId: string): GeminiModelCapabilities | undefined {
  return GEMINI_MODEL_CATALOG[(modelId || '').trim()];
}

export function getTaskModelChain(
  modelQuality?: GeminiModelQuality,
  task?: GeminiPipelineTask,
  taskOverrides?: TaskModelOverrides,
  stickyPreferredModel?: string
): string[] {
  if (modelQuality === 'auto') {
    const targetTask: GeminiPipelineTask = task || 'story_bible';
    const baseChain = AUTO_TASK_CHAINS[targetTask] || AUTO_TASK_CHAINS.story_bible;
    const customPrimary = taskOverrides?.[targetTask]?.trim();
    const combined = customPrimary ? [customPrimary, ...baseChain] : [...baseChain];
    return prioritizeHealthyModels(combined, stickyPreferredModel);
  }

  if (modelQuality === 'high') return ['gemini-3.1-pro-preview'];
  if (modelQuality === 'lite') return ['gemini-3.1-flash-lite'];
  return ['gemini-4-hydrogen'];
}

export function getAutoRoutingSummaryText(taskOverrides?: TaskModelOverrides): string {
  const bibleId = taskOverrides?.story_bible?.trim() || AUTO_TASK_CHAINS.story_bible[0];
  const writerId = taskOverrides?.scene_writer?.trim() || AUTO_TASK_CHAINS.scene_writer[0];
  const repairId = taskOverrides?.continuity_repair?.trim() || AUTO_TASK_CHAINS.continuity_repair[0];
  const rewriteId = taskOverrides?.beat_rewrite?.trim() || AUTO_TASK_CHAINS.beat_rewrite[0];
  const shortLabel = (id: string) =>
    (GEMINI_MODEL_CATALOG[id]?.displayName || id).replace(/^Gemini\s+/i, '');
  return `Bible: ${shortLabel(bibleId)} · Writer: ${shortLabel(writerId)} · Audit: ${shortLabel(repairId)} · Quick: ${shortLabel(rewriteId)}`;
}
