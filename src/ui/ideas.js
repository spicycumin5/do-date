// Ideas boards: images, sounds and links that inspired the project. Paste, drop, or pick files to add.
// Each card has its own board that opens inside it; the Ideas pane shows every card's ideas together.
// Tiles are updated in place, never rebuilt, so embedded players keep playing and notes keep focus.

import { $, $$, esc, scrollBehavior } from './dom.js';
import { toast } from './toast.js';
import { initPlayer, playerState, seek, setLoop, stop, togglePlay } from './player.js';
import { boardWidth, fitBoard, initArrange, isStacked, setSpot, watchTile } from './arrange.js';
import { clampSpot, freeSpot, UNITS } from '../lib/canvas.js';
import { loadStripImages, renderStripPlayers, renderStrips } from './strip.js';
import { describeLink, parseLink } from '../lib/embeds.js';
import { classifyFile, MAX_FILE_BYTES } from '../lib/files.js';
import { addFile, fileUrl, onFilesArrived } from '../state/media.js';
import { createIdea, ideaCounts, ideaName, unitWords } from '../state/model.js';
import { state, commit, snapshot } from '../state/store.js';

const SHRINK_OVER_BYTES = 600 * 1024;
const MAX_IMAGE_SIDE = 1600;

let pane = 'tasks';
let filter = '';          // card id, or '' for all
let shownProject = null;
const openEmbeds = new Set(); // ideas whose embedded player is showing
const openBoards = new Set(); // cards whose board is open
let lastBoard = '';           // the card board used most recently: where a paste goes
const dropPoints = new Map(); // new idea → where it was dropped, in board units
const fresh = new Set();      // ideas just added, to scroll to once they're placed
let pickFor = '';             // card the file picker was opened for

const findIdea = id => state.ideas.find(i => i.id === id);
const ideaOf = el => findIdea(el.closest('.idea')?.dataset.iid);
/** The card an element on a board belongs to; on the Ideas pane, the one it's filtered to. */
const gidOf = el => el.closest('.group')?.dataset.gid ?? filter;
const cardOf = idea => state.groups.find(g => g.id === idea.groupId);
const time = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ---------- adding ---------- */

/** `at` is where on the board they were dropped, if they were; several fan out from there. */
function addIdeas(ideas, gid, at) {
  ideas.forEach((i, n) => {
    state.ideas.push({ ...i, groupId: gid });
    fresh.add(i.id);
    if (at) dropPoints.set(i.id, { x: at.x + n * 40, y: at.y + n * 40 });
  });
  commit({ list: true });
}

function addLink(text, gid = filter, at) {
  const url = parseLink(text);
  if (!url) return false;
  addIdeas([createIdea('link', { url })], gid, at);
  return true;
}

/** Shrinks big photos so they sync quickly. GIFs (animated) and SVGs are kept as they are. */
async function prepareImage(file) {
  if (/gif|svg/.test(file.type)) return file;
  const bmp = await createImageBitmap(file); // also proves the browser can show it
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= SHRINK_OVER_BYTES) { bmp.close(); return file; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const small = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.85));
  return small && small.size < file.size ? small : file;
}

async function addFiles(files, gid = filter, at) {
  const projectId = state.id;
  const added = [];
  let problem = '';
  for (const file of files) {
    const name = file.name || '';
    const c = classifyFile(file);
    if (!c) { problem = `"${name || 'That file'}" isn't an image or a sound.`; continue; }
    let blob;
    try {
      blob = c.kind === 'image' ? await prepareImage(file) : new Blob([file], { type: c.type });
    } catch (e) { problem = `This browser can't read "${name || 'that image'}".`; continue; }
    if (blob.size > MAX_FILE_BYTES) { problem = `"${name}" is over 10 MB. Try a shorter clip or an MP3.`; continue; }
    try {
      const fileId = await addFile(blob);
      const title = c.kind === 'audio' ? name.replace(/\.\w+$/, '') : ''; // a picture speaks for itself
      added.push(createIdea(c.kind, { fileId, title }));
    } catch (e) {
      console.error('[do-date] file not stored', e);
      problem = "This browser couldn't store that file. It may be out of space or in private mode.";
    }
  }
  if (added.length && state.id !== projectId) problem = 'You switched projects before that finished, so nothing was added.';
  else if (added.length) addIdeas(added, gid, at);
  if (problem) toast(problem, null, 6000);
}

