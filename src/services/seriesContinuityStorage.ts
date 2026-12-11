/**
 * Persistent Series Continuity Storage
 * Manages multi-episode story continuity, character sheets, locked rules,
 * and episodic states across browser sessions using IndexedDB (with localStorage/memory fallback).
 */

import { StyleProfile, StoryBible, Scene, StoryGenerationResult, StoryFormat, GenerationMode } from '../types';
import { getSafeLocalStorage } from './storageUtils';
import { idbClear, idbGetAll, idbPut, idbPutMany, isIndexedDbAvailable } from './indexedDbStore';

export interface SeriesEpisodeState {
  episodeNumber: number;
  title: string;
  description: string;
  status: 'planned' | 'drafting' | 'completed' | 'draft';
  targetDurationSeconds?: number;
  approvedScenes?: Scene[];
  eliminatedContestants?: string[];
  notes?: string;
}

export interface SeriesContinuityState {
  seriesId: string;
  seriesTitle: string;
  genre: string;
  corePremise: string;
  languageRule: string;
  totalEpisodes: number;
  format?: StoryFormat;
  platform?: string;
  generationMode?: GenerationMode;
  targetVideoDuration?: number;
  styleProfile: StyleProfile;
  characterSheet: Record<string, string>;
  locationSheet: Record<string, string>;
  storyBible?: StoryBible;
  activeEpisodeNumber: number;
  episodes: SeriesEpisodeState[];
  lastUpdated: number;
}

interface StoredSeriesRecord {
  key: string;
  value?: SeriesContinuityState;
  activeKey?: string;
}

const STORAGE_KEY = 'storyframe_series_continuity_v1';
const ACTIVE_POINTER_KEY = '__active_series_key__';

/**
 * Generates a storage key for a specific series title
 */
export function getSeriesStorageKey(seriesTitle: string): string {
  const slug = seriesTitle.toLowerCase().replace(/[^a-z0-9]/g, '_');
  return `${STORAGE_KEY}_${slug}`;
}

const memoryStore = new Map<string, string>();
let hasLocalMutationBeforeHydrate = false;

function getStorageItem(key: string): string | null {
  const mem = memoryStore.get(key);
  if (mem !== undefined) {
    return mem;
  }
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const val = storage.getItem(key);
      if (val !== null) {
        memoryStore.set(key, val);
      }
      return val;
    } catch {
      // restricted iframe / environment fallback
    }
  }
  return null;
}

function setStorageItem(key: string, value: string): void {
  memoryStore.set(key, value);
  hasLocalMutationBeforeHydrate = true;

  if (isIndexedDbAvailable()) {
    if (key === `${STORAGE_KEY}_active`) {
      void idbPut<StoredSeriesRecord>('series', {
        key: ACTIVE_POINTER_KEY,
        activeKey: value,
      });
    } else {
      try {
        const parsed = JSON.parse(value) as SeriesContinuityState;
        void idbPut<StoredSeriesRecord>('series', {
          key,
          value: parsed,
        });
      } catch {
        // Ignore invalid JSON payload
      }
    }
    return;
  }

  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.setItem(key, value);
    } catch {
      // restricted iframe / environment fallback
    }
  }
}

