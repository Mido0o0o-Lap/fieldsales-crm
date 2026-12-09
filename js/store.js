/**
 * store.js
 * تخزين محلي على الجهاز بـ IndexedDB (يتحمل حجماً أكبر من localStorage ولا يضيع عند إغلاق التطبيق).
 * - cache: آخر نسخة من البيانات المقروءة من الخادم لعرضها عند انقطاع الإنترنت.
 * - outbox: العمليات المسجلة بدون إنترنت في انتظار الإرسال (طابور المزامنة).
 * إذا لم يكن IndexedDB متاحاً (وضع التصفح الخفي في بعض المتصفحات) يعمل بذاكرة مؤقتة فقط.
 */
const DB_NAME = 'fs-crm';
const DB_VERSION = 1;
let dbPromise = null;
const memory = { cache: new Map(), outbox: new Map() };

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    if (!('indexedDB' in window)) return resolve(null);
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache');
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    if (!db) return resolve(fn(null));
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const store = {
  get(name, key) {
    return tx(name, 'readonly', s => s ? s.get(key) : null).then(v => v === undefined || v === null ? (memory[name].get(key) ?? null) : v);
  },
  put(name, value, key) {
    if (name === 'outbox') memory.outbox.set(value.id, value); else memory[name].set(key, value);
    return tx(name, 'readwrite', s => s ? (key === undefined ? s.put(value) : s.put(value, key)) : null).catch(() => null);
  },
  del(name, key) {
    memory[name].delete(key);
    return tx(name, 'readwrite', s => s ? s.delete(key) : null).catch(() => null);
  },
  all(name) {
    return tx(name, 'readonly', s => s ? s.getAll() : null).then(v => v || Array.from(memory[name].values()));
  },
  clear(name) {
    memory[name].clear();
    return tx(name, 'readwrite', s => s ? s.clear() : null).catch(() => null);
  }
};