/** Takes whatever a paste or drop carries. Files win: a copied image usually comes with its page's HTML too. */
function addFrom(data, gid = filter, at) {
  const files = [...data.files];
  if (files.length) { addFiles(files, gid, at); return true; }
  const uri = data.getData('text/uri-list').split(/\r?\n/).find(l => l && !l.startsWith('#'));
  return addLink(uri || data.getData('text/plain'), gid, at);
}

/* ---------- tiles ---------- */

function mediaHTML(idea) {
  if (idea.kind === 'image') return '<button class="idea-img" data-idea="zoom" aria-label="View larger"><img alt="" draggable="false" hidden><span class="idea-wait">Loading…</span></button>';
  if (idea.kind === 'audio') {
    return `
      <div class="idea-audio">
        <button class="play" data-idea="play" aria-label="Play">▶</button>
        <input type="range" class="scrub" min="0" max="1" step="0.01" value="0" disabled aria-label="Position">
        <span class="idea-time"></span>
        <button class="loop" data-idea="loop">Loop</button>
      </div>`;
  }
  const d = describeLink(idea.url);
  const out = `<a class="doc-link" href="${esc(idea.url)}" target="_blank" rel="noopener noreferrer">Open in ${esc(d.site)} <span aria-hidden="true">↗</span></a>`;
  if (!d.src) return `<div class="idea-link">${out}</div>`;
  const still = d.shape === 'pin'; // a picture, not a player: always showing
  if (!still && !openEmbeds.has(idea.id)) {
    return `
      <button class="idea-face" data-idea="embed" aria-label="Play ${esc(d.label)}"><span class="face-play" aria-hidden="true">▶</span>${esc(d.site)}</button>
      <div class="idea-out">${out}</div>`;
  }
  return `
    <iframe class="embed embed-${d.shape}"${still ? ' scrolling="no"' : ''} src="${esc(d.src)}" title="${esc(d.label)}" loading="lazy" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
    <div class="idea-out">${out}${still ? '' : '<button class="doc-btn" data-idea="embed">Close player</button>'}</div>`;
}

/** What the media part of a tile depends on; it's rebuilt only when this changes. */
const mediaKey = i => [i.kind, i.url, i.fileId, openEmbeds.has(i.id)].join('|');

function makeTile(idea) {
  const li = document.createElement('li');
  li.className = `idea is-${idea.kind}`;
  li.dataset.iid = idea.id;
  li.dataset.kind = idea.kind;
  li.innerHTML = `
    <div class="idea-media"></div>
    <input class="idea-title" aria-label="Title" spellcheck="false">
    <textarea class="idea-note" rows="1" aria-label="Note"></textarea>
    <div class="idea-foot">
      <button class="idea-grip" aria-label="Move idea. Drag it, or use the arrow keys." title="Drag to move">⋮⋮</button>
      <select class="idea-card"></select>
      <button class="doc-btn" data-idea="note">+ Note</button>
      <button class="icon del" data-idea="delete" aria-label="Delete idea">✕</button>
    </div>
    <button class="idea-resize" aria-label="Resize idea. Drag it, or use the arrow keys." title="Drag to resize"></button>`;
  watchTile(li);
  return li;
}

async function loadImage(li, idea) {
  const url = await fileUrl(idea.fileId);
  const img = $('.idea-img img', li);
  if (!img) return;
  if (url) img.src = url;
  img.hidden = !url;
  const wait = $('.idea-wait', li);
  wait.hidden = !!url;
  wait.textContent = "This image isn't on this device yet.";
  if (url) await img.decode?.().catch(() => {}); // its height decides where it fits
  li.dataset.loaded = '1';
  settleSoon();
}

