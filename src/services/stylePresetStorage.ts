import { GenerationMode, StoryFormat, VideoWorkflowMode } from '../types';
import { getSafeLocalStorage, readJsonStorage, writeJsonStorage } from './storageUtils';
import {
  idbClear,
  idbDelete,
  idbGetAll,
  idbPut,
  idbPutMany,
  isIndexedDbAvailable,
} from './indexedDbStore';

export const STYLE_PRESETS_STORAGE_KEY = 'storyframe_style_presets_v1';
const MAX_LOCALSTORAGE_PRESETS = 30;
const MAX_IDB_PRESETS = 200;

export interface StylePreset {
  id: string;
  name: string;
  characterStyle: string;
  includeFormatAndDuration: boolean;
  format?: StoryFormat;
  generationMode?: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  targetVideoDuration?: number;
  updatedAt: number;
}

export interface SaveStylePresetInput {
  id?: string;
  name: string;
  characterStyle: string;
  includeFormatAndDuration: boolean;
  format?: StoryFormat;
  generationMode?: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  targetVideoDuration?: number;
}

let memoryFallbackPresets: StylePreset[] = [];
let presetsCache: StylePreset[] | null = null;
let hasLocalMutationBeforeHydrate = false;
let clearedBeforeHydrate = false;

function sanitizePresetsList(raw: unknown, maxLimit = MAX_IDB_PRESETS): StylePreset[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is StylePreset => {
      return (
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StylePreset).id === 'string' &&
        typeof (item as StylePreset).name === 'string' &&
        typeof (item as StylePreset).characterStyle === 'string' &&
        (item as StylePreset).name.trim().length > 0 &&
        (item as StylePreset).characterStyle.trim().length > 0
      );
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, maxLimit);
}

function readLegacyLocalPresets(): StylePreset[] {
  if (!getSafeLocalStorage()) {
    return [...memoryFallbackPresets];
  }
  return sanitizePresetsList(
    readJsonStorage<unknown>(STYLE_PRESETS_STORAGE_KEY, []),
    MAX_LOCALSTORAGE_PRESETS
  );
}

export async function hydrateStylePresetsFromIndexedDB(): Promise<StylePreset[]> {
  if (!isIndexedDbAvailable()) {
    if (presetsCache === null) {
      presetsCache = readLegacyLocalPresets();
    }
    return [...presetsCache];
  }

  try {
    const [idbItems, legacyItems] = await Promise.all([
      idbGetAll<StylePreset>('presets'),
      Promise.resolve(readLegacyLocalPresets()),
    ]);

    const mergedMap = new Map<string, StylePreset>();
    if (!clearedBeforeHydrate) {
      for (const item of sanitizePresetsList(idbItems, MAX_IDB_PRESETS)) {
        mergedMap.set(item.id, item);
      }
      const missingFromIdb: StylePreset[] = [];
      for (const legacy of legacyItems) {
        if (!mergedMap.has(legacy.id)) {
          mergedMap.set(legacy.id, legacy);
          missingFromIdb.push(legacy);
        }
      }
      if (missingFromIdb.length > 0) {
        const persisted = await idbPutMany('presets', missingFromIdb);
        if (persisted) {
          try {
            getSafeLocalStorage()?.removeItem(STYLE_PRESETS_STORAGE_KEY);
          } catch {
            // Ignore cleanup failure
          }
        }
      } else if (legacyItems.length > 0 && idbItems.length > 0) {
        try {
          getSafeLocalStorage()?.removeItem(STYLE_PRESETS_STORAGE_KEY);
        } catch {
          // Ignore cleanup failure
        }
      }
    }

    if (hasLocalMutationBeforeHydrate && presetsCache) {
      for (const localItem of presetsCache) {
        mergedMap.set(localItem.id, localItem);
      }
      void idbPutMany('presets', presetsCache);
    }

    const sorted = sanitizePresetsList(Array.from(mergedMap.values()), MAX_IDB_PRESETS);
    presetsCache = sorted;
    return [...sorted];
  } catch {
    if (presetsCache === null) {
      presetsCache = readLegacyLocalPresets();
    }
    return [...presetsCache];
  }
}

export function loadStylePresets(): StylePreset[] {
  if (presetsCache !== null) {
    return [...presetsCache];
  }
  const initial = readLegacyLocalPresets();
  presetsCache = initial;
  return [...initial];
}

function writePresetsToFallback(presets: StylePreset[]): StylePreset[] {
  const clean = sanitizePresetsList(presets, MAX_LOCALSTORAGE_PRESETS);
  if (!getSafeLocalStorage()) {
    memoryFallbackPresets = clean;
    presetsCache = clean;
    return clean;
  }
  writeJsonStorage(STYLE_PRESETS_STORAGE_KEY, clean);
  presetsCache = clean;
  return clean;
}

