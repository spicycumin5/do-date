// Syncs idea files through Firestore: users/{uid}/media/{fileId} describes a file, and its bytes sit in
// .../parts/{n}, because one document holds at most 1 MiB. The description is written last, so if it exists
// the file is complete. Files upload in the background and download when they're first shown.

import { Bytes, collection, deleteDoc, doc, getDoc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { classifyFile, splitBytes, sweepPlan, usedFileIds } from '../lib/files.js';
import { filesArrived, localFile, setRemote } from '../state/media.js';
import { workspace, subscribe } from '../state/store.js';

/** `onChange()` fires when `status()` may have changed: 'saving' | 'error' | null (nothing to do). */
export function initFileSync({ db, uid, onChange, onMessage }) {
  const media = collection(db, 'users', uid, 'media');
  const partRef = (id, n) => doc(media, id, 'parts', String(n));

  const remote = new Set(); // files the account has
  let known = false;        // whether `remote` has loaded
  let stopped = false, running = null, again = false, failed = false, warned = false, busy = false, swept = false;

  function problem(e) {
    console.error('[do-date] file sync failed', e);
    failed = true;
    if (!warned && usedFileIds(workspace).size) {
      warned = true;
      onMessage("Files in Ideas couldn't sync to your account. They're still saved in this browser.", 6000);
    }
    onChange();
  }

  /** Files the workspace uses that exist here but not in the account. */
  async function waiting() {
    const ids = [];
    for (const id of usedFileIds(workspace)) if (!remote.has(id) && await localFile(id)) ids.push(id);
    return ids;
  }

  async function uploadFile(id) {
    const blob = await localFile(id);
    if (!blob) return;
    const parts = splitBytes(new Uint8Array(await blob.arrayBuffer()));
    for (let n = 0; n < parts.length; n++) {
      if (stopped) return;
      await setDoc(partRef(id, n), { data: Bytes.fromUint8Array(parts[n]) });
    }
    await setDoc(doc(media, id), { type: blob.type, size: blob.size, parts: parts.length, orphanAt: 0 });
    remote.add(id);
  }

  async function uploadAll() {
    do {
      again = false;
      const ids = await waiting();
      busy = ids.length > 0;
      if (busy) onChange();
      for (const id of ids) {
        if (stopped) return;
        await uploadFile(id);
      }
    } while (again && !stopped);
    failed = false;
  }

  function sync() {
    if (stopped || !known || !navigator.onLine) return running;
    if (running) { again = true; return running; }
    running = uploadAll().catch(problem).finally(() => {
      running = null;
      if (busy) { busy = false; onChange(); }
    });
    return running;
  }

  async function download(id) {
    if (known && !remote.has(id)) return null;
    const meta = (await getDoc(doc(media, id))).data();
    if (!meta || !classifyFile({ type: String(meta.type) })) return null;
    const parts = await Promise.all(Array.from({ length: meta.parts }, (_, n) => getDoc(partRef(id, n))));
    if (parts.some(p => !p.exists())) return null;
    return new Blob(parts.map(p => p.data().data.toUint8Array()), { type: meta.type });
  }

  /** Once per visit: removes account files that have gone unused for a week. */
  async function sweep(docs) {
    const plan = sweepPlan(docs.map(d => ({ id: d.id, orphanAt: d.data().orphanAt })), usedFileIds(workspace));
    for (const id of plan.mark) await updateDoc(doc(media, id), { orphanAt: Date.now() });
    for (const id of plan.unmark) await updateDoc(doc(media, id), { orphanAt: 0 });
    for (const id of plan.remove) {
      const count = docs.find(d => d.id === id).data().parts;
      for (let n = 0; n < count; n++) await deleteDoc(partRef(id, n));
      await deleteDoc(doc(media, id));
    }
  }

  const unsubFiles = onSnapshot(media, { includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return; // only trust what the server has
    remote.clear();
    snap.docs.forEach(d => remote.add(d.id));
    known = true;
    filesArrived();
    sync();
    if (!swept) {
      swept = true;
      sweep(snap.docs).catch(e => console.error('[do-date] file clean-up failed', e));
    }
  }, problem);
  const unsubStore = subscribe(() => { sync(); });
  const online = () => { sync(); };
  window.addEventListener('online', online);
  setRemote(download);

  return {
    status: () => (failed && usedFileIds(workspace).size ? 'error' : busy ? 'saving' : null),
    /** Finishes uploading, giving up after `ms`. Resolves to how many files are still only in this browser. */
    async flush(ms = 60000) {
      await Promise.race([sync(), new Promise(r => setTimeout(r, ms))]);
      return (await waiting()).length;
    },
    stop() {
      stopped = true;
      unsubFiles();
      unsubStore();
      window.removeEventListener('online', online);
      setRemote(null);
    },
  };
}