/** Empty titles and notes stay out of sight, except while they're being typed in. */
function showFields(li, idea) {
  const title = $('.idea-title', li), note = $('.idea-note', li);
  title.hidden = idea.kind !== 'audio' && !idea.title && title !== document.activeElement;
  note.hidden = !idea.note && note !== document.activeElement;
  $('[data-idea="note"]', li).hidden = !note.hidden;
}

const setValue = (el, v) => { if (el.value !== v && el !== document.activeElement) el.value = v; };

function patchTile(li, idea, words) {
  const key = mediaKey(idea);
  if (li.dataset.key !== key) {
    li.dataset.key = key;
    $('.idea-media', li).innerHTML = mediaHTML(idea);
    if (idea.kind === 'image') loadImage(li, idea);
  }
  if (!li.matches('.moving, .resizing')) setSpot(li, idea[spotKey(li.parentElement)]);
  setValue($('.idea-title', li), idea.title);
  setValue($('.idea-note', li), idea.note);
  const img = $('.idea-img img', li);
  if (img) img.alt = ideaName(idea);
  showFields(li, idea);
  const sel = $('.idea-card', li);
  sel.setAttribute('aria-label', `${words.One} this idea is for`);
  sel.innerHTML = `<option value="">Whole project</option>${groupOptions()}`;
  sel.value = cardOf(idea) ? idea.groupId : '';
  if (idea.kind === 'audio') patchPlayer(li, idea);
}

const groupOptions = () => state.groups.map(g => `<option value="${esc(g.id)}">${esc(g.name || 'Untitled')}</option>`).join('');

function patchPlayer(li, idea) {
  const p = playerState();
  const on = p.id === idea.id;
  const play = $('.play', li), scrub = $('.scrub', li), loop = $('.loop', li);
  const label = on && p.playing ? 'Pause' : 'Play';
  if (play.getAttribute('aria-label') !== label) {
    play.setAttribute('aria-label', label);
    play.textContent = label === 'Pause' ? '❚❚' : '▶';
  }
  scrub.disabled = !on || !p.duration;
  scrub.max = on && p.duration ? p.duration : 1;
  scrub.value = on ? p.time : 0;
  scrub.setAttribute('aria-valuetext', on ? `${time(p.time)} of ${time(p.duration)}` : 'Not playing');
  $('.idea-time', li).textContent = on ? `${time(p.time)} / ${time(p.duration)}` : '';
  loop.classList.toggle('on', idea.loop);
  loop.setAttribute('aria-pressed', idea.loop);
}

function renderPlayers() {
  for (const li of $$('.idea .idea-audio')) {
    const idea = ideaOf(li);
    if (idea) patchPlayer(li.closest('.idea'), idea);
  }
  renderStripPlayers();
}

/* ---------- boards ---------- */

/** Shows `ideas` (oldest first) as tiles, newest first, reusing the ones already there. */
function renderTiles(list, ideas) {
  const words = unitWords(state);
  const tiles = new Map();
  const ids = new Set(ideas.map(i => i.id));
  for (const li of [...list.children]) {
    if (ids.has(li.dataset.iid)) tiles.set(li.dataset.iid, li);
    else li.remove();
  }
  // Walk the list, inserting only what's new or out of place. moveBefore keeps a moved tile's player running;
  // browsers without it reload the player.
  let at = list.firstElementChild;
  for (const idea of [...ideas].reverse()) {
    const li = tiles.get(idea.id) || makeTile(idea);
    if (li === at) at = at.nextElementSibling;
    else if (li.parentElement === list && list.moveBefore) list.moveBefore(li, at);
    else list.insertBefore(li, at);
    patchTile(li, idea, words);
  }
  fitBoard(list);
  settleSoon();
}