export async function hydrateSeriesContinuityFromIndexedDB(): Promise<void> {
  if (!isIndexedDbAvailable()) {
    return;
  }

  try {
    const idbRecords = await idbGetAll<StoredSeriesRecord>('series');
    const recordsToMigrate: StoredSeriesRecord[] = [];
    const legacyKeysToRemove: string[] = [];

    if (!hasLocalMutationBeforeHydrate) {
      for (const rec of idbRecords) {
        if (rec.key === ACTIVE_POINTER_KEY && rec.activeKey) {
          memoryStore.set(`${STORAGE_KEY}_active`, rec.activeKey);
        } else if (rec.value) {
          memoryStore.set(rec.key, JSON.stringify(rec.value));
        }
      }
    }

    const storage = getSafeLocalStorage();
    if (storage) {
      const idbKeys = new Set(idbRecords.map((r) => r.key));
      for (let i = 0; i < storage.length; i++) {
        const lsKey = storage.key(i);
        if (!lsKey || !lsKey.startsWith(STORAGE_KEY)) continue;
        legacyKeysToRemove.push(lsKey);
        const raw = storage.getItem(lsKey);
        if (!raw) continue;

        if (lsKey === `${STORAGE_KEY}_active`) {
          if (!memoryStore.has(lsKey)) {
            memoryStore.set(lsKey, raw);
          }
          if (!idbKeys.has(ACTIVE_POINTER_KEY)) {
            recordsToMigrate.push({ key: ACTIVE_POINTER_KEY, activeKey: raw });
          }
        } else {
          try {
            const parsed = JSON.parse(raw) as SeriesContinuityState;
            if (!memoryStore.has(lsKey)) {
              memoryStore.set(lsKey, raw);
            }
            if (!idbKeys.has(lsKey)) {
              recordsToMigrate.push({ key: lsKey, value: parsed });
            }
          } catch {
            // Skip malformed legacy entry
          }
        }
      }

      if (recordsToMigrate.length > 0) {
        const persisted = await idbPutMany('series', recordsToMigrate);
        if (persisted) {
          legacyKeysToRemove.forEach((k) => {
            try {
              storage.removeItem(k);
            } catch {
              // Ignore cleanup failures
            }
          });
        }
      } else if (legacyKeysToRemove.length > 0 && idbRecords.length > 0) {
        legacyKeysToRemove.forEach((k) => {
          try {
            storage.removeItem(k);
          } catch {
            // Ignore cleanup failures
          }
        });
      }
    }

    if (hasLocalMutationBeforeHydrate) {
      const pendingRecords: StoredSeriesRecord[] = [];
      for (const [k, v] of memoryStore.entries()) {
        if (k === `${STORAGE_KEY}_active`) {
          pendingRecords.push({ key: ACTIVE_POINTER_KEY, activeKey: v });
        } else if (k.startsWith(STORAGE_KEY)) {
          try {
            pendingRecords.push({ key: k, value: JSON.parse(v) as SeriesContinuityState });
          } catch {
            // Skip invalid JSON
          }
        }
      }
      if (pendingRecords.length > 0) {
        void idbPutMany('series', pendingRecords);
      }
    }

  } catch {
    // Ignore hydration failures
  }
}

export function listAllSeriesContinuity(): SeriesContinuityState[] {
  const result: SeriesContinuityState[] = [];
  const seenKeys = new Set<string>();

  for (const [key, raw] of memoryStore.entries()) {
    if (!key.startsWith(STORAGE_KEY) || key === `${STORAGE_KEY}_active`) continue;
    seenKeys.add(key);
    try {
      result.push(JSON.parse(raw) as SeriesContinuityState);
    } catch {
      // Skip malformed entry
    }
  }

  const storage = getSafeLocalStorage();
  if (storage) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(STORAGE_KEY) || key === `${STORAGE_KEY}_active` || seenKeys.has(key)) {
        continue;
      }
      const raw = storage.getItem(key);
      if (!raw) continue;
      try {
        result.push(JSON.parse(raw) as SeriesContinuityState);
      } catch {
        // Skip malformed entry
      }
    }
  }

  return result.sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));
}

export async function importSeriesContinuityStates(
  states: SeriesContinuityState[],
  mode: 'merge' | 'replace' = 'merge'
): Promise<void> {
  if (mode === 'replace') {
    for (const k of Array.from(memoryStore.keys())) {
      if (k.startsWith(STORAGE_KEY)) {
        memoryStore.delete(k);
      }
    }
    if (isIndexedDbAvailable()) {
      await idbClear('series');
    }
  }

  for (const state of states) {
    if (state && typeof state.seriesTitle === 'string' && state.seriesTitle.trim()) {
      saveSeriesContinuity(state);
    }
  }
}

/**
 * Saves or updates approved series continuity state
 */
export function saveSeriesContinuity(state: SeriesContinuityState): void {
  try {
    const key = getSeriesStorageKey(state.seriesTitle);
    const data = JSON.stringify({
      ...state,
      lastUpdated: Date.now(),
    });
    setStorageItem(key, data);
    // Also save as current active series
    setStorageItem(`${STORAGE_KEY}_active`, key);
  } catch (err) {
    console.error('Failed to save series continuity:', err);
  }
}

/**
 * Loads series continuity state
 */
export function loadSeriesContinuity(seriesTitle?: string): SeriesContinuityState | null {
  try {
    const key = seriesTitle ? getSeriesStorageKey(seriesTitle) : getStorageItem(`${STORAGE_KEY}_active`);
    if (!key) return null;
    const raw = getStorageItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.error('Failed to load series continuity:', err);
    return null;
  }
}

