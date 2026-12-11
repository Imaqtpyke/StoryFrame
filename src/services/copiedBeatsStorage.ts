import { StoryGenerationResult } from '../types';
import { getSafeLocalStorage, readJsonStorage } from './storageUtils';
import {
  idbClear,
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutMany,
  isIndexedDbAvailable,
} from './indexedDbStore';

export const COPIED_BEATS_STORAGE_KEY = 'storyframe_copied_beats_v1';
const MAX_LOCALSTORAGE_STORED_STORIES = 25;
const MAX_IDB_STORED_STORIES = 500;

interface CopiedBeatsStore {
  stories: Record<string, Record<string, string>>;
  order: string[];
}

export interface CopiedBeatsRecord {
  fingerprint: string;
  hashes: Record<string, string>;
  updatedAt: number;
}

const memoryFallbackStore: CopiedBeatsStore = {
  stories: {},
  order: [],
};

let copiedBeatsCache: CopiedBeatsStore | null = null;
let hasLocalMutationBeforeHydrate = false;

function readLegacyStore(): CopiedBeatsStore {
  if (!getSafeLocalStorage()) {
    return memoryFallbackStore;
  }
  const parsed = readJsonStorage<unknown>(COPIED_BEATS_STORAGE_KEY, null);
  if (
    parsed &&
    typeof parsed === 'object' &&
    (parsed as CopiedBeatsStore).stories &&
    typeof (parsed as CopiedBeatsStore).stories === 'object' &&
    Array.isArray((parsed as CopiedBeatsStore).order)
  ) {
    return parsed as CopiedBeatsStore;
  }
  return { stories: {}, order: [] };
}

function readStore(): CopiedBeatsStore {
  if (copiedBeatsCache) {
    return copiedBeatsCache;
  }
  const initial = readLegacyStore();
  copiedBeatsCache = {
    stories: { ...initial.stories },
    order: [...initial.order],
  };
  return copiedBeatsCache;
}

export async function hydrateCopiedBeatsFromIndexedDB(): Promise<void> {
  if (!isIndexedDbAvailable()) {
    readStore();
    return;
  }

  try {
    const [idbRecords, legacy] = await Promise.all([
      idbGetAll<CopiedBeatsRecord>('copiedBeats'),
      Promise.resolve(readLegacyStore()),
    ]);

    const sortedIdb = [...idbRecords].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    const mergedStories: Record<string, Record<string, string>> = {};
    const orderSet: string[] = [];

    for (const rec of sortedIdb) {
      if (rec?.fingerprint && rec.hashes && typeof rec.hashes === 'object') {
        mergedStories[rec.fingerprint] = { ...rec.hashes };
        orderSet.push(rec.fingerprint);
      }
    }

    const toMigrate: CopiedBeatsRecord[] = [];
    for (const fp of legacy.order || []) {
      const legacyHashes = legacy.stories?.[fp];
      if (!legacyHashes || typeof legacyHashes !== 'object') continue;
      if (!mergedStories[fp]) {
        mergedStories[fp] = { ...legacyHashes };
        orderSet.push(fp);
        toMigrate.push({
          fingerprint: fp,
          hashes: { ...legacyHashes },
          updatedAt: Date.now(),
        });
      }
    }

    if (toMigrate.length > 0) {
      const persisted = await idbPutMany('copiedBeats', toMigrate);
      if (persisted) {
        try {
          getSafeLocalStorage()?.removeItem(COPIED_BEATS_STORAGE_KEY);
        } catch {
          // Ignore cleanup errors
        }
      }
    } else if ((legacy.order || []).length > 0 && sortedIdb.length > 0) {
      try {
        getSafeLocalStorage()?.removeItem(COPIED_BEATS_STORAGE_KEY);
      } catch {
        // Ignore cleanup errors
      }
    }

    if (hasLocalMutationBeforeHydrate && copiedBeatsCache) {
      for (const fp of copiedBeatsCache.order) {
        const localHashes = copiedBeatsCache.stories[fp];
        if (localHashes) {
          mergedStories[fp] = { ...(mergedStories[fp] || {}), ...localHashes };
          if (!orderSet.includes(fp)) orderSet.push(fp);
          void idbPut<CopiedBeatsRecord>('copiedBeats', {
            fingerprint: fp,
            hashes: mergedStories[fp],
            updatedAt: Date.now(),
          });
        }
      }
    }

    copiedBeatsCache = {
      stories: mergedStories,
      order: orderSet,
    };
  } catch {
    readStore();
  }
}