/** A card's board and the board with every idea keep separate layouts. */
const spotKey = list => (list.id === 'ideas' && !filter ? 'spotAll' : 'spot');
const topZ = (list, key) => Math.max(0, ...[...list.children].map(li => findIdea(li.dataset.iid)?.[key]?.z || 0));
const START_PX = { image: 210, audio: 260, link: 254 };

let settling = 0;
function settleSoon() {
  settling ||= setTimeout(() => { settling = 0; settle(); }, 0);
}

/** Finds a place for tiles that don't have one yet: where they were dropped, or else the first gap they fit in. */
function settle() {
  let placed = false, show = null;
  for (const list of $$('.ideas')) {
    if (isStacked(list) || list.closest('[hidden]')) continue;
    const key = spotKey(list);
    const W = boardWidth(list);
    const units = px => (px / W) * UNITS;
    const boxes = [];
    for (const li of list.children) {
      const s = findIdea(li.dataset.iid)?.[key];
      if (s) boxes.push({ ...s, h: units(li.offsetHeight) });
    }
    for (const li of list.children) {
      const idea = findIdea(li.dataset.iid);
      if (!idea || idea[key] || (idea.kind === 'image' && !li.dataset.loaded)) continue;
      const w = Math.min(UNITS, units(START_PX[idea.kind]));
      li.style.setProperty('--w', w);
      const h = units(li.offsetHeight || 120);
      const at = dropPoints.get(idea.id);
      const pos = at ? { x: at.x - w / 2, y: at.y - h / 2 } : freeSpot(boxes, w, h);
      dropPoints.delete(idea.id);
      idea[key] = clampSpot({ ...pos, w, z: topZ(list, key) + 1 });
      boxes.push({ ...idea[key], h });
      placed = true;
      if (fresh.delete(idea.id)) show = li;
    }
  }
  if (!placed) return;
  commit();
  show?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
}

const boardHTML = () => `
  <form class="idea-add">
    <input class="text-input idea-url" placeholder="Paste a link or an image" aria-label="Link to add" inputmode="url" autocomplete="off" spellcheck="false">
    <button class="btn" type="submit">Add link</button>
    <button class="btn" type="button" data-idea-pick>Choose files</button>
  </form>
  <ul class="ideas"></ul>
  <button class="board-hide" data-board-hide>Hide ideas</button>`;

/** Is this card's board on screen? A collapsed card keeps its board open for when it's expanded again. */
const boardShowing = gid => pane === 'tasks' && openBoards.has(gid) && !state.groups.find(g => g.id === gid)?.collapsed;

function renderCardBoards() {
  const counts = ideaCounts(state);
  for (const card of $$('#groups .group')) {
    const gid = card.dataset.gid;
    const board = $('.g-board', card);
    const showing = boardShowing(gid);
    const toggle = $('[data-act="ideas"]', card);
    if (toggle) { // absent while the card's doc link is being edited
      const n = counts.get(gid) || 0;
      toggle.textContent = showing ? 'Hide ideas' : n ? `${n} ${n === 1 ? 'idea' : 'ideas'}` : '+ Add idea';
      toggle.classList.toggle('has-ideas', showing || n > 0);
      toggle.setAttribute('aria-expanded', showing);
    }
    board.hidden = !showing;
    if (!showing) { board.textContent = ''; continue; } // hidden players would keep playing
    if (!board.firstElementChild) board.innerHTML = boardHTML();
    renderTiles($('.ideas', board), state.ideas.filter(i => i.groupId === gid));
  }
}

function renderPane() {
  const words = unitWords(state);
  $('#ideaFilterRow').hidden = !state.groups.length;
  $('#ideaFilter').innerHTML = `<option value="">All ideas</option>${groupOptions()}`;
  $('#ideaFilter').value = filter;
  const shown = state.ideas.filter(i => !filter || i.groupId === filter);
  renderTiles($('#ideas'), shown);
  const empty = $('#ideasEmpty');
  empty.hidden = shown.length > 0;
  empty.innerHTML = `<h3>${filter ? `No ideas for this ${esc(words.one)} yet` : 'No ideas yet'}</h3>
    Copy an image from Pinterest and paste it here, drop in a sample, or paste a link to a reel.`;
}

