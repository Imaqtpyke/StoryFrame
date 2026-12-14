import { GenerateStoryRequest, HistoryItem, StoryGenerationResult } from '../types';
import { getSafeLocalStorage, readJsonStorage, writeJsonStorage } from './storageUtils';
import {
  idbClear,
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutMany,
  isIndexedDbAvailable,
} from './indexedDbStore';

const STORAGE_KEY = 'storyframe_history_v1';
const MAX_LOCALSTORAGE_HISTORY_ITEMS = 30;
const MAX_IDB_HISTORY_ITEMS = 500;

let historyCache: HistoryItem[] | null = null;
let hasLocalMutationBeforeHydrate = false;
let clearedBeforeHydrate = false;

/**
 * Extract a concise, readable title from the story text
 */
export function extractStoryTitle(story: string): string {
  if (!story || !story.trim()) return 'Untitled Story';
  const clean = story.trim().replace(/\s+/g, ' ');
  if (clean.length <= 60) return clean;
  // Truncate at word boundary
  const truncated = clean.substring(0, 57);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > 20) {
    return truncated.substring(0, lastSpace) + '...';
  }
  return truncated + '...';
}

function sanitizeHistoryList(raw: unknown): HistoryItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is HistoryItem => Boolean(item && item.id && item.result && item.request))
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

function readLegacyLocalHistory(): HistoryItem[] {
  const parsed = readJsonStorage<unknown>(STORAGE_KEY, []);
  return sanitizeHistoryList(parsed);
}

/**
 * Hydrates in-memory history cache from IndexedDB and migrates any legacy localStorage items.
 */
export async function hydrateHistoryFromIndexedDB(): Promise<HistoryItem[]> {
  if (!isIndexedDbAvailable()) {
    if (historyCache === null) {
      historyCache = readLegacyLocalHistory();
    }
    return [...historyCache];
  }

  try {
    const [idbItems, legacyItems] = await Promise.all([
      idbGetAll<HistoryItem>('history'),
      Promise.resolve(readLegacyLocalHistory()),
    ]);

    const mergedMap = new Map<string, HistoryItem>();

    if (!clearedBeforeHydrate) {
      for (const item of sanitizeHistoryList(idbItems)) {
        mergedMap.set(item.id, item);
      }
      const missingFromIdb: HistoryItem[] = [];
      for (const legacy of legacyItems) {
        if (!mergedMap.has(legacy.id)) {
          mergedMap.set(legacy.id, legacy);
          missingFromIdb.push(legacy);
        }
      }
      if (missingFromIdb.length > 0) {
        const persisted = await idbPutMany('history', missingFromIdb);
        if (persisted) {
          try {
            getSafeLocalStorage()?.removeItem(STORAGE_KEY);
          } catch {
            // Ignore localStorage cleanup errors
          }
        }
      } else if (legacyItems.length > 0 && idbItems.length > 0) {
        try {
          getSafeLocalStorage()?.removeItem(STORAGE_KEY);
        } catch {
          // Ignore localStorage cleanup errors
        }
      }
    }

    if (hasLocalMutationBeforeHydrate && historyCache) {
      for (const localItem of historyCache) {
        mergedMap.set(localItem.id, localItem);
      }
      void idbPutMany('history', historyCache);
    }

    const sorted = Array.from(mergedMap.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, MAX_IDB_HISTORY_ITEMS);

    historyCache = sorted;
    return [...sorted];
  } catch {
    if (historyCache === null) {
      historyCache = readLegacyLocalHistory();
    }
    return [...historyCache];
  }
}

/**
 * Load all history items (fast synchronous cache backed by IndexedDB / localStorage fallback)
 */
export function getHistoryItems(): HistoryItem[] {
  if (historyCache !== null) {
    return [...historyCache];
  }
  const initial = readLegacyLocalHistory();
  historyCache = initial;
  return [...initial];
}

