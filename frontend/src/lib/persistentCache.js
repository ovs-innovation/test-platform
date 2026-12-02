/**
 * Client-Side Persistent Cache using IndexedDB with Memory Fallback.
 * Ensures massive payloads like PYQ Question Bank (2000+ questions per subject)
 * are stored persistently on the user's browser, eliminating redundant network/DB hits
 * and reducing page loading time to 0-10ms (Instant Load).
 */

const DB_NAME = 'edvedum_qb_cache_v22';
const STORE_NAME = 'qb_cache';
const MEMORY_CACHE = new Map();

// Automatically purge stale legacy caches from user browsers to guarantee fresh synchronization
if (typeof window !== 'undefined' && window.indexedDB) {
  try {
    for (let v = 1; v <= 21; v++) {
      window.indexedDB.deleteDatabase(`edvedum_qb_cache_v${v}`);
    }
  } catch (_) { }
}

function openDb() {
  if (typeof window === 'undefined' || !window.indexedDB) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

export const persistentCache = {
  /**
   * Synchronously checks in-memory cache for 0ms instant render.
   */
  getSync(key) {
    const item = MEMORY_CACHE.get(key);
    if (!item) return null;
    const now = Date.now();
    if (item.expiresAt && item.expiresAt <= now) {
      MEMORY_CACHE.delete(key);
      return null;
    }
    return item.data;
  },

  /**
   * Asynchronously retrieves from memory or IndexedDB.
   */
  async get(key) {
    // 1. Try memory first (0ms)
    const memData = persistentCache.getSync(key);
    if (memData !== null) return memData;

    // 2. Try IndexedDB (<10ms)
    try {
      const db = await openDb();
      if (!db) return null;

      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(key);

          req.onsuccess = () => {
            const item = req.result;
            if (!item) {
              resolve(null);
              return;
            }

            const now = Date.now();
            if (item.expiresAt && item.expiresAt <= now) {
              persistentCache.delete(key);
              resolve(null);
              return;
            }

            // Hydrate memory cache for subsequent sync lookups
            MEMORY_CACHE.set(key, item);
            resolve(item.data);
          };

          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    } catch (_) {
      return null;
    }
  },

  /**
   * Stores value into memory and persists to IndexedDB.
   * Default TTL: 5 Minutes (300,000 ms) so edits stay fresh across tabs and deployments
   */
  async set(key, data, ttlMs = 300000) {
    const now = Date.now();
    const item = {
      data,
      timestamp: now,
      expiresAt: now + ttlMs,
    };

    // Store in memory
    MEMORY_CACHE.set(key, item);

    // Persist to IndexedDB
    try {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.put(item, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    } catch (_) { }
  },

  /**
   * Deletes a key or all keys matching a prefix.
   * Properly awaits IndexedDB deletion before resolving.
   */
  async delete(keyOrPrefix) {
    if (!keyOrPrefix) return;

    // Delete from memory
    for (const k of Array.from(MEMORY_CACHE.keys())) {
      if (k === keyOrPrefix || k.startsWith(keyOrPrefix) || (keyOrPrefix === 'qb' && (k.startsWith('qb_') || k.includes('qb')))) {
        MEMORY_CACHE.delete(k);
      }
    }

    // Delete from IndexedDB
    try {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);

          const req = store.getAllKeys();
          req.onsuccess = () => {
            const keys = req.result || [];
            keys.forEach((k) => {
              if (k === keyOrPrefix || k.startsWith(keyOrPrefix) || (keyOrPrefix === 'qb' && (k.startsWith('qb_') || k.includes('qb')))) {
                store.delete(k);
              }
            });
          };
          req.onerror = () => resolve();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    } catch (_) { }
  },

  /**
   * Clears the entire persistent cache.
   */
  async clear() {
    MEMORY_CACHE.clear();
    try {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    } catch (_) { }
  },

  /**
   * In-place mutates a question across any cached question lists in memory and IndexedDB.
   * This guarantees that even before or during background revalidation, any read from cache
   * immediately renders the edited text, diagram, options, and solution.
   */
  async updateQuestionItem(questionId, updatedFields) {
    if (!questionId || !updatedFields) return;
    const numId = Number(questionId);

    // 1. In-place update in memory cache
    for (const [k, item] of MEMORY_CACHE.entries()) {
      if (item && Array.isArray(item.data)) {
        let changed = false;
        const newData = item.data.map((q) => {
          if (Number(q.id) === numId) {
            changed = true;
            return { ...q, ...updatedFields };
          }
          return q;
        });
        if (changed) {
          MEMORY_CACHE.set(k, { ...item, data: newData });
        }
      }
    }

    // 2. In-place update in IndexedDB
    try {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAllKeys();
          req.onsuccess = () => {
            const keys = req.result || [];
            keys.forEach((key) => {
              if (typeof key === 'string' && key.startsWith('qb_')) {
                const getReq = store.get(key);
                getReq.onsuccess = () => {
                  const item = getReq.result;
                  if (item && Array.isArray(item.data)) {
                    let changed = false;
                    const newData = item.data.map((q) => {
                      if (Number(q.id) === numId) {
                        changed = true;
                        return { ...q, ...updatedFields };
                      }
                      return q;
                    });
                    if (changed) {
                      store.put({ ...item, data: newData }, key);
                    }
                  }
                };
              }
            });
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    } catch (_) { }
  }
};
