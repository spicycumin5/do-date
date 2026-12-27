// Pure helpers for idea files: what's accepted, splitting for Firestore, base64 for exports, and clean-up rules.

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Firestore documents hold at most 1 MiB, so synced files are split into parts a little smaller than that. */
export const PART_BYTES = 900 * 1024;
/** Unused files are kept this long, so an undo or another device that's behind can still need them. */
export const ORPHAN_MS = 7 * 864e5;

const AUDIO_TYPES = {
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
  opus: 'audio/ogg', flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff',
};

/** { kind: 'image' | 'audio', type }, or null if ideas can't hold it. Some systems leave a sound's type blank. */
export function classifyFile({ type = '', name = '' }) {
  if (/^image\/[\w.+-]+$/.test(type)) return { kind: 'image', type };
  if (/^audio\/[\w.+-]+$/.test(type)) return { kind: 'audio', type };
  const byName = !type && AUDIO_TYPES[name.split('.').pop().toLowerCase()];
  return byName ? { kind: 'audio', type: byName } : null;
}

export function splitBytes(bytes, size = PART_BYTES) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += size) parts.push(bytes.subarray(i, i + size));
  return parts;
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** Ids of every file the workspace's ideas use. */
export const usedFileIds = workspace => new Set(workspace.projects.flatMap(p => p.ideas.map(i => i.fileId).filter(Boolean)));

/**
 * Clean-up in two steps. A file nobody uses is first marked with the time; only if it's still unused
 * ORPHAN_MS later is it removed. `records` are { id, orphanAt }.
 */
export function sweepPlan(records, used, now = Date.now()) {
  const plan = { mark: [], unmark: [], remove: [] };
  for (const r of records) {
    if (used.has(r.id)) { if (r.orphanAt) plan.unmark.push(r.id); }
    else if (!r.orphanAt) plan.mark.push(r.id);
    else if (now - r.orphanAt > ORPHAN_MS) plan.remove.push(r.id);
  }
  return plan;
}
