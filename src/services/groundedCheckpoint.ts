/**
 * Local Checkpoint Persistence for Long-Form Grounded Pipeline
 * Saves Stage 1 (Story Bible), Stage 2 (Beat Plan), and incremental Stage 3/4 scenes
 * to IndexedDB (with localStorage/in-memory fallback) so failed or busy
 * generations can resume directly from the next incomplete scene without hitting 5MB limits.
 */

import { Scene, StoryBible } from '../types';
import { PlannedScene } from './stage2BeatPlan';
import { hashStoryInput } from './bibleCache';
import { getSafeLocalStorage } from './storageUtils';
import {
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutMany,
  isIndexedDbAvailable,
} from './indexedDbStore';

export interface GroundedPipelineCheckpoint {
  key: string;
  totalWords: number;
  updatedAt: number;
  bible?: StoryBible;
  plannedScenes?: PlannedScene[];
  completedScenes: Scene[];
  lastDepicts?: string[];
}

export interface GroundedCheckpointProgress {
  key: string;
  hasBible: boolean;
  totalScenes: number;
  completedScenes: number;
  updatedAt: number;
}

const STORAGE_PREFIX = 'storyframe_grounded_ckpt_v5_';
const CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const memoryFallbackStore = new Map<string, GroundedPipelineCheckpoint>();
let hasLocalMutationBeforeHydrate = false;

function normalizeStyleForKey(style?: string): string {
  return (style || '').trim().toLowerCase().slice(0, 120);
}

export function buildCheckpointKey(
  cleanNarration: string,
  authorNotes: string | undefined,
  format: string,
  generationMode: string,
  modelQuality: string,
  characterStyle?: string,
  targetVideoDuration?: number,
  openingHookPriority?: boolean,
  videoWorkflow?: string,
  videoVoiceoverAudio?: boolean,
  options?: {
    aiProvider?: string;
    groqModel?: string;
    beatMode?: string;
    customScenes?: unknown[];
  }
): string {
  const baseHash = hashStoryInput(cleanNarration, authorNotes, characterStyle);
  const clipTag = generationMode === 'video' && targetVideoDuration ? `_clip${targetVideoDuration}s` : '';
  const providerTag =
    options?.aiProvider && options.aiProvider !== 'gemini'
      ? `_${options.aiProvider}${options.groqModel ? `_${hashStoryInput(options.groqModel)}` : ''}`
      : '';
  const customTag =
    options?.beatMode === 'custom'
      ? `_custom_${hashStoryInput(JSON.stringify(options.customScenes || []))}`
      : '';
  const hookTag = openingHookPriority ? '_hook3s' : '';
  const workflowTag = generationMode === 'video' && videoWorkflow === 'i2v' ? '_i2v' : '';
  const voiceoverTag = generationMode === 'video' && videoVoiceoverAudio ? '_vo' : '';
  return `${baseHash}_${format}_${generationMode}_${modelQuality}_${normalizeStyleForKey(characterStyle)}${clipTag}${providerTag}${customTag}${hookTag}${workflowTag}${voiceoverTag}`;
}

