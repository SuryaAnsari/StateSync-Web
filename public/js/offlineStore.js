const DB_NAME = 'statesync_local_db';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const OUTBOX_STORE = 'outbox';

/**
 * Opens (or upgrades) the browser IndexedDB database isolated per workspace+device key.
 */
function openDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'storageKey' });
      }
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const outbox = db.createObjectStore(OUTBOX_STORE, {
          keyPath: 'id',
          autoIncrement: true,
        });
        outbox.createIndex('byStorageKey', 'storageKey', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function makeStorageKey(workspaceId, deviceId) {
  return `${workspaceId}::${deviceId}`;
}

/**
 * Persists the latest operational snapshot locally (survives offline, close, and crashes).
 */
export async function saveLocalSnapshot({
  workspaceId,
  deviceId,
  baseRevision,
  operationalState,
  dirty = true,
}) {
  const storageKey = makeStorageKey(workspaceId, deviceId);
  const record = {
    storageKey,
    workspaceId,
    deviceId,
    baseRevision,
    operationalState,
    dirty,
    savedAt: new Date().toISOString(),
  };

  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback to localStorage if IndexedDB is blocked
  }

  try {
    window.localStorage.setItem(`statesync:${storageKey}`, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }

  return record;
}

/**
 * Loads the locally cached operational snapshot for this workspace+device.
 */
export async function loadLocalSnapshot(workspaceId, deviceId) {
  const storageKey = makeStorageKey(workspaceId, deviceId);

  try {
    const db = await openDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
      const req = tx.objectStore(SNAPSHOT_STORE).get(storageKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (record) return record;
  } catch {
    // Fallback below
  }

  try {
    const raw = window.localStorage.getItem(`statesync:${storageKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Enqueues an offline mutation entry so changes flush cleanly when connectivity returns.
 */
export async function enqueueOfflineMutation({
  workspaceId,
  deviceId,
  baseRevision,
  reason,
  operationalState,
}) {
  const storageKey = makeStorageKey(workspaceId, deviceId);
  const entry = {
    storageKey,
    workspaceId,
    deviceId,
    baseRevision,
    reason,
    operationalState,
    queuedAt: new Date().toISOString(),
  };

  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).add(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = getFallbackOutbox(storageKey);
    existing.push(entry);
    window.localStorage.setItem(`statesync_outbox:${storageKey}`, JSON.stringify(existing));
  }
}

/**
 * Returns all queued offline mutations for the given workspace and device.
 */
export async function getOfflineOutbox(workspaceId, deviceId) {
  const storageKey = makeStorageKey(workspaceId, deviceId);
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const idx = tx.objectStore(OUTBOX_STORE).index('byStorageKey');
      const req = idx.getAll(storageKey);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return getFallbackOutbox(storageKey);
  }
}

/**
 * Clears all queued mutations once synced with MySQL.
 */
export async function clearOfflineOutbox(workspaceId, deviceId) {
  const storageKey = makeStorageKey(workspaceId, deviceId);
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE);
      const idx = store.index('byStorageKey');
      const req = idx.getAllKeys(storageKey);
      req.onsuccess = () => {
        for (const key of req.result || []) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback cleanup below
  }

  try {
    window.localStorage.removeItem(`statesync_outbox:${storageKey}`);
  } catch {
    // Ignore
  }
}

function getFallbackOutbox(storageKey) {
  try {
    const raw = window.localStorage.getItem(`statesync_outbox:${storageKey}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Removes the locally cached snapshot for this workspace and device (used on explicit reset).
 */
export async function clearLocalSnapshot(workspaceId, deviceId) {
  const storageKey = makeStorageKey(workspaceId, deviceId);
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE).delete(storageKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback cleanup below
  }

  try {
    window.localStorage.removeItem(`statesync:${storageKey}`);
  } catch {
    // Ignore
  }
}
