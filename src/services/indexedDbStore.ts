export const STORYFRAME_IDB_NAME = 'storyframe_db_v1';
export const STORYFRAME_IDB_VERSION = 1;

export type StoryFrameIdbStoreName =
  | 'history'
  | 'series'
  | 'presets'
  | 'checkpoints'
  | 'copiedBeats'
  | 'meta';

export const IDB_HYDRATED_EVENT = 'storyframe:idb-hydrated';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let idbBlockedOrUnavailable = false;

export function isIndexedDbAvailable(): boolean {
  if (idbBlockedOrUnavailable) return false;
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export function markIndexedDbHydrated(): void {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(IDB_HYDRATED_EVENT));
    } catch {
      // Ignore event dispatch issues in restricted environments
    }
  }
}

export function openStoryFrameDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(STORYFRAME_IDB_NAME, STORYFRAME_IDB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('history')) {
          const historyStore = db.createObjectStore('history', { keyPath: 'id' });
          historyStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains('series')) {
          db.createObjectStore('series', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('presets')) {
          const presetsStore = db.createObjectStore('presets', { keyPath: 'id' });
          presetsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('checkpoints')) {
          const ckptStore = db.createObjectStore('checkpoints', { keyPath: 'key' });
          ckptStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('copiedBeats')) {
          db.createObjectStore('copiedBeats', { keyPath: 'fingerprint' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        const errName = request.error?.name || '';
        if (errName === 'SecurityError' || errName === 'InvalidStateError') {
          idbBlockedOrUnavailable = true;
        }
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        // Resolve gracefully and clear dbPromise so future operations can retry once unblocked
        dbPromise = null;
        resolve(null);
      };
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'SecurityError') {
        idbBlockedOrUnavailable = true;
      }
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbGetAll<T>(storeName: StoryFrameIdbStoreName): Promise<T[]> {
  const db = await openStoryFrameDb();
  if (!db) return [];

  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbPut<T>(storeName: StoryFrameIdbStoreName, value: T): Promise<boolean> {
  const db = await openStoryFrameDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbPutMany<T>(
  storeName: StoryFrameIdbStoreName,
  values: T[]
): Promise<boolean> {
  if (values.length === 0) return true;
  const db = await openStoryFrameDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const value of values) {
        store.put(value);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(
  storeName: StoryFrameIdbStoreName,
  key: IDBValidKey
): Promise<boolean> {
  const db = await openStoryFrameDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbClear(storeName: StoryFrameIdbStoreName): Promise<boolean> {
  const db = await openStoryFrameDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
