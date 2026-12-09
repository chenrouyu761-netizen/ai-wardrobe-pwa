/**
 * js/db.js
 * Native IndexedDB storage layer for AI Wardrobe PWA.
 * Stores compressed WebP/PNG image Blobs, garment metadata, OOTD outfits,
 * and user settings with full JSON export/import backup support.
 */

const DB_NAME = 'AIWardrobeDB';
const DB_VERSION = 1;

const STORES = {
  ITEMS: 'items',
  OOTDS: 'ootds',
  SETTINGS: 'settings',
};

let dbPromise = null;

/**
 * Open (or return cached) IndexedDB connection.
 */
export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.ITEMS)) {
        const itemStore = db.createObjectStore(STORES.ITEMS, { keyPath: 'id' });
        itemStore.createIndex('category', 'category', { unique: false });
        itemStore.createIndex('colorFamily', 'colorFamily', { unique: false });
        itemStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.OOTDS)) {
        const ootdStore = db.createObjectStore(STORES.OOTDS, { keyPath: 'id' });
        ootdStore.createIndex('date', 'date', { unique: false });
        ootdStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('无法打开 IndexedDB'));
  });

  return dbPromise;
}

function runTx(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;

        try {
          result = fn(store, tx);
        } catch (err) {
          reject(err);
          return;
        }

        if (result && typeof result.onsuccess !== 'undefined') {
          result.onsuccess = () => resolve(result.result);
          result.onerror = () => reject(result.error);
        } else {
          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        }
      })
  );
}

export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ==================== Garment Items CRUD ==================== */

