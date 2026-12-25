import { VideoStudioProjectSchema, type VideoStudioProject } from './types';

const STUDIO_DB_NAME = 'storyframe_video_studio_v1';
const STUDIO_DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_MEDIA = 'media';

interface StoredMediaRecord {
  id: string;
  projectId: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  updatedAt: number;
}

const memoryProjects = new Map<string, VideoStudioProject>();
const memoryMedia = new Map<string, StoredMediaRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(STUDIO_DB_NAME, STUDIO_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'storyboardId' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        const mediaStore = db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
        mediaStore.createIndex('by_project', 'projectId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open Video Studio storage.'));
  });
}

export async function saveStudioProject(project: VideoStudioProject): Promise<void> {
  const stamped: VideoStudioProject = { ...project, updatedAt: Date.now() };
  memoryProjects.set(stamped.storyboardId, stamped);
  if (!hasIndexedDb()) return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put(stamped);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to save Video Studio draft.'));
      };
    });
  } catch (err) {
    console.warn('Video Studio draft saved to memory fallback only:', err);
  }
}

export async function loadStudioProject(storyboardId: string): Promise<VideoStudioProject | null> {
  if (!storyboardId) return null;
  if (!hasIndexedDb()) {
    return memoryProjects.get(storyboardId) ?? null;
  }
  try {
    const db = await openStudioDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).get(storyboardId);
      req.onsuccess = () => {
        db.close();
        resolve(req.result ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to load Video Studio draft.'));
      };
    });
    if (!raw) return memoryProjects.get(storyboardId) ?? null;
    const parsed = VideoStudioProjectSchema.safeParse(raw);
    if (parsed.success) {
      memoryProjects.set(storyboardId, parsed.data);
      return parsed.data;
    }
    return null;
  } catch (err) {
    console.warn('Could not read Video Studio draft from IndexedDB:', err);
    return memoryProjects.get(storyboardId) ?? null;
  }
}

export async function saveStudioMediaBlob(params: {
  id: string;
  projectId: string;
  name: string;
  mimeType: string;
  blob: Blob;
}): Promise<void> {
  const record: StoredMediaRecord = {
    id: params.id,
    projectId: params.projectId,
    name: params.name,
    mimeType: params.mimeType || params.blob.type || 'application/octet-stream',
    size: params.blob.size,
    blob: params.blob,
    updatedAt: Date.now(),
  };
  memoryMedia.set(record.id, record);
  if (!hasIndexedDb()) return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to store media clip.'));
      };
    });
  } catch (err) {
    console.warn('Media clip kept in session memory only:', err);
  }
}

export async function loadStudioMediaBlob(mediaId: string): Promise<Blob | null> {
  if (!mediaId) return null;
  const cached = memoryMedia.get(mediaId);
  if (cached) return cached.blob;
  if (!hasIndexedDb()) return null;
  try {
    const db = await openStudioDb();
    const record = await new Promise<StoredMediaRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get(mediaId);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredMediaRecord) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to read media clip.'));
      };
    });
    if (record) {
      memoryMedia.set(record.id, record);
      return record.blob;
    }
    return null;
  } catch (err) {
    console.warn('Could not load media clip from IndexedDB:', err);
    return null;
  }
}

export async function deleteStudioMediaBlob(mediaId: string): Promise<void> {
  memoryMedia.delete(mediaId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).delete(mediaId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('Could not delete media clip:', err);
  }
}

export async function getStudioStorageStats(projectId?: string): Promise<{
  mediaCount: number;
  totalBytes: number;
  quotaEstimateBytes?: number;
}> {
  let mediaCount = 0;
  let totalBytes = 0;

  if (hasIndexedDb()) {
    try {
      const db = await openStudioDb();
      const rows = await new Promise<StoredMediaRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readonly');
        const store = tx.objectStore(STORE_MEDIA);
        const req = projectId ? store.index('by_project').getAll(projectId) : store.getAll();
        req.onsuccess = () => {
          db.close();
          resolve((req.result as StoredMediaRecord[]) || []);
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      });
      mediaCount = rows.length;
      totalBytes = rows.reduce((acc, row) => acc + (row.size || row.blob?.size || 0), 0);
    } catch {
      const values = Array.from(memoryMedia.values()).filter((r) => !projectId || r.projectId === projectId);
      mediaCount = values.length;
      totalBytes = values.reduce((acc, row) => acc + row.size, 0);
    }
  } else {
    const values = Array.from(memoryMedia.values()).filter((r) => !projectId || r.projectId === projectId);
    mediaCount = values.length;
    totalBytes = values.reduce((acc, row) => acc + row.size, 0);
  }

  let quotaEstimateBytes: number | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number') quotaEstimateBytes = est.quota;
    }
  } catch {
    // Ignore storage estimate permission failures.
  }
  return { mediaCount, totalBytes, quotaEstimateBytes };
}

export async function clearProjectStudioData(projectId: string, storyboardId: string): Promise<void> {
  memoryProjects.delete(storyboardId);
  for (const [k, v] of memoryMedia.entries()) {
    if (v.projectId === projectId) memoryMedia.delete(k);
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_MEDIA], 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(storyboardId);
      const mediaStore = tx.objectStore(STORE_MEDIA);
      const idxReq = mediaStore.index('by_project').getAllKeys(projectId);
      idxReq.onsuccess = () => {
        for (const key of idxReq.result || []) {
          mediaStore.delete(key);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('Could not clear Video Studio data:', err);
  }
}