function writeHistoryWithQuotaEviction(items: HistoryItem[], protectedId?: string): HistoryItem[] {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return items;
  }

  if (writeJsonStorage(STORAGE_KEY, items)) {
    return items;
  }

  const isProtected = (item: HistoryItem, idx: number) =>
    protectedId ? item.id === protectedId : idx === 0;

  // Fallback 1: strip bulky storyBible payloads from non-protected history entries while keeping target intact
  const compactOlder = items.map((item, idx) =>
    isProtected(item, idx) || !item.result?.storyBible
      ? item
      : {
          ...item,
          result: {
            ...item.result,
            storyBible: undefined,
          },
        }
  );
  if (writeJsonStorage(STORAGE_KEY, compactOlder)) {
    return compactOlder;
  }

  // Fallback 2: progressively evict oldest items while preserving the protected entry if present
  let candidate = compactOlder;
  const protectedItem = protectedId ? compactOlder.find((i) => i.id === protectedId) : undefined;
  while (candidate.length > 1) {
    const nextLength = Math.max(1, Math.floor(candidate.length / 2));
    let sliced = candidate.slice(0, nextLength);
    if (protectedItem && !sliced.some((i) => i.id === protectedItem.id)) {
      sliced = [...sliced.slice(0, Math.max(0, nextLength - 1)), protectedItem];
    }
    candidate = sliced;
    if (writeJsonStorage(STORAGE_KEY, candidate)) {
      return candidate;
    }
  }

  // Fallback 3: strip storyBible from last remaining entry as last resort so edits persist
  if (candidate.length === 1 && candidate[0].result?.storyBible) {
    const slimSingle: HistoryItem[] = [
      {
        ...candidate[0],
        result: {
          ...candidate[0].result,
          storyBible: undefined,
        },
      },
    ];
    if (writeJsonStorage(STORAGE_KEY, slimSingle)) {
      return slimSingle;
    }
  }

  return items;
}

function isSameHistoryVariant(item: HistoryItem, request: GenerateStoryRequest): boolean {
  const incomingStory = (request.story || '').trim();
  const incomingMode = request.generationMode || 'image';
  const incomingWorkflow = incomingMode === 'video' ? request.videoWorkflow || 'standard' : 'image';
  const incomingStyle = (request.characterStyle || '').trim();
  const incomingPlatform = (request.platform || '').trim();
  const incomingVideoDuration = incomingMode === 'video' ? request.targetVideoDuration || 5 : undefined;
  const incomingVoiceover = incomingMode === 'video' ? Boolean(request.videoVoiceoverAudio) : undefined;
  const incomingBeatMode = request.beatMode || 'automatic';
  const incomingHookPriority = Boolean(request.openingHookPriority);
  const incomingYearStamp = incomingMode === 'video' ? undefined : request.yearStamp !== false;
  const incomingDurationMode = request.durationMode || 'automatic';
  const incomingDurationSeconds =
    incomingDurationMode !== 'automatic' ? request.durationSeconds : undefined;
  const incomingModelQuality = request.modelQuality || 'standard';
  const incomingTaskOverridesStr =
    incomingModelQuality === 'auto' ? JSON.stringify(request.taskModelOverrides || {}) : '{}';
  const incomingCustomScenesStr = JSON.stringify(request.customScenes || []);

  const itemStory = (item.request?.story || '').trim();
  const itemMode = item.request?.generationMode || 'image';
  const itemWorkflow = itemMode === 'video' ? item.request?.videoWorkflow || 'standard' : 'image';
  const itemStyle = (item.request?.characterStyle || '').trim();
  const itemPlatform = (item.request?.platform || '').trim();
  const itemVideoDuration = itemMode === 'video' ? item.request?.targetVideoDuration || 5 : undefined;
  const itemVoiceover = itemMode === 'video' ? Boolean(item.request?.videoVoiceoverAudio) : undefined;
  const itemBeatMode = item.request?.beatMode || 'automatic';
  const itemHookPriority = Boolean(item.request?.openingHookPriority);
  const itemYearStamp = itemMode === 'video' ? undefined : item.request?.yearStamp !== false;
  const itemDurationMode = item.request?.durationMode || 'automatic';
  const itemDurationSeconds =
    itemDurationMode !== 'automatic' ? item.request?.durationSeconds : undefined;
  const itemModelQuality = item.request?.modelQuality || 'standard';
  const itemTaskOverridesStr =
    itemModelQuality === 'auto' ? JSON.stringify(item.request?.taskModelOverrides || {}) : '{}';
  const itemCustomScenesStr = JSON.stringify(item.request?.customScenes || []);

  return (
    itemStory === incomingStory &&
    item.request?.format === request.format &&
    itemMode === incomingMode &&
    itemWorkflow === incomingWorkflow &&
    itemStyle === incomingStyle &&
    itemPlatform === incomingPlatform &&
    itemVideoDuration === incomingVideoDuration &&
    itemVoiceover === incomingVoiceover &&
    itemBeatMode === incomingBeatMode &&
    itemHookPriority === incomingHookPriority &&
    itemYearStamp === incomingYearStamp &&
    itemDurationMode === incomingDurationMode &&
    itemDurationSeconds === incomingDurationSeconds &&
    itemModelQuality === incomingModelQuality &&
    itemTaskOverridesStr === incomingTaskOverridesStr &&
    itemCustomScenesStr === incomingCustomScenesStr
  );
}

/**
 * Add a new generation to history
 */
