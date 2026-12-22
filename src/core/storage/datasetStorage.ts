import type { ParsedDataset } from '../types';

export interface SavedDatasetMeta {
  id: string;
  schoolId: string;
  schoolShortName: string;
  schoolName: string;
  themeColor?: string;
  title: string;
  semester: string;
  courseCount: number;
  savedAt: number;
}

interface StoredRecord {
  id: string;
  savedAt: number;
  dataset: ParsedDataset;
}

const DB_NAME = 'smart-tkb-datasets';
const STORE_NAME = 'datasets';
const DB_VERSION = 1;
const MAX_SAVED_DATASETS = 5;

function canUseIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function toMeta(rec: StoredRecord): SavedDatasetMeta {
  const ds = rec.dataset;
  return {
    id: rec.id,
    schoolId: ds.schoolId || 'custom',
    schoolShortName: ds.schoolShortName || ds.schoolId?.toUpperCase() || 'TKB',
    schoolName: ds.schoolName || ds.title || 'TKB tải lên',
    themeColor: ds.themeColor,
    title: ds.title,
    semester: ds.semester,
    courseCount: ds.courseList.length,
    savedAt: rec.savedAt,
  };
}

export async function listSavedDatasets(): Promise<SavedDatasetMeta[]> {
  if (!canUseIndexedDb()) return [];
  try {
    const db = await openDb();
    return await new Promise<SavedDatasetMeta[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const recs = (Array.isArray(req.result) ? req.result : []) as StoredRecord[];
        recs.sort((a, b) => b.savedAt - a.savedAt);
        resolve(recs.map(toMeta));
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function loadDatasetFromDb(id: string): Promise<ParsedDataset | null> {
  if (!canUseIndexedDb() || !id) return null;
  try {
    const db = await openDb();
    return await new Promise<ParsedDataset | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredRecord | undefined;
        resolve(rec?.dataset || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveDatasetToDb(dataset: ParsedDataset): Promise<string> {
  const id = dataset.id || `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (!canUseIndexedDb()) return id;
  try {
    const db = await openDb();
    const record: StoredRecord = {
      id,
      savedAt: Date.now(),
      dataset: { ...dataset, id },
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    });

    // Enforce max limit (keep newest MAX_SAVED_DATASETS)
    const all = await listSavedDatasets();
    if (all.length > MAX_SAVED_DATASETS) {
      const toRemove = all.slice(MAX_SAVED_DATASETS);
      for (const old of toRemove) {
        await deleteDatasetFromDb(old.id);
      }
    }
  } catch {
    // Graceful fallback (private browsing / quota exceeded)
  }
  return id;
}

export async function deleteDatasetFromDb(id: string): Promise<void> {
  if (!canUseIndexedDb() || !id) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore errors
  }
}