export function saveStylePreset(input: SaveStylePresetInput): {
  presets: StylePreset[];
  saved: StylePreset;
  overwritten: boolean;
} {
  const trimmedName = input.name.trim();
  const trimmedStyle = input.characterStyle.trim();
  if (!trimmedName) {
    throw new Error('Enter a preset name before saving.');
  }
  if (!trimmedStyle) {
    throw new Error('Enter a visual style description before saving a preset.');
  }

  const existing = loadStylePresets();
  const normalizedTargetName = trimmedName.toLowerCase();
  const matchIndex = existing.findIndex(
    (p) => (input.id && p.id === input.id) || p.name.trim().toLowerCase() === normalizedTargetName
  );
  const overwritten = matchIndex >= 0;

  const entry: StylePreset = {
    id: overwritten
      ? existing[matchIndex].id
      : `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    characterStyle: trimmedStyle,
    includeFormatAndDuration: Boolean(input.includeFormatAndDuration),
    ...(input.includeFormatAndDuration
      ? {
          format: input.format,
          generationMode: input.generationMode,
          videoWorkflow: input.generationMode === 'video' ? 'i2v' : undefined,
          targetVideoDuration: input.targetVideoDuration,
        }
      : {}),
    updatedAt: Date.now(),
  };

  const nextRaw = overwritten
    ? existing.map((p, idx) => (idx === matchIndex ? entry : p))
    : [entry, ...existing];

  hasLocalMutationBeforeHydrate = true;

  if (isIndexedDbAvailable()) {
    const clean = sanitizePresetsList(nextRaw, MAX_IDB_PRESETS);
    presetsCache = clean;
    void idbPut('presets', entry);
    return {
      presets: [...clean],
      saved: entry,
      overwritten,
    };
  }

  const savedList = writePresetsToFallback(nextRaw);
  return {
    presets: [...savedList],
    saved: entry,
    overwritten,
  };
}

export function deleteStylePreset(id: string): StylePreset[] {
  const next = loadStylePresets().filter((p) => p.id !== id);
  hasLocalMutationBeforeHydrate = true;

  if (isIndexedDbAvailable()) {
    presetsCache = next;
    void idbDelete('presets', id);
    return [...next];
  }

  return [...writePresetsToFallback(next)];
}

export function clearAllStylePresets(): void {
  hasLocalMutationBeforeHydrate = true;
  clearedBeforeHydrate = true;
  presetsCache = [];
  memoryFallbackPresets = [];

  try {
    getSafeLocalStorage()?.removeItem(STYLE_PRESETS_STORAGE_KEY);
  } catch {
    // Ignore localStorage cleanup errors
  }

  if (isIndexedDbAvailable()) {
    void idbClear('presets');
  }
}

export async function importStylePresets(
  incomingPresets: StylePreset[],
  mode: 'merge' | 'replace' = 'merge'
): Promise<StylePreset[]> {
  const cleanIncoming = sanitizePresetsList(incomingPresets, MAX_IDB_PRESETS);
  const current = mode === 'replace' ? [] : loadStylePresets();
  const mergedMap = new Map<string, StylePreset>();
  for (const preset of current) {
    mergedMap.set(preset.id, preset);
  }
  for (const preset of cleanIncoming) {
    mergedMap.set(preset.id, preset);
  }

  const maxLimit = isIndexedDbAvailable() ? MAX_IDB_PRESETS : MAX_LOCALSTORAGE_PRESETS;
  const combined = sanitizePresetsList(Array.from(mergedMap.values()), maxLimit);
  hasLocalMutationBeforeHydrate = true;
  presetsCache = combined;

  if (isIndexedDbAvailable()) {
    if (mode === 'replace') {
      await idbClear('presets');
    }
    await idbPutMany('presets', combined);
  } else {
    writePresetsToFallback(combined);
  }

  return [...combined];
}

/**
 * Resolves only the fields permitted by the preset's includeFormatAndDuration setting,
 * preventing style presets from silently flipping 16:9 / 9:16 or clip durations unless opted in.
 */
export function applyStylePresetToState(preset: StylePreset): {
  characterStyle: string;
  format?: StoryFormat;
  generationMode?: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  targetVideoDuration?: number;
} {
  if (!preset.includeFormatAndDuration) {
    return {
      characterStyle: preset.characterStyle,
    };
  }
  return {
    characterStyle: preset.characterStyle,
    format: preset.format,
    generationMode: preset.generationMode,
    videoWorkflow: preset.generationMode === 'video' ? 'i2v' : undefined,
    targetVideoDuration: preset.targetVideoDuration,
  };
}