export async function getAllItems() {
  const items = await runTx(STORES.ITEMS, 'readonly', (store) => store.getAll());
  return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getItemById(id) {
  return runTx(STORES.ITEMS, 'readonly', (store) => store.get(id));
}

export async function saveItem(item) {
  const now = Date.now();
  const record = {
    id: item.id || generateId('item'),
    name: item.name || '未命名单品',
    category: item.category || '上衣',
    seasons: Array.isArray(item.seasons) && item.seasons.length ? item.seasons : ['春', '秋'],
    colorFamily: item.colorFamily || '黑白灰',
    colorHex: item.colorHex || '#8E8E93',
    price: Number(item.price) || 0,
    wearCount: Number(item.wearCount) || 0,
    lastWornAt: item.lastWornAt ?? null,
    createdAt: item.createdAt || now,
    updatedAt: now,
    imageBlob: item.imageBlob || null,
    width: item.width || 0,
    height: item.height || 0,
    notes: item.notes || '',
  };
  await runTx(STORES.ITEMS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function updateItem(id, patch) {
  const existing = await getItemById(id);
  if (!existing) throw new Error('未找到该衣物单品');
  const updated = {
    ...existing,
    ...patch,
    id: existing.id,
    updatedAt: Date.now(),
  };
  await runTx(STORES.ITEMS, 'readwrite', (store) => store.put(updated));
  return updated;
}

export async function incrementWearCount(id) {
  const existing = await getItemById(id);
  if (!existing) return null;
  return updateItem(id, {
    wearCount: (Number(existing.wearCount) || 0) + 1,
    lastWornAt: Date.now(),
  });
}

export async function deleteItem(id) {
  return runTx(STORES.ITEMS, 'readwrite', (store) => store.delete(id));
}

/* ==================== OOTD Outfits CRUD ==================== */

export async function getAllOOTDs() {
  const list = await runTx(STORES.OOTDS, 'readonly', (store) => store.getAll());
  return (list || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function saveOOTD(ootd) {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const record = {
    id: ootd.id || generateId('ootd'),
    name: ootd.name || '今日穿搭',
    date: ootd.date || today,
    city: ootd.city || '广州',
    tempRange: ootd.tempRange || '18-25°C',
    weatherNote: ootd.weatherNote || '',
    itemIds: Array.isArray(ootd.itemIds) ? ootd.itemIds : [],
    layers: ootd.layers || {},
    mannequinConfig: ootd.mannequinConfig || null,
    snapshotBlob: ootd.snapshotBlob || null,
    createdAt: ootd.createdAt || now,
  };
  await runTx(STORES.OOTDS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function deleteOOTD(id) {
  return runTx(STORES.OOTDS, 'readwrite', (store) => store.delete(id));
}

/* ==================== Settings CRUD ==================== */

export async function getSetting(key, fallback = null) {
  const record = await runTx(STORES.SETTINGS, 'readonly', (store) => store.get(key));
  return record ? record.value : fallback;
}

export async function setSetting(key, value) {
  await runTx(STORES.SETTINGS, 'readwrite', (store) => store.put({ key, value }));
  return value;
}

/* ==================== Storage Quota Estimate ==================== */

export async function getStorageStats() {
  const [items, ootds] = await Promise.all([getAllItems(), getAllOOTDs()]);
  let blobBytes = 0;
  for (const it of items) {
    if (it.imageBlob) blobBytes += it.imageBlob.size || 0;
  }
  for (const o of ootds) {
    if (o.snapshotBlob) blobBytes += o.snapshotBlob.size || 0;
  }
  let quota = null;
  let usage = null;
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      quota = est.quota || null;
      usage = est.usage || null;
    } catch {
      // Safari private mode may reject estimate()
    }
  }
  return { itemCount: items.length, ootdCount: ootds.length, blobBytes, usage, quota };
}

/* ==================== JSON Backup Export & Import ==================== */

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    if (!blob) {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Blob 转换失败'));
    reader.readAsDataURL(blob);
  });
}

export function dataURLToBlob(dataURL) {
  if (!dataURL || typeof dataURL !== 'string' || !dataURL.startsWith('data:')) {
    return null;
  }
  const [meta, base64] = dataURL.split(',');
  const mimeMatch = meta.match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function exportBackupJSON() {
  const [items, ootds, mannequinConfig] = await Promise.all([
    getAllItems(),
    getAllOOTDs(),
    getSetting('mannequinConfig', null),
  ]);

  const serializedItems = await Promise.all(
    items.map(async (item) => {
      const { imageBlob, ...rest } = item;
      return {
        ...rest,
        imageDataUrl: await blobToDataURL(imageBlob),
      };
    })
  );

  const serializedOOTDs = await Promise.all(
    ootds.map(async (ootd) => {
      const { snapshotBlob, ...rest } = ootd;
      return {
        ...rest,
        snapshotDataUrl: await blobToDataURL(snapshotBlob),
      };
    })
  );

  return {
    app: 'AI-Wardrobe-PWA',
    version: 1,
    exportedAt: new Date().toISOString(),
    mannequinConfig,
    items: serializedItems,
    ootds: serializedOOTDs,
  };
}

export async function importBackupJSON(payload, { merge = true } = {}) {
  if (!payload || payload.app !== 'AI-Wardrobe-PWA' || !Array.isArray(payload.items)) {
    throw new Error('备份文件格式无效，请选择本应用导出的 JSON 文件');
  }

  if (!merge) {
    await runTx(STORES.ITEMS, 'readwrite', (store) => store.clear());
    await runTx(STORES.OOTDS, 'readwrite', (store) => store.clear());
  }

  let importedItems = 0;
  for (const raw of payload.items) {
    const { imageDataUrl, ...rest } = raw;
    const imageBlob = dataURLToBlob(imageDataUrl);
    await saveItem({ ...rest, imageBlob });
    importedItems++;
  }

  let importedOOTDs = 0;
  if (Array.isArray(payload.ootds)) {
    for (const raw of payload.ootds) {
      const { snapshotDataUrl, ...rest } = raw;
      const snapshotBlob = dataURLToBlob(snapshotDataUrl);
      await saveOOTD({ ...rest, snapshotBlob });
      importedOOTDs++;
    }
  }

  if (payload.mannequinConfig) {
    await setSetting('mannequinConfig', payload.mannequinConfig);
  }

  return { importedItems, importedOOTDs };
}