function writeStoreToFallback(store: CopiedBeatsStore): void {
  while (store.order.length > MAX_LOCALSTORAGE_STORED_STORIES) {
    const oldest = store.order.shift();
    if (oldest) {
      delete store.stories[oldest];
    }
  }

  const storage = getSafeLocalStorage();
  if (!storage) {
    memoryFallbackStore.stories = store.stories;
    memoryFallbackStore.order = store.order;
    return;
  }

  try {
    storage.setItem(COPIED_BEATS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // If quota exceeded, evict oldest half and retry once
    try {
      const keep = Math.max(1, Math.floor(store.order.length / 2));
      const trimmedOrder = store.order.slice(-keep);
      const trimmedStories: Record<string, Record<string, string>> = {};
      for (const key of trimmedOrder) {
        if (store.stories[key]) {
          trimmedStories[key] = store.stories[key];
        }
      }
      storage.setItem(
        COPIED_BEATS_STORAGE_KEY,
        JSON.stringify({ stories: trimmedStories, order: trimmedOrder })
      );
    } catch {
      // Ignore persistent storage errors
    }
  }
}

export function exportCopiedBeatsRecords(): CopiedBeatsRecord[] {
  const store = readStore();
  const now = Date.now();
  return store.order
    .filter((fp) => Boolean(store.stories[fp]))
    .map((fp, idx) => ({
      fingerprint: fp,
      hashes: { ...store.stories[fp] },
      updatedAt: now + idx,
    }));
}

export async function importCopiedBeatsRecords(
  records: CopiedBeatsRecord[],
  mode: 'merge' | 'replace' = 'merge'
): Promise<void> {
  const store = mode === 'replace' ? { stories: {}, order: [] } : readStore();
  for (const rec of records) {
    if (!rec?.fingerprint || !rec.hashes || typeof rec.hashes !== 'object') continue;
    store.stories[rec.fingerprint] = {
      ...(store.stories[rec.fingerprint] || {}),
      ...rec.hashes,
    };
    store.order = [...store.order.filter((k) => k !== rec.fingerprint), rec.fingerprint];
  }
  while (store.order.length > MAX_IDB_STORED_STORIES) {
    const oldest = store.order.shift();
    if (oldest) delete store.stories[oldest];
  }
  hasLocalMutationBeforeHydrate = true;
  copiedBeatsCache = store;

  if (isIndexedDbAvailable()) {
    if (mode === 'replace') {
      await idbClear('copiedBeats');
    }
    await idbPutMany(
      'copiedBeats',
      store.order.map((fp) => ({
        fingerprint: fp,
        hashes: store.stories[fp],
        updatedAt: Date.now(),
      }))
    );
  } else {
    writeStoreToFallback(store);
  }
}

/**
 * Deterministic 32-bit FNV-1a hash + length suffix so any change to a beat prompt
 * produces a new hash and automatically clears stale "Copied" badges.
 */
export function hashPromptText(text: string): string {
  const normalized = (text || '').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}_${normalized.length.toString(36)}`;
}

/**
 * Builds a stable fingerprint from title + narration (excluding mutable imagePrompt text),
 * so rewriting a single beat keeps all other beats' copied checkmarks intact.
 */
export function buildStoryFingerprint(
  result: Pick<StoryGenerationResult, 'title' | 'scenes' | 'generationMode'>
): string {
  const titlePart = (result.title || 'untitled').trim().toLowerCase();
  const modePart = result.generationMode || 'image';
  const narrationPart = (result.scenes || [])
    .map((s) => `${s.index}:${(s.narratorLine || '').trim()}`)
    .join('|')
    .slice(0, 600);
  return `sf_${hashPromptText(`${modePart}::${titlePart}::${narrationPart}`)}`;
}

export function buildBeatCopyKey(sceneIndex: number, beatIndex: number): string {
  return `s${sceneIndex}-b${beatIndex}`;
}

export function loadCopiedBeatsMap(storyFingerprint: string): Record<string, string> {
  if (!storyFingerprint) return {};
  const store = readStore();
  return { ...(store.stories[storyFingerprint] || {}) };
}

export function markBeatCopied(
  storyFingerprint: string,
  sceneIndex: number,
  beatIndex: number,
  compiledPrompt: string
): Record<string, string> {
  if (!storyFingerprint || !compiledPrompt.trim()) {
    return loadCopiedBeatsMap(storyFingerprint);
  }
  const store = readStore();
  const existing = { ...(store.stories[storyFingerprint] || {}) };
  existing[buildBeatCopyKey(sceneIndex, beatIndex)] = hashPromptText(compiledPrompt);
  store.stories[storyFingerprint] = existing;
  store.order = [...store.order.filter((k) => k !== storyFingerprint), storyFingerprint];
  hasLocalMutationBeforeHydrate = true;
  copiedBeatsCache = store;

  if (isIndexedDbAvailable()) {
    const evicted: string[] = [];
    while (store.order.length > MAX_IDB_STORED_STORIES) {
      const oldest = store.order.shift();
      if (oldest) {
        delete store.stories[oldest];
        evicted.push(oldest);
      }
    }
    void (async () => {
      await idbPut<CopiedBeatsRecord>('copiedBeats', {
        fingerprint: storyFingerprint,
        hashes: existing,
        updatedAt: Date.now(),
      });
      for (const oldFp of evicted) {
        await idbDelete('copiedBeats', oldFp);
      }
    })();
    return existing;
  }

  writeStoreToFallback(store);
  return existing;
}

export function isBeatCopiedMatch(
  copiedMap: Record<string, string>,
  sceneIndex: number,
  beatIndex: number,
  compiledPrompt: string
): boolean {
  if (!copiedMap || !compiledPrompt.trim()) return false;
  const savedHash = copiedMap[buildBeatCopyKey(sceneIndex, beatIndex)];
  if (!savedHash) return false;
  return savedHash === hashPromptText(compiledPrompt);
}

export function countCopiedBeats(
  copiedMap: Record<string, string>,
  compiledEntries: { sceneIndex: number; beatIndex: number; promptText: string }[]
): number {
  let count = 0;
  for (const entry of compiledEntries) {
    if (isBeatCopiedMatch(copiedMap, entry.sceneIndex, entry.beatIndex, entry.promptText)) {
      count++;
    }
  }
  return count;
}

export function clearCopiedBeatsForStory(storyFingerprint: string): void {
  if (!storyFingerprint) return;
  const store = readStore();
  if (store.stories[storyFingerprint]) {
    delete store.stories[storyFingerprint];
    store.order = store.order.filter((k) => k !== storyFingerprint);
    hasLocalMutationBeforeHydrate = true;
    copiedBeatsCache = store;
    if (isIndexedDbAvailable()) {
      void idbDelete('copiedBeats', storyFingerprint);
      return;
    }
    writeStoreToFallback(store);
  }
}
