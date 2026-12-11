import { GenerateStoryRequest, HistoryItem, StoryGenerationResult } from '../types';
import { getSafeLocalStorage, readJsonStorage, writeJsonStorage } from './storageUtils';

const STORAGE_KEY = 'storyframe_history_v1';
const MAX_HISTORY_ITEMS = 30;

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

/**
 * Load all history items from localStorage
 */
export function getHistoryItems(): HistoryItem[] {
  const parsed = readJsonStorage<unknown>(STORAGE_KEY, []);
  if (Array.isArray(parsed)) {
    return parsed.filter((item): item is HistoryItem => Boolean(item && item.id && item.result && item.request));
  }
  return [];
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

    const incomingStory = (request.story || '').trim();
    const incomingMode = request.generationMode || 'image';
    const incomingWorkflow = incomingMode === 'video' ? request.videoWorkflow || 'standard' : 'image';
    const incomingStyle = (request.characterStyle || '').trim();
    const incomingPlatform = (request.platform || '').trim();
    const incomingVideoDuration = incomingMode === 'video' ? request.targetVideoDuration || 5 : undefined;
    const incomingVoiceover = incomingMode === 'video' ? Boolean(request.videoVoiceoverAudio) : undefined;
    const incomingBeatMode = request.beatMode || 'automatic';
    const incomingHookPriority = Boolean(request.openingHookPriority);
    const incomingDurationMode = request.durationMode || 'automatic';
    const incomingDurationSeconds =
      incomingDurationMode !== 'automatic' ? request.durationSeconds : undefined;

    const incomingProvider = request.aiProvider || 'gemini';
    const incomingModelQuality = request.modelQuality || 'standard';
    const incomingGroqModel = request.groqModel || '';
    const incomingCustomScenesStr = JSON.stringify(request.customScenes || []);

    // Deduplicate only exact matches across story and key generation configuration
    const updated = [
      newItem,
      ...current.filter((item) => {
        const itemStory = (item.request?.story || '').trim();
        const itemMode = item.request?.generationMode || 'image';
        const itemWorkflow = itemMode === 'video' ? item.request?.videoWorkflow || 'standard' : 'image';
        const itemStyle = (item.request?.characterStyle || '').trim();
        const itemPlatform = (item.request?.platform || '').trim();
        const itemVideoDuration = itemMode === 'video' ? item.request?.targetVideoDuration || 5 : undefined;
        const itemVoiceover = itemMode === 'video' ? Boolean(item.request?.videoVoiceoverAudio) : undefined;
        const itemBeatMode = item.request?.beatMode || 'automatic';
        const itemHookPriority = Boolean(item.request?.openingHookPriority);
        const itemDurationMode = item.request?.durationMode || 'automatic';
        const itemDurationSeconds =
          itemDurationMode !== 'automatic' ? item.request?.durationSeconds : undefined;
        const itemProvider = item.request?.aiProvider || 'gemini';
        const itemModelQuality = item.request?.modelQuality || 'standard';
        const itemGroqModel = item.request?.groqModel || '';
        const itemCustomScenesStr = JSON.stringify(item.request?.customScenes || []);

        return !(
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
          itemDurationMode === incomingDurationMode &&
          itemDurationSeconds === incomingDurationSeconds &&
          itemProvider === incomingProvider &&
          itemModelQuality === incomingModelQuality &&
          itemGroqModel === incomingGroqModel &&
          itemCustomScenesStr === incomingCustomScenesStr
        );
      }),
    ].slice(0, MAX_HISTORY_ITEMS);

    return writeHistoryWithQuotaEviction(updated);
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
    writeHistoryWithQuotaEviction(updated);
    return updated;
  } catch (err) {
    console.error('Failed to remove story from history', err);
    return getHistoryItems();
  }
}

/**
 * Clear all history items
 */
export function clearAllHistory(): HistoryItem[] {
  try {
    getSafeLocalStorage()?.removeItem(STORAGE_KEY);
  } catch (err) {
    console.error('Failed to clear history', err);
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
    let matchedId: string | undefined;
    const updated = current.map((item) => {
      if (historyId) {
        if (item.id === historyId) {
          matchedId = item.id;
          return {
            ...item,
            result: updatedResult,
          };
        }
        return item;
      }
      if (
        !matchedId &&
        targetTitle &&
        ((item.result.title || '').trim() === targetTitle || item.storyTitle.trim() === targetTitle)
      ) {
        matchedId = item.id;
        return {
          ...item,
          result: updatedResult,
        };
      }
      return item;
    });
    return writeHistoryWithQuotaEviction(updated, matchedId);
  } catch (err) {
    console.error('Failed to update story in history', err);
    return getHistoryItems();
  }
}
