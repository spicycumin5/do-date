// Moving and resizing tiles on a freeform ideas board, with mouse, touch, pen or the arrow keys.
// This moves elements while the user drags; when they let go, the callbacks save the result.

import { $, $$ } from './dom.js';
import { clampSpot, UNITS } from '../lib/canvas.js';

const MOVE_THRESHOLD = 6; // px before a press counts as a drag, so clicks still work
const EDGE = 70;          // px from the window's edge where dragging scrolls the page
const SPARE = 90;         // px of empty canvas kept below the lowest tile, to drag into
const STACK_BELOW = 460;  // px; narrower boards are a plain stack (matches ideas.css)
const MIN_PX = { image: 70, audio: 190, link: 150 };
const CONTROLS = 'input, textarea, select, a, iframe, button:not(.idea-img):not(.idea-grip)';

export const boardWidth = list => list.clientWidth || 600;
export const isStacked = list => list.clientWidth > 0 && list.clientWidth <= STACK_BELOW;
const EMBED_MIN_PX = 250; // Pinterest's preview gets scrollbars below this
const minPx = tile => ($('.embed', tile) ? EMBED_MIN_PX : MIN_PX[tile.dataset.kind] || 70);
const minUnits = (tile, W) => (minPx(tile) / W) * UNITS;

export function setSpot(tile, s) {
  tile.classList.toggle('unplaced', !s);
  if (!s) return;
  tile.spot = s;
  for (const k of ['x', 'y', 'w', 'z']) tile.style.setProperty(`--${k}`, s[k]);
  const frame = $('.embed', tile);
  if (frame) {
    frame.style.aspectRatio = s.h ? `1 / ${s.h}` : '';
    frame.style.height = s.h ? 'auto' : '';
  }
}

/** Makes a board tall enough for its tiles, with some room to spare. */
export function fitBoard(list) {
  if (isStacked(list)) { list.style.height = ''; return; }
  let bottom = 0;
  for (const t of list.children) if (!t.matches('.unplaced')) bottom = Math.max(bottom, t.offsetTop + t.offsetHeight);
  list.style.height = bottom ? `${bottom + SPARE}px` : '';
}

const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  const lists = new Set();
  for (const { target } of entries) {
    if (!target.offsetHeight) continue;
    target.style.gridRowEnd = `span ${target.offsetHeight + 14}`; // packs the stacked layout
    lists.add(target.parentElement);
  }
  lists.forEach(fitBoard);
});
export const watchTile = tile => watcher?.observe(tile);

/**
 * `onPlace(id, spot, list)`: moved or resized on its own board.
 * `onTransfer(id, gid, spot | null)`: dropped on another card; without a spot, its board wasn't open.
 */