/**
 * Creates and initializes an Episode 2 drafting payload from approved Episode 1 continuity
 */
export function initializeNextEpisodeDraft(
  current: SeriesContinuityState,
  targetEpisodeNumber: number,
  options?: {
    format?: StoryFormat;
    platform?: string;
    durationSeconds?: number;
    generationMode?: GenerationMode;
    targetVideoDuration?: number;
  }
): {
  draftStoryText: string;
  characterStyle: string;
  format: 'short' | 'long';
  platform: string;
  generationMode: 'video' | 'image';
  targetVideoDuration: number;
  durationSeconds: number;
  inheritedCharacters: Record<string, string>;
  inheritedLocations: Record<string, string>;
  inheritedStyle: StyleProfile;
} {
  const targetEp = current.episodes.find((e) => e.episodeNumber === targetEpisodeNumber);
  const epTitle = targetEp ? targetEp.title : `Episode ${targetEpisodeNumber}`;
  const epDesc = targetEp ? targetEp.description : 'Follow the fallout and new alliances.';
  const resolvedFormat: StoryFormat = options?.format || current.format || 'short';
  const resolvedPlatform =
    options?.platform || current.platform || (resolvedFormat === 'long' ? 'YouTube' : 'TikTok');
  const resolvedGenerationMode: GenerationMode =
    options?.generationMode || current.generationMode || 'video';
  const resolvedDurationSeconds = Math.max(
    10,
    Math.round(targetEp?.targetDurationSeconds || options?.durationSeconds || 48)
  );
  const resolvedTargetVideoDuration =
    options?.targetVideoDuration || current.targetVideoDuration || 4;

  const isTwelveSuspects =
    /one\s+who\s+doesn['’]t\s+belong|twelve\s+suspects/i.test(current.seriesTitle) ||
    Boolean(current.characterSheet?.['Twelve Male Contestants']);

  const formatLabel =
    resolvedFormat === 'long'
      ? `Widescreen long-form ${resolvedGenerationMode === 'image' ? 'storyboard' : 'video'} (16:9)`
      : `Vertical short-form ${resolvedGenerationMode === 'image' ? 'storyboard' : 'video'} (9:16)`;

  const castSummary = Object.keys(current.characterSheet || {});
  const draftStoryText = [
    `# ${current.seriesTitle}`,
    `## ${epTitle}`,
    ``,
    `**Format:** ${formatLabel}`,
    `**Target duration:** ${resolvedDurationSeconds} seconds`,
    resolvedGenerationMode === 'video' ? `**Generation target:** 360p, text-to-video` : `**Generation target:** Text-to-image storyboard`,
    `**Genre:** ${current.genre}`,
    ``,
    `### Core premise`,
    current.corePremise,
    ``,
    ...(current.languageRule ? [`**Language rule:** ${current.languageRule}`, ``] : []),
    `### Episode ${targetEpisodeNumber} outline`,
    epDesc,
    ``,
    ...(isTwelveSuspects
      ? [`**Active Contestants:** 12 contestants in the house (no eliminations finalized until approved vote result).`]
      : castSummary.length > 0
        ? [`**Locked Cast:** ${castSummary.join(', ')}`]
        : []),
  ].join('\n');

  return {
    draftStoryText,
    characterStyle: current.styleProfile.artStyle,
    format: resolvedFormat,
    platform: resolvedPlatform,
    generationMode: resolvedGenerationMode,
    targetVideoDuration: resolvedTargetVideoDuration,
    durationSeconds: resolvedDurationSeconds,
    inheritedCharacters: { ...current.characterSheet },
    inheritedLocations: { ...current.locationSheet },
    inheritedStyle: { ...current.styleProfile },
  };
}

/**
 * Automatically maps and saves an approved StoryGenerationResult to SeriesContinuityState
 */
export function syncStoryResultToContinuity(
  result: StoryGenerationResult,
  episodeNumber: number = 1,
  seriesTitle?: string,
  options?: { format?: StoryFormat; platform?: string }
): SeriesContinuityState {
  const resolvedTitle = seriesTitle || result.title || "Untitled Series";
  const existing = loadSeriesContinuity(resolvedTitle);
  const isTwelveSuspects =
    /one\s+who\s+doesn['’]t\s+belong|twelve\s+suspects/i.test(resolvedTitle) ||
    Boolean(result.characterSheet?.['Twelve Male Contestants']);

  const roadmapEpisodes =
    result.seriesRoadmap && result.seriesRoadmap.length > 0
      ? result.seriesRoadmap
      : isTwelveSuspects
        ? [
            { episodeNumber: 1, title: 'Episode 1 — Twelve Suspects', description: 'Introduce the prize, rules, contestants’ paranoia, and first-vote cliffhanger.', status: 'completed' as const },
            { episodeNumber: 2, title: 'Episode 2 — The First Name', description: 'Reveal the first eliminated contestant and show how the vote creates alliances.', status: 'planned' as const },
            { episodeNumber: 3, title: 'Episode 3 — The Perfect Act', description: 'A confident contestant becomes the new target after a suspicious conversation.', status: 'planned' as const },
            { episodeNumber: 4, title: 'Episode 4 — The Private Interviews', description: 'Conflicting confessions make the contestants doubt their own theories.', status: 'planned' as const },
            { episodeNumber: 5, title: 'Episode 5 — The Alliance', description: 'Several contestants agree to protect one another, but one secretly breaks the deal.', status: 'planned' as const },
            { episodeNumber: 6, title: 'Episode 6 — The Wrong Suspect', description: 'The group eliminates someone they are certain is the outsider.', status: 'planned' as const },
            { episodeNumber: 7, title: 'Episode 7 — The Pattern', description: 'A contestant notices that everyone seems to be hiding the same kind of fear.', status: 'planned' as const },
            { episodeNumber: 8, title: 'Episode 8 — The House Turns', description: 'An argument fractures the remaining alliances, and the vote becomes personal.', status: 'planned' as const },
            { episodeNumber: 9, title: 'Episode 9 — No One Trusts Anyone', description: 'The contestants are close to the final two, but their theories contradict one another.', status: 'planned' as const },
            { episodeNumber: 10, title: 'Episode 10 — Two Remain', description: 'The final vote leaves two contestants facing the prize briefcase.', status: 'planned' as const },
            { episodeNumber: 11, title: 'Episode 11 — The Real Twist', description: 'The host reveals that every contestant believed he was the outsider.', status: 'planned' as const },
          ]
        : [
            {
              episodeNumber,
              title: `Episode ${episodeNumber}${result.title ? ` — ${result.title}` : ''}`,
              description: result.scenes[0]?.narratorLine || 'Active episode storyboard.',
              status: 'completed' as const,
            },
          ];

  const episodes: SeriesEpisodeState[] = roadmapEpisodes.map((r) => {
    const existingEp = existing?.episodes.find((e) => e.episodeNumber === r.episodeNumber);
    if (r.episodeNumber === episodeNumber) {
      return {
        episodeNumber: r.episodeNumber,
        title: r.title,
        description: r.description,
        status: 'completed',
        targetDurationSeconds: result.totalDurationSeconds || 48,
        approvedScenes: result.scenes,
        eliminatedContestants: existingEp?.eliminatedContestants || [],
        notes: result.authorNotes,
      };
    }
    return existingEp || {
      episodeNumber: r.episodeNumber,
      title: r.title,
      description: r.description,
      status: r.status,
      eliminatedContestants: [],
    };
  });

  const state: SeriesContinuityState = {
    seriesId: resolvedTitle.toLowerCase().replace(/[^a-z0-9]/g, '_'),
    seriesTitle: resolvedTitle,
    genre: (result.storyBible?.worldStyle as string) || "Narrative Series",
    corePremise: result.title || result.scenes[0]?.narratorLine || "Series narrative arc",
    languageRule: "Preserve character and narrative continuity across all episodes.",
    totalEpisodes: episodes.length,
    format: options?.format || existing?.format,
    platform: options?.platform || existing?.platform,
    generationMode: result.generationMode || existing?.generationMode,
    targetVideoDuration: result.targetVideoDuration || existing?.targetVideoDuration,
    styleProfile: result.styleProfile,
    characterSheet: result.characterSheet || {},
    locationSheet: result.locationSheet || {},
    storyBible: result.storyBible,
    activeEpisodeNumber: episodeNumber,
    episodes,
    lastUpdated: Date.now(),
  };

  saveSeriesContinuity(state);
  return state;
}

/**
 * Checks whether persistent continuity exists for the given series
 */
export function hasSavedSeriesContinuity(seriesTitle: string = "Untitled Series"): boolean {
  return loadSeriesContinuity(seriesTitle) !== null;
}
