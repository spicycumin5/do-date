// @vitest-environment jsdom
// Idea files going up to and coming back from an in-memory Firestore.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ local: new Map(), cloud: new Map(), listener: null, deny: false }));
vi.mock('../src/state/filedb.js', () => ({
  dbGet: async id => h.local.get(id), dbPut: async r => { h.local.set(r.id, r); }, dbDelete: async id => { h.local.delete(id); },
  dbClear: async () => h.local.clear(), dbAll: async () => [...h.local.values()],
}));
vi.mock('firebase/firestore', () => {
  const path = (base, segs) => [base.path, ...segs].filter(Boolean).join('/');
  const snap = p => ({ id: p.split('/').pop(), exists: () => h.cloud.has(p), data: () => h.cloud.get(p) });
  return {
    Bytes: { fromUint8Array: b => ({ toUint8Array: () => b.slice() }) },
    collection: (base, ...segs) => ({ path: path(base, segs) }),
    doc: (base, ...segs) => ({ path: path(base, segs) }),
    getDoc: async ref => snap(ref.path),
    setDoc: async (ref, data) => {
      if (h.deny) throw new Error('permission-denied');
      h.cloud.set(ref.path, data);
    },
    updateDoc: async (ref, data) => { Object.assign(h.cloud.get(ref.path), data); },
    deleteDoc: async ref => { h.cloud.delete(ref.path); },
    onSnapshot: (col, opts, next) => {
      const depth = col.path.split('/').length + 1;
      h.listener = () => next({
        metadata: { fromCache: false, hasPendingWrites: false },
        docs: [...h.cloud.keys()].filter(k => k.startsWith(col.path) && k.split('/').length === depth).map(snap),
      });
      return () => {};
    },
  };
});

import { initFileSync } from '../src/sync/media.js';
import { addFile, getFile } from '../src/state/media.js';
import { createIdea, emptyWorkspace } from '../src/state/model.js';
import { replaceWorkspace, workspace } from '../src/state/store.js';
import { ORPHAN_MS, PART_BYTES } from '../src/lib/files.js';

const flush = () => new Promise(r => setTimeout(r, 20));
const start = () => {
  const onMessage = vi.fn();
  return { onMessage, sync: initFileSync({ db: { path: '' }, uid: 'me', onChange() {}, onMessage }) };
};

beforeEach(() => {
  h.local.clear(); h.cloud.clear(); h.deny = false;
  replaceWorkspace(emptyWorkspace());
});

describe('file sync', () => {
  it('uploads in parts, and downloads the same bytes where the file is missing', async () => {
    const bytes = Uint8Array.from({ length: PART_BYTES * 2 + 5 }, (_, i) => (i * 7) % 256);
    const id = await addFile(new Blob([bytes], { type: 'audio/wav' }));
    workspace.projects[0].ideas.push(createIdea('audio', { fileId: id }));
    const { sync } = start();
    h.listener();
    expect(await sync.flush()).toBe(0);
    expect(h.cloud.get(`users/me/media/${id}`)).toMatchObject({ type: 'audio/wav', parts: 3 });

    h.local.clear();
    const back = await getFile(id);
    expect(back.type).toBe('audio/wav');
    expect(Buffer.from(await back.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);
    expect(h.local.has(id)).toBe(true);
    sync.stop();
  });

  it('says so when files cannot sync, and reports them as unsynced', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.deny = true;
    const id = await addFile(new Blob(['x'], { type: 'image/png' }));
    workspace.projects[0].ideas.push(createIdea('image', { fileId: id }));
    const { sync, onMessage } = start();
    h.listener();
    expect(await sync.flush()).toBe(1);
    expect(sync.status()).toBe('error');
    expect(onMessage).toHaveBeenCalledTimes(1);
    sync.stop();
  });

  it('removes long-unused account files with all their parts, and only marks newly unused ones', async () => {
    h.cloud.set('users/me/media/old', { parts: 1, orphanAt: Date.now() - ORPHAN_MS - 1 });
    h.cloud.set('users/me/media/old/parts/0', {});
    h.cloud.set('users/me/media/fresh', { parts: 0, orphanAt: 0 });
    const { sync } = start();
    h.listener();
    await flush();
    expect([...h.cloud.keys()]).toEqual(['users/me/media/fresh']);
    expect(h.cloud.get('users/me/media/fresh').orphanAt).toBeGreaterThan(0);
    sync.stop();
  });
});