export function showPane(next) {
  if (next !== pane) openEmbeds.clear();
  fresh.clear();
  pane = next;
  renderIdeas();
}

/** Opens or closes the board inside a card. An empty one opens ready for a link. */
export function toggleBoard(gid, open = !openBoards.has(gid)) {
  if (open) {
    if (!openBoards.has(gid)) fresh.clear(); // added while it was closed: nothing to scroll to
    openBoards.add(gid);
    lastBoard = gid;
  }
  else {
    openBoards.delete(gid);
    for (const i of state.ideas) if (i.groupId === gid) openEmbeds.delete(i.id);
  }
  renderIdeas();
  if (open && !state.ideas.some(i => i.groupId === gid)) focusAdd(gid);
}

const cardEl = gid => $$('#groups .group').find(c => c.dataset.gid === gid);
const focusAdd = gid => $('.g-board .idea-url', cardEl(gid))?.focus();

export function renderIdeas() {
  if (shownProject !== state.id) {
    if (shownProject) { pane = 'tasks'; stop(); }
    shownProject = state.id;
    filter = '';
    openEmbeds.clear();
    openBoards.clear();
  }
  const playing = playerState().id;
  if (playing && !findIdea(playing)) stop();
  if (filter && !state.groups.some(g => g.id === filter)) filter = '';
  for (const id of openEmbeds) if (!findIdea(id)) openEmbeds.delete(id);

  const onIdeas = pane === 'ideas';
  $('#taskPane').hidden = onIdeas;
  $('#ideaPane').hidden = !onIdeas;
  for (const b of $$('.pane-switch [data-pane]')) {
    b.classList.toggle('on', b.dataset.pane === pane);
    b.setAttribute('aria-pressed', b.dataset.pane === pane);
  }
  $('#ideaCount').textContent = state.ideas.length || '';
  renderCardBoards();
  if (onIdeas) return renderPane();
  $('#ideas').textContent = '';
  renderStrips(boardShowing);
}

/* ---------- events ---------- */

async function zoom(idea) {
  const src = await fileUrl(idea.fileId);
  if (!src) return toast("This image isn't on this device yet.");
  const box = $('#lightbox');
  const img = $('img', box);
  img.src = src;
  img.alt = ideaName(idea);
  box.showModal();
}

function onClick(e) {
  const btn = e.target.closest('[data-idea]');
  const idea = btn && ideaOf(btn);
  if (!idea) return;
  switch (btn.dataset.idea) {
    case 'zoom':
      zoom(idea);
      break;
    case 'play':
      togglePlay(idea);
      break;
    case 'loop':
      idea.loop = !idea.loop;
      setLoop(idea.id, idea.loop);
      commit();
      break;
    case 'embed': {
      const li = btn.closest('.idea');
      if (!openEmbeds.delete(idea.id)) { stop(); openEmbeds.add(idea.id); }
      renderIdeas();
      if (openEmbeds.has(idea.id)) makeRoom(li, idea);
      $('[data-idea="embed"]', li).focus();
      break;
    }
    case 'note': {
      const li = btn.closest('.idea');
      const note = $('.idea-note', li);
      note.hidden = false;
      note.focus();
      showFields(li, idea);
      break;
    }
    case 'delete': {
      const snap = snapshot();
      state.ideas.splice(state.ideas.indexOf(idea), 1);
      commit({ list: true });
      toast(`Deleted "${ideaName(idea)}"`, snap);
      break;
    }
  }
}

function onPlace(id, spot, list) {
  const idea = findIdea(id);
  if (!idea) return;
  idea[spotKey(list)] = spot;
  commit();
}

