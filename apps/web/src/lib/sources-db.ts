import type { SourceItem } from "@coframe/ai-core";

const DB_NAME = "coframe-sources-v1";
const STORE_NAME = "sources_by_board";
const memFallback = new Map<string, SourceItem[]>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadBoardSources(boardId: string): Promise<SourceItem[]> {
  const db = await openDb();
  if (!db) return memFallback.get(boardId) ?? [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(boardId);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as SourceItem[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveBoardSources(boardId: string, items: SourceItem[]): Promise<void> {
  memFallback.set(boardId, items);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(items, boardId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
