import { HistoryItem } from '../types';
import {
  getHistoryItems,
  hydrateHistoryFromIndexedDB,
  importHistoryItems,
} from './historyStorage';
import {
  hydrateStylePresetsFromIndexedDB,
  importStylePresets,
  loadStylePresets,
  StylePreset,
} from './stylePresetStorage';
import {
  hydrateSeriesContinuityFromIndexedDB,
  importSeriesContinuityStates,
  listAllSeriesContinuity,
  SeriesContinuityState,
} from './seriesContinuityStorage';
import { hydrateCheckpointsFromIndexedDB } from './groundedCheckpoint';
import {
  CopiedBeatsRecord,
  exportCopiedBeatsRecords,
  hydrateCopiedBeatsFromIndexedDB,
  importCopiedBeatsRecords,
} from './copiedBeatsStorage';
import { isIndexedDbAvailable, markIndexedDbHydrated } from './indexedDbStore';

export interface StoryFrameWorkspaceBackup {
  version: 1;
  app: 'StoryFrame';
  exportedAt: string;
  history: HistoryItem[];
  stylePresets: StylePreset[];
  seriesContinuity: SeriesContinuityState[];
  copiedBeats: CopiedBeatsRecord[];
}

let hydrationPromise: Promise<void> | null = null;

export function hydrateAllIndexedDbStorage(): Promise<void> {
  if (hydrationPromise) {
    return hydrationPromise;
  }

  hydrationPromise = (async () => {
    try {
      await Promise.all([
        hydrateHistoryFromIndexedDB(),
        hydrateStylePresetsFromIndexedDB(),
        hydrateSeriesContinuityFromIndexedDB(),
        hydrateCheckpointsFromIndexedDB(),
        hydrateCopiedBeatsFromIndexedDB(),
      ]);
    } finally {
      markIndexedDbHydrated();
    }
  })();

  return hydrationPromise;
}

export function getStorageEngineLabel(): 'IndexedDB' | 'LocalStorage' {
  return isIndexedDbAvailable() ? 'IndexedDB' : 'LocalStorage';
}

export function buildWorkspaceBackup(): StoryFrameWorkspaceBackup {
  return {
    version: 1,
    app: 'StoryFrame',
    exportedAt: new Date().toISOString(),
    history: getHistoryItems(),
    stylePresets: loadStylePresets(),
    seriesContinuity: listAllSeriesContinuity(),
    copiedBeats: exportCopiedBeatsRecords(),
  };
}

export async function restoreWorkspaceBackup(
  rawInput: unknown,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{
  historyCount: number;
  presetsCount: number;
  seriesCount: number;
}> {
  if (!rawInput || typeof rawInput !== 'object') {
    throw new Error('Invalid backup file: expected a JSON object.');
  }

  const parsed = rawInput as Partial<StoryFrameWorkspaceBackup>;
  if (parsed.app !== 'StoryFrame' && !Array.isArray(parsed.history) && !Array.isArray(parsed.stylePresets)) {
    throw new Error('Unrecognized backup format. Please select a StoryFrame backup .json file.');
  }

  const incomingHistory = Array.isArray(parsed.history) ? parsed.history : [];
  const incomingPresets = Array.isArray(parsed.stylePresets) ? parsed.stylePresets : [];
  const incomingSeries = Array.isArray(parsed.seriesContinuity) ? parsed.seriesContinuity : [];
  const incomingCopied = Array.isArray(parsed.copiedBeats) ? parsed.copiedBeats : [];

  const [nextHistory, nextPresets] = await Promise.all([
    importHistoryItems(incomingHistory, mode),
    importStylePresets(incomingPresets, mode),
    importSeriesContinuityStates(incomingSeries, mode),
    importCopiedBeatsRecords(incomingCopied, mode),
  ]);

  markIndexedDbHydrated();

  return {
    historyCount: nextHistory.length,
    presetsCount: nextPresets.length,
    seriesCount: listAllSeriesContinuity().length,
  };
}