function onTransfer(id, gid, spot) {
  const idea = findIdea(id);
  const card = state.groups.find(g => g.id === gid);
  if (!idea || !card) return renderIdeas();
  const snap = snapshot();
  idea.groupId = gid;
  idea.spot = spot;
  commit({ list: true });
  toast(`Moved to "${card.name || 'Untitled'}"`, snap);
}

/** Players need more room than the button that opens them. */
function makeRoom(li, idea) {
  const list = li.parentElement;
  const key = spotKey(list);
  const s = idea[key];
  if (!s || isStacked(list) || describeLink(idea.url).shape === 'pin') return;
  idea[key] = clampSpot({ ...s, z: topZ(list, key) + 1 }, (328 / boardWidth(list)) * UNITS);
  commit();
}

/** Clicks on the previews in the task list. */
function onStripClick(e) {
  const btn = e.target.closest('[data-strip]');
  if (!btn) return;
  const gid = btn.closest('.group').dataset.gid;
  if (btn.dataset.strip === 'add') {
    toggleBoard(gid, true);
    return focusAdd(gid);
  }
  const idea = findIdea(btn.dataset.iid);
  if (!idea) return;
  if (btn.dataset.strip === 'zoom') zoom(idea);
  else if (btn.dataset.strip === 'play') togglePlay(idea);
  else {
    if (describeLink(idea.url).shape !== 'pin') { stop(); openEmbeds.add(idea.id); }
    toggleBoard(gid, true);
    const li = $$('.g-board .idea', cardEl(gid)).find(x => x.dataset.iid === idea.id);
    if (openEmbeds.has(idea.id)) makeRoom(li, idea);
    li.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    $('[data-idea="embed"], .idea-card', li).focus({ preventScroll: true });
  }
}

function onInput(e) {
  const idea = ideaOf(e.target);
  if (!idea) return;
  if (e.target.matches('.scrub')) return seek(idea.id, +e.target.value);
  if (e.target.matches('.idea-title')) idea.title = e.target.value;
  else if (e.target.matches('.idea-note')) idea.note = e.target.value;
  else return;
  commit();
}

const workspaceActive = () => !$('#workspace').hidden
  && !document.body.matches('.settings-open, .sheet-open') && !$('#lightbox').open;

/** Where a paste belongs: null (nowhere), a card's id, or '' for the whole project. */
function pasteTarget(el) {
  if (!workspaceActive()) return null;
  if (pane === 'ideas') return filter;
  const here = el.closest?.('.group')?.dataset.gid;
  return [here, lastBoard, ...openBoards].find(gid => gid && cardEl(gid) && boardShowing(gid)) ?? null;
}
const isTextField = el => el instanceof Element && el.matches('textarea, input:not([type="range"], [type="checkbox"], [type="file"])');

function onPaste(e) {
  const gid = e.clipboardData ? pasteTarget(e.target) : null;
  if (gid === null) return;
  // In a text field, pasted text is just text; only a pure file (a copied image) goes to the board.
  if (isTextField(e.target) && (!e.clipboardData.files.length || e.clipboardData.getData('text/plain'))) return;
  e.preventDefault();
  if (!addFrom(e.clipboardData, gid)) toast('Paste an image, a sound file or a link.');
}

