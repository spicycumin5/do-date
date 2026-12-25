// Recognizes links to a Google Doc, or to a file in Google Drive.

const DOC_PATH = /^\/document\/(.*\/)?d\/[\w-]+/;
const DRIVE_PATH = /^\/file\/(.*\/)?d\/[\w-]+/;

/** Returns a clean https link, or null if `text` isn't one. The scheme is optional: "docs.google.com/document/d/…" works. */
export function parseDocUrl(text) {
  const raw = String(text ?? '').trim();
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch (e) { return null; }
  const ok = (u.hostname === 'docs.google.com' && DOC_PATH.test(u.pathname))
    || (u.hostname === 'drive.google.com' && (DRIVE_PATH.test(u.pathname) || (u.pathname === '/open' && u.searchParams.has('id'))));
  return ok ? `https://${u.hostname}${u.pathname}${u.search}${u.hash}` : null;
}