export function initArrange(root, { onPlace, onTransfer }) {
  let drag = null;

  /** The highest stacking order among the other tiles. */
  const topZ = list => Math.max(0, ...[...list.children].map(t => (t !== drag.tile && t.spot?.z) || 0));

  /** Where the pointer is on a board, in units, for a tile held at the drag's offset. */
  function spotAt(list, x, y) {
    const r = list.getBoundingClientRect();
    const W = boardWidth(list);
    const w = Math.min(UNITS, (drag.width / W) * UNITS);
    return clampSpot({ ...drag.from, w, x: ((x - drag.offX - r.left) / W) * UNITS, y: ((y - drag.offY - r.top) / W) * UNITS, z: topZ(list) + 1 },
      minUnits(drag.tile, W));
  }

  const within = (r, x, y) => x >= r.left - 16 && x <= r.right + 16 && y >= r.top - 16 && y <= r.bottom + 16;

  function start() {
    const { tile } = drag;
    drag.started = true;
    tile.classList.add('moving');
    document.body.classList.add('arranging');
    // Shown while the tile is carried outside its own board, which would clip it.
    const ghost = tile.cloneNode(true);
    $$('iframe', ghost).forEach(f => f.remove()); // a copy would load the player again
    ghost.classList.add('idea-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = `${drag.width}px`;
    ghost.hidden = true;
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.frame = requestAnimationFrame(tick);
  }

  /** Follows the pointer, and scrolls when it's held near the top or bottom of the window. */
  function tick() {
    if (!drag?.started) return;
    const { x, y } = drag;
    const pull = y < EDGE ? y - EDGE : y > innerHeight - EDGE ? y - (innerHeight - EDGE) : 0;
    if (pull) window.scrollBy(0, pull / 5);
    follow();
    drag.frame = requestAnimationFrame(tick);
  }

  function follow() {
    const { x, y, tile, list, ghost } = drag;
    const home = within(list.getBoundingClientRect(), x, y);
    const card = home ? null : document.elementFromPoint(x, y)?.closest('#groups .group');
    drag.card = card && card !== tile.closest('.group') ? card : null;
    for (const el of $$('.put-here')) if (el !== drag.card) el.classList.remove('put-here');
    drag.card?.classList.add('put-here');
    ghost.hidden = home;
    tile.classList.toggle('away', !home);
    drag.spot = home ? spotAt(list, x, y) : null;
    setSpot(tile, drag.spot || drag.from);
    fitBoard(list);
    if (!home) ghost.style.transform = `translate(${x - drag.offX}px, ${y - drag.offY}px)`;
  }

  function resize() {
    const { tile, list, from, width, frameH, W } = drag;
    const s = { ...from };
    s.w = Math.min(((width + drag.x - drag.startX) / W) * UNITS, UNITS - from.x);
    if (frameH) {
      const px = Math.max((s.w / UNITS) * W, EMBED_MIN_PX);
      s.h = Math.max(80, frameH + drag.y - drag.startY) / px;
    }
    drag.spot = clampSpot(s, minUnits(tile, W));
    setSpot(tile, drag.spot);
    fitBoard(list);
  }

  root.addEventListener('pointerdown', e => {
    const tile = e.target.closest('.idea');
    const list = tile?.parentElement;
    if (!tile?.spot || e.button !== 0 || drag || isStacked(list)) return;
    const corner = e.target.closest('.idea-resize');
    const grip = e.target.closest('.idea-grip');
    // On touch, only the handles drag; anywhere else has to scroll the page.
    if (!corner && !grip && (e.pointerType === 'touch' || e.target.closest(CONTROLS))) return;
    const r = tile.getBoundingClientRect();
    drag = {
      mode: corner ? 'resize' : 'move', tile, list, id: tile.dataset.iid, pointer: e.pointerId, from: tile.spot,
      W: boardWidth(list), width: r.width, frameH: $('.embed', tile)?.offsetHeight || 0,
      offX: e.clientX - r.left, offY: e.clientY - r.top, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
    };
    if (corner) {
      e.preventDefault();
      tile.classList.add('resizing');
      document.body.classList.add('arranging');
    }
  });

  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.mode === 'resize') resize();
    else if (!drag.started && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > MOVE_THRESHOLD) start();
  });

  function finish(keep) {
    if (!drag) return;
    if (keep && drag.started) follow();
    const d = drag;
    let dropped = null;
    if (keep && d.card) {
      const board = $('.g-board:not([hidden]) .ideas', d.card);
      if (board && !isStacked(board) && within(board.getBoundingClientRect(), d.x, d.y)) dropped = spotAt(board, d.x, d.y);
    }
    drag = null;
    cancelAnimationFrame(d.frame);
    d.ghost?.remove();
    d.card?.classList.remove('put-here');
    d.tile.classList.remove('moving', 'resizing', 'away');
    document.body.classList.remove('arranging');
    if (d.started) {
      // Letting go over an image would otherwise also click it.
      const swallow = e => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    }
    if (keep && d.card) onTransfer(d.id, d.card.dataset.gid, dropped);
    else if (keep && d.spot) onPlace(d.id, d.spot, d.list);
    else {
      setSpot(d.tile, d.from);
      fitBoard(d.list);
    }
  }
  window.addEventListener('pointerup', e => { if (e.pointerId === drag?.pointer) finish(true); });
  window.addEventListener('pointercancel', e => { if (e.pointerId === drag?.pointer) finish(false); });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !drag) return;
    e.stopPropagation();
    finish(false);
  }, true);

  root.addEventListener('keydown', e => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const handle = dir && e.target.closest('.idea-grip, .idea-resize');
    const tile = handle?.closest('.idea');
    if (!tile?.spot) return;
    e.preventDefault();
    const by = e.shiftKey ? 100 : 20;
    const s = { ...tile.spot };
    if (handle.matches('.idea-grip')) { s.x += dir[0] * by; s.y += dir[1] * by; }
    else s.w = Math.min(s.w + (dir[0] || dir[1]) * by, UNITS - s.x);
    onPlace(tile.dataset.iid, clampSpot(s, minUnits(tile, boardWidth(tile.parentElement))), tile.parentElement);
  });
}
