// Geometry for the freeform ideas boards. No DOM.
// A "spot" is where a tile sits: { x, y, w, z, h? }. x, y and w are in thousandths of the board's width, so a layout
// keeps its proportions on any screen. z is the stacking order. h is an embed's height relative to its width.

export const UNITS = 1000;
const MAX_Y = 100000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Keeps a spot on the board: whole tile inside the sides, and not above the top. `minW` is the narrowest allowed. */
export function clampSpot(s, minW = 60) {
  const w = clamp(s.w, Math.min(minW, UNITS), UNITS);
  const spot = { x: Math.round(clamp(s.x, 0, UNITS - w)), y: Math.round(clamp(s.y, 0, MAX_Y)), w: Math.round(w), z: s.z || 0 };
  if (s.h) spot.h = +clamp(s.h, 0.2, 6).toFixed(3);
  return spot;
}

/** Coerces an untrusted spot (storage, imports, the cloud) into a valid one, or null: the board will place it. */
export function normalizeSpot(raw) {
  if (!raw || ![raw.x, raw.y, raw.w].every(Number.isFinite)) return null;
  return clampSpot({ x: raw.x, y: raw.y, w: raw.w, z: Number.isSafeInteger(raw.z) ? raw.z : 0, h: Number.isFinite(raw.h) ? raw.h : 0 });
}

/** The highest, then leftmost, gap where a w × h box fits clear of `boxes` ({ x, y, w, h }, same units). */
export function freeSpot(boxes, w, h, gap = 24, step = 20) {
  const bottom = boxes.reduce((m, b) => Math.max(m, b.y + b.h), 0);
  for (let y = 0; y < bottom + gap; y += step) {
    for (let x = 0; x + w <= UNITS; x += step) {
      if (boxes.every(b => x + w + gap <= b.x || b.x + b.w + gap <= x || y + h + gap <= b.y || b.y + b.h + gap <= y)) return { x, y };
    }
  }
  return { x: 0, y: bottom ? bottom + gap : 0 };
}