export function addHistoryItem(request: GenerateStoryRequest, result: StoryGenerationResult): HistoryItem[] {
  try {
    const current = getHistoryItems();
    const newItem: HistoryItem = {
      id: `story_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: Date.now(),
      storyTitle: extractStoryTitle(request.story),
      request,
      result,
    };

    const duplicatesToRemove = current.filter((item) => isSameHistoryVariant(item, request));
    const kept = current.filter((item) => !isSameHistoryVariant(item, request));
    const maxItems = isIndexedDbAvailable() ? MAX_IDB_HISTORY_ITEMS : MAX_LOCALSTORAGE_HISTORY_ITEMS;
    const allOrdered = [newItem, ...kept];
    const updated = allOrdered.slice(0, maxItems);
    const evicted = allOrdered.slice(maxItems);

    hasLocalMutationBeforeHydrate = true;
    historyCache = updated;

    if (isIndexedDbAvailable()) {
      void (async () => {
        await idbPut('history', newItem);
        for (const dup of duplicatesToRemove) {
          await idbDelete('history', dup.id);
        }
        for (const oldItem of evicted) {
          await idbDelete('history', oldItem.id);
        }
      })();
      return [...updated];
    }

    const written = writeHistoryWithQuotaEviction(updated);
    historyCache = written;
    return [...written];
  } catch (err) {
    console.error('Failed to save story to history', err);
    return getHistoryItems();
  }
}

/**
 * Delete a specific history item
 */
export function deleteHistoryItem(id: string): HistoryItem[] {
  try {
    const current = getHistoryItems();
    const updated = current.filter((item) => item.id !== id);
    hasLocalMutationBeforeHydrate = true;
    historyCache = updated;

    if (isIndexedDbAvailable()) {
      void idbDelete('history', id);
      return [...updated];
    }

    const written = writeHistoryWithQuotaEviction(updated);
    historyCache = written;
    return [...written];
  } catch (err) {
    console.error('Failed to remove story from history', err);
    return getHistoryItems();
  }
}

/**
 * Clear all history items
 */
export function clearAllHistory(): HistoryItem[] {
  hasLocalMutationBeforeHydrate = true;
  clearedBeforeHydrate = true;
  historyCache = [];

  try {
    getSafeLocalStorage()?.removeItem(STORAGE_KEY);
  } catch (err) {
    console.error('Failed to clear history', err);
  }

  if (isIndexedDbAvailable()) {
    void idbClear('history');
  }

  return [];
}

/**
 * Update the result of an existing history item by historyId (preferred) or exact title match
 */
export function updateHistoryResult(
  updatedResult: StoryGenerationResult,
  storyTitle?: string,
  historyId?: string
): HistoryItem[] {
  try {
    const current = getHistoryItems();
    if (current.length === 0) return [];
    const targetTitle = (storyTitle || updatedResult.title || '').trim();
    let matchedItem: HistoryItem | undefined;
    const updated = current.map((item) => {
      if (historyId) {
        if (item.id === historyId) {
          matchedItem = {
            ...item,
            result: updatedResult,
          };
          return matchedItem;
        }
        return item;
      }
      if (
        !matchedItem &&
        targetTitle &&
        ((item.result.title || '').trim() === targetTitle || item.storyTitle.trim() === targetTitle)
      ) {
        matchedItem = {
          ...item,
          result: updatedResult,
        };
        return matchedItem;
      }
      return item;
    });

    hasLocalMutationBeforeHydrate = true;
    historyCache = updated;

    if (isIndexedDbAvailable()) {
      if (matchedItem) {
        void idbPut('history', matchedItem);
      }
      return [...updated];
    }

    const written = writeHistoryWithQuotaEviction(updated, matchedItem?.id);
    historyCache = written;
    return [...written];
  } catch (err) {
    console.error('Failed to update story in history', err);
    return getHistoryItems();
  }
}

/**
 * Imports history items into the active store (merging or replacing by ID).
 */
export async function importHistoryItems(
  incomingItems: HistoryItem[],
  mode: 'merge' | 'replace' = 'merge'
): Promise<HistoryItem[]> {
  const cleanIncoming = sanitizeHistoryList(incomingItems);
  const current = mode === 'replace' ? [] : getHistoryItems();
  const mergedMap = new Map<string, HistoryItem>();
  for (const item of current) {
    mergedMap.set(item.id, item);
  }
  for (const item of cleanIncoming) {
    mergedMap.set(item.id, item);
  }

  const maxItems = isIndexedDbAvailable() ? MAX_IDB_HISTORY_ITEMS : MAX_LOCALSTORAGE_HISTORY_ITEMS;
  const combined = Array.from(mergedMap.values())
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, maxItems);

  hasLocalMutationBeforeHydrate = true;
  historyCache = combined;

  if (isIndexedDbAvailable()) {
    if (mode === 'replace') {
      await idbClear('history');
    }
    await idbPutMany('history', combined);
  } else {
    historyCache = writeHistoryWithQuotaEviction(combined);
  }

  return [...(historyCache || [])];
}