/** Drops land on the board, or on a card in the task list, which puts them in that card's ideas. */
function initDrop() {
  let fromPage = false; // dragging something that's already on this page, such as a card being reordered
  document.addEventListener('dragstart', () => { fromPage = true; });
  document.addEventListener('dragend', () => { fromPage = false; });

  const hasFiles = e => e.dataTransfer.types.includes('Files');
  const takes = e => !fromPage && !!e.dataTransfer && workspaceActive()
    && (hasFiles(e) || (e.dataTransfer.types.includes('text/uri-list') && !isTextField(e.target)));
  const targetOf = e => (pane === 'ideas' ? $('#ideaPane') : e.target.closest?.('.group'));
  const mark = el => {
    for (const x of $$('.dropping')) if (x !== el) x.classList.remove('dropping');
    el?.classList.add('dropping');
  };

  document.addEventListener('dragover', e => {
    if (!takes(e)) return;
    const el = targetOf(e);
    mark(el);
    if (!el && !hasFiles(e)) return;
    e.preventDefault(); // even off target: otherwise a missed file would open in place of the app
    e.dataTransfer.dropEffect = el ? 'copy' : 'none';
  });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) mark(null); });
  document.addEventListener('drop', e => {
    mark(null);
    if (!takes(e)) return;
    const el = targetOf(e);
    if (!el && !hasFiles(e)) return;
    e.preventDefault();
    const list = el && $('.ideas', el);
    const box = list && !list.closest('[hidden]') && !isStacked(list) && list.getBoundingClientRect();
    const at = box && e.clientY >= box.top && e.clientY <= box.bottom
      ? { x: ((e.clientX - box.left) / boardWidth(list)) * UNITS, y: ((e.clientY - box.top) / boardWidth(list)) * UNITS } : undefined;
    if (el && !addFrom(e.dataTransfer, el.dataset.gid ?? filter, at)) toast('Drop an image, a sound file or a link.');
  });
}

export function initIdeas() {
  initPlayer({ onChange: renderPlayers, onError: msg => toast(msg, null, 5000) });
  onFilesArrived(() => {
    for (const li of $$('.idea.is-image')) {
      if ($('.idea-img img', li).hidden) loadImage(li, ideaOf(li));
    }
    loadStripImages();
  });

  $('.pane-switch').addEventListener('click', e => {
    const b = e.target.closest('[data-pane]');
    if (b) showPane(b.dataset.pane);
  });
  $('#ideaFilter').addEventListener('change', e => { filter = e.target.value; renderIdeas(); });
  $('#ideaFiles').addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    addFiles(files, pickFor);
  });

  // Boards come and go inside cards, so everything is handled from the column that holds them all.
  const list = $('#listCol');
  list.addEventListener('submit', e => {
    if (!e.target.matches('.idea-add')) return;
    e.preventDefault();
    const input = $('.idea-url', e.target);
    if (addLink(input.value, gidOf(input))) input.value = '';
    else toast("That doesn't look like a link.");
    input.focus();
  });
  list.addEventListener('click', e => {
    const pick = e.target.closest('[data-idea-pick]');
    if (!pick) return;
    pickFor = gidOf(pick);
    $('#ideaFiles').click();
  });
  list.addEventListener('click', e => {
    const hide = e.target.closest('[data-board-hide]');
    if (!hide) return;
    const card = hide.closest('.group');
    toggleBoard(card.dataset.gid, false);
    // The board above the button just vanished, so bring the card back into view.
    card.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    $('[data-act="ideas"]', card)?.focus({ preventScroll: true });
  });
  list.addEventListener('focusout', e => {
    if (!e.target.matches('.idea-title, .idea-note')) return;
    const li = e.target.closest('.idea');
    setTimeout(() => { // once focus has moved, and after any click that caused it
      const idea = li.isConnected && ideaOf(li);
      if (idea) showFields(li, idea);
    }, 150);
  });
  for (const type of ['pointerdown', 'focusin']) {
    list.addEventListener(type, e => {
      const board = e.target.closest('.g-board');
      if (board) lastBoard = gidOf(board);
    });
  }
  list.addEventListener('click', onClick);
  $('#groups').addEventListener('click', onStripClick);
  list.addEventListener('input', onInput);
  list.addEventListener('change', e => {
    const idea = e.target.matches('.idea-card') && ideaOf(e.target);
    if (!idea) return;
    idea.groupId = e.target.value;
    idea.spot = null; // its place was on the other board
    commit({ list: true });
  });
  list.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.idea-title')) e.target.blur(); });

  initArrange(list, { onPlace, onTransfer });

  const box = $('#lightbox');
  box.addEventListener('click', () => box.close());
  document.addEventListener('paste', onPaste);
  initDrop();
}
