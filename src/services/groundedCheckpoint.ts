import { Scene, StoryBible } from '../types';
import { getSafeLocalStorage } from './storageUtils';
import {
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutMany,
  isIndexedDbAvailable,
} from './indexedDbStore';

export interface PlannedClipScene {
  index: number;
  narratorLine: string;
  estimatedSeconds: number;
  keyAction?: string;
  keyActors?: string[];
  quantityCues?: string[];
  impliedAgents?: string[];
  requiresCauseBeforeEffect?: boolean;
  isAbstractNarration?: boolean;
  timeFrame?: 'event time' | 'later time' | 'timeless';
  eraOfPeople?: string;
  beats: Array<{
    beatIndex: number;
    textSpan: string;
    estimatedSeconds: number;
    userGuidance?: string;
    shotType?: string;
    visualJob?: string;
  }>;
}

export interface GroundedPipelineCheckpoint {
  key: string;
  totalWords: number;
  updatedAt: number;
  bible?: StoryBible;
  plannedScenes?: PlannedClipScene[];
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

export const PLANNER_VERSION = 'p3';
const STORAGE_PREFIX = 'storyframe_direct_ckpt_v2_';
const CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000;
const memoryFallbackStore = new Map<string, GroundedPipelineCheckpoint>();
let hasLocalMutationBeforeHydrate = false;

function hashText(input: string): string {
  let h1 = 2166136261;
  let h2 = 2246822507;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 3266489909);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export function buildCheckpointKey(
  cleanNarration: string,
  authorNotes: string | undefined,
  format: string,
  generationMode: string,
  modelQuality: string,
  characterStyle?: string,
  targetVideoDuration?: number,
  _videoWorkflow?: string,
  videoVoiceoverAudio?: boolean,
  options?: {
    beatMode?: string;
    customScenes?: unknown[];
    yearStamp?: boolean;
    storyMode?: string;
    loopEndingToHook?: boolean;
    platform?: string;
    durationMode?: string;
    durationSeconds?: number;
    styleImageKey?: string;
    quotaSaverMode?: boolean;
    autoSubtitles?: boolean;
  }
): string {
  const baseHash = hashText(`${cleanNarration}::${authorNotes || ''}::${characterStyle || ''}`);
  const clipTag = generationMode === 'video' && targetVideoDuration ? `_clip${targetVideoDuration}s` : '';
  const customTag =
    options?.beatMode === 'custom'
      ? `_custom_${hashText(JSON.stringify(options.customScenes || []))}`
      : '';
  const yearTag = generationMode !== 'video' && options?.yearStamp === false ? '_noYear' : '';
  const modeTag = options?.storyMode && options.storyMode !== 'auto' ? `_mode_${options.storyMode}` : '';
  const loopTag = options?.loopEndingToHook ? '_loop' : '';
  const platformTag = options?.platform ? `_plat_${options.platform.toLowerCase().replace(/[^a-z0-9]+/g, '')}` : '';
  const durTag =
    options?.durationMode === 'custom' && typeof options?.durationSeconds === 'number'
      ? `_dur${options.durationSeconds}s`
      : '';
  const imgTag = options?.styleImageKey ? `_img_${hashText(options.styleImageKey)}` : '';
  const workflowTag = generationMode === 'video' ? '_i2v' : '';
  const voiceoverTag = generationMode === 'video' && videoVoiceoverAudio ? '_vo' : '';
  const lowCallTag = options?.quotaSaverMode ? '_lowcall' : '';
  const subtitleTag = options?.autoSubtitles ? '_sub' : '';
  return `${baseHash}_${PLANNER_VERSION}_${format}_${generationMode}_${modelQuality}${clipTag}${customTag}${yearTag}${modeTag}${loopTag}${platformTag}${durTag}${imgTag}${workflowTag}${voiceoverTag}${lowCallTag}${subtitleTag}`;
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
        if (!k || (!k.startsWith(STORAGE_PREFIX) && !k.startsWith('storyframe_grounded_ckpt_'))) continue;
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
        await idbPutMany('checkpoints', toMigrate);
      }
      legacyKeys.forEach((k) => {
        try {
          storage.removeItem(k);
        } catch {
          // Ignore cleanup errors
        }
      });
    }
  } catch {
    // Non-fatal fallback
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
      // Non-fatal fallback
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
