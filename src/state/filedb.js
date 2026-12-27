// The browser's file store: an IndexedDB table of { id, blob, orphanAt }. localStorage is too small for files.

const DB = 'dodate.files';
const STORE = 'files';
let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch(e => { opening = null; throw e; });
  return opening;
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const dbGet = id => run('readonly', s => s.get(id));
export const dbPut = record => run('readwrite', s => s.put(record));
export const dbDelete = id => run('readwrite', s => s.delete(id));
export const dbClear = () => run('readwrite', s => s.clear());
export const dbAll = () => run('readonly', s => s.getAll());