export async function hydrateCheckpointsFromIndexedDB(): Promise<void> {
  if (!isIndexedDbAvailable()) return;

  try {
    const now = Date.now();
    const idbItems = await idbGetAll<GroundedPipelineCheckpoint>('checkpoints');
    const expiredKeys: string[] = [];

    for (const item of idbItems) {
      if (!item || typeof item.updatedAt !== 'number' || now - item.updatedAt > CHECKPOINT_TTL_MS) {
        if (item?.key) expiredKeys.push(item.key);
        continue;
      }
      if (!Array.isArray(item.completedScenes)) {
        item.completedScenes = [];
      }
      if (!hasLocalMutationBeforeHydrate || !memoryFallbackStore.has(item.key)) {
        memoryFallbackStore.set(item.key, item);
      }
    }

    for (const expiredKey of expiredKeys) {
      void idbDelete('checkpoints', expiredKey);
    }

    const storage = getSafeLocalStorage();
    if (storage) {
      const toMigrate: GroundedPipelineCheckpoint[] = [];
      const legacyKeys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(STORAGE_PREFIX)) continue;
        legacyKeys.push(k);
        const raw = storage.getItem(k);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as GroundedPipelineCheckpoint;
          if (!parsed || typeof parsed.updatedAt !== 'number' || now - parsed.updatedAt > CHECKPOINT_TTL_MS) {
            continue;
          }
          if (!Array.isArray(parsed.completedScenes)) {
            parsed.completedScenes = [];
          }
          if (!memoryFallbackStore.has(parsed.key)) {
            memoryFallbackStore.set(parsed.key, parsed);
            toMigrate.push(parsed);
          }
        } catch {
          // Skip invalid checkpoint
        }
      }

      if (toMigrate.length > 0) {
        const persisted = await idbPutMany('checkpoints', toMigrate);
        if (persisted) {
          legacyKeys.forEach((k) => {
            try {
              storage.removeItem(k);
            } catch {
              // Ignore cleanup errors
            }
          });
        }
      } else if (legacyKeys.length > 0) {
        legacyKeys.forEach((k) => {
          try {
            storage.removeItem(k);
          } catch {
            // Ignore cleanup errors
          }
        });
      }
    }
  } catch {
    // Non-fatal: active session fallback remains intact
  }
}

export function getGroundedCheckpoint(key: string): GroundedPipelineCheckpoint | null {
  if (!key) return null;

  const mem = memoryFallbackStore.get(key);
  if (mem) {
    if (Date.now() - mem.updatedAt > CHECKPOINT_TTL_MS) {
      memoryFallbackStore.delete(key);
      if (isIndexedDbAvailable()) {
        void idbDelete('checkpoints', key);
      }
      return null;
    }
    return mem;
  }

  const storage = getSafeLocalStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GroundedPipelineCheckpoint;
    if (!parsed || typeof parsed.updatedAt !== 'number') return null;
    if (Date.now() - parsed.updatedAt > CHECKPOINT_TTL_MS) {
      storage.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    if (!Array.isArray(parsed.completedScenes)) {
      parsed.completedScenes = [];
    }
    memoryFallbackStore.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveGroundedCheckpoint(checkpoint: GroundedPipelineCheckpoint): void {
  if (!checkpoint || !checkpoint.key) return;
  const payload: GroundedPipelineCheckpoint = {
    ...checkpoint,
    updatedAt: Date.now(),
  };
  hasLocalMutationBeforeHydrate = true;
  memoryFallbackStore.set(checkpoint.key, payload);

  if (isIndexedDbAvailable()) {
    void idbPut('checkpoints', payload);
    return;
  }

  const storage = getSafeLocalStorage();
  if (!storage) return;

  try {
    storage.setItem(`${STORAGE_PREFIX}${checkpoint.key}`, JSON.stringify(payload));
  } catch {
    // Prune older StoryFrame checkpoints if storage quota is tight and retry once
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX) && k !== `${STORAGE_PREFIX}${checkpoint.key}`) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => storage.removeItem(k));
      storage.setItem(`${STORAGE_PREFIX}${checkpoint.key}`, JSON.stringify(payload));
    } catch {
      // Non-fatal: in-memory fallback remains intact for active session retry
    }
  }
}

export function clearGroundedCheckpoint(key: string): void {
  if (!key) return;
  hasLocalMutationBeforeHydrate = true;
  memoryFallbackStore.delete(key);

  if (isIndexedDbAvailable()) {
    void idbDelete('checkpoints', key);
  }

  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(`${STORAGE_PREFIX}${key}`);
  } catch {
    // Ignore storage removal errors
  }
}

export function summarizeGroundedCheckpoint(key: string): GroundedCheckpointProgress | null {
  const ckpt = getGroundedCheckpoint(key);
  if (!ckpt) return null;
  const totalScenes = Array.isArray(ckpt.plannedScenes) ? ckpt.plannedScenes.length : 0;
  const completedScenes = Array.isArray(ckpt.completedScenes) ? ckpt.completedScenes.length : 0;
  if (!ckpt.bible && totalScenes === 0 && completedScenes === 0) return null;
  return {
    key: ckpt.key,
    hasBible: Boolean(ckpt.bible),
    totalScenes,
    completedScenes,
    updatedAt: ckpt.updatedAt,
  };
}
