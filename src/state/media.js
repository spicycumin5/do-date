// Files behind ideas (images and sounds). The workspace holds only their ids; the bytes live in this browser,
// and when signed in, sync/media.js plugs in a way to fetch the ones other devices added.

import { dbAll, dbClear, dbDelete, dbGet, dbPut } from './filedb.js';
import { uid } from './model.js';
import { classifyFile, fromBase64, sweepPlan, toBase64, usedFileIds, MAX_FILE_BYTES } from '../lib/files.js';

const urls = new Map(); // file id → promise of an object URL
const listeners = new Set();
let fetchRemote = null;

/** `fn(id)` resolves to a Blob or null; pass null when signed out. */
export function setRemote(fn) {
  fetchRemote = fn;
}

/** Fires when files that weren't available may have become so. */
export function onFilesArrived(fn) {
  listeners.add(fn);
}
export const filesArrived = () => listeners.forEach(fn => fn());

export async function addFile(blob) {
  const id = uid();
  await dbPut({ id, blob, orphanAt: 0 });
  return id;
}

export const localFile = async id => (await dbGet(id))?.blob ?? null;

/** The file's Blob from this browser or the account, or null if neither has it. */
export async function getFile(id) {
  const local = await localFile(id);
  if (local || !fetchRemote) return local;
  const source = fetchRemote;
  const blob = await source(id);
  if (blob && source === fetchRemote) await dbPut({ id, blob, orphanAt: 0 });
  return blob;
}

/** An object URL for the file, or null if it isn't available (yet). */
export function fileUrl(id) {
  if (!urls.has(id)) {
    const p = getFile(id).then(b => b && URL.createObjectURL(b)).catch(e => {
      console.error('[do-date] file failed to load', e);
      return null;
    }).then(url => {
      if (!url && urls.get(id) === p) urls.delete(id); // try again next time
      return url;
    });
    urls.set(id, p);
  }
  return urls.get(id);
}

export async function clearFiles() {
  for (const p of urls.values()) p.then(u => u && URL.revokeObjectURL(u));
  urls.clear();
  await dbClear();
}

/** Run at startup: removes files that have gone unused for a week (see sweepPlan). */
export async function cleanUpFiles(workspace) {
  const records = await dbAll();
  const plan = sweepPlan(records, usedFileIds(workspace));
  const byId = new Map(records.map(r => [r.id, r]));
  const now = Date.now();
  for (const id of plan.mark) await dbPut({ ...byId.get(id), orphanAt: now });
  for (const id of plan.unmark) await dbPut({ ...byId.get(id), orphanAt: 0 });
  for (const id of plan.remove) await dbDelete(id);
}

/** Every file the workspace uses, as { id: { type, data } } with base64 data, plus how many couldn't be read. */
export async function exportFiles(workspace) {
  const files = {};
  let missing = 0;
  for (const id of usedFileIds(workspace)) {
    const blob = await getFile(id).catch(() => null);
    if (blob) files[id] = { type: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) };
    else missing++;
  }
  return { files, missing };
}

/** Stores the files an imported workspace uses. Anything that isn't an image or a sound is skipped. */
export async function importFiles(files, workspace) {
  if (!files || typeof files !== 'object') return;
  for (const id of usedFileIds(workspace)) {
    const f = Object.hasOwn(files, id) ? files[id] : null;
    if (typeof f?.data !== 'string' || !classifyFile({ type: String(f.type) }) || await localFile(id)) continue;
    const bytes = fromBase64(f.data);
    if (bytes.length <= MAX_FILE_BYTES) await dbPut({ id, blob: new Blob([bytes], { type: f.type }), orphanAt: 0 });
  }
}
