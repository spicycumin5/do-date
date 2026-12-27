// The ideas board: images, sounds and links that inspired the project. Paste, drop, or pick files to add.
// Tiles are updated in place, never rebuilt, so embedded players keep playing and notes keep focus.

import { $, $$, esc, scrollBehavior } from './dom.js';
import { toast } from './toast.js';
import { initPlayer, playerState, seek, setLoop, stop, togglePlay } from './player.js';
import { loadStripImages, renderStripPlayers, renderStrips } from './strip.js';
import { describeLink, parseLink } from '../lib/embeds.js';
import { classifyFile, MAX_FILE_BYTES } from '../lib/files.js';
import { addFile, fileUrl, onFilesArrived } from '../state/media.js';
import { createIdea, unitWords } from '../state/model.js';
import { state, commit, snapshot } from '../state/store.js';

const SHRINK_OVER_BYTES = 600 * 1024;
const MAX_IMAGE_SIDE = 1600;

let pane = 'tasks';
let filter = '';          // card id, or '' for all
let shownProject = null;
const openEmbeds = new Set(); // ideas whose embedded player is showing

const findIdea = id => state.ideas.find(i => i.id === id);
const ideaOf = el => findIdea(el.closest('.idea')?.dataset.iid);
const cardOf = idea => state.groups.find(g => g.id === idea.groupId);
const time = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ---------- adding ---------- */

function addIdeas(ideas, gid) {
  for (const i of ideas) state.ideas.push({ ...i, groupId: gid });
  commit({ list: true });
}

function addLink(text, gid = filter) {
  const url = parseLink(text);
  if (!url) return false;
  addIdeas([createIdea('link', { url, title: describeLink(url).label })], gid);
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

async function addFiles(files, gid = filter) {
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
      const title = /^image\.\w+$/.test(name) || !name ? 'Pasted image' : name.replace(/\.\w+$/, '');
      added.push(createIdea(c.kind, { fileId, title }));
    } catch (e) {
      console.error('[do-date] file not stored', e);
      problem = "This browser couldn't store that file. It may be out of space or in private mode.";
    }
  }
  if (added.length && state.id !== projectId) problem = 'You switched projects before that finished, so nothing was added.';
  else if (added.length) addIdeas(added, gid);
  if (problem) toast(problem, null, 6000);
}

/** Takes whatever a paste or drop carries. Files win: a copied image usually comes with its page's HTML too. */
function addFrom(data, gid = filter) {
  const files = [...data.files];
  if (files.length) { addFiles(files, gid); return true; }
  const uri = data.getData('text/uri-list').split(/\r?\n/).find(l => l && !l.startsWith('#'));
  return addLink(uri || data.getData('text/plain'), gid);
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
      <button class="idea-face" data-idea="embed"><span class="face-play" aria-hidden="true">▶</span>Play ${esc(d.label)}</button>
      <div class="idea-out">${out}</div>`;
  }
  return `
    <iframe class="embed embed-${d.shape}" src="${esc(d.src)}" title="${esc(d.label)}" loading="lazy" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
    <div class="idea-out">${out}${still ? '' : '<button class="doc-btn" data-idea="embed">Close player</button>'}</div>`;
}

/** What the media part of a tile depends on; it's rebuilt only when this changes. */
const mediaKey = i => [i.kind, i.url, i.fileId, openEmbeds.has(i.id)].join('|');

function makeTile(idea) {
  const li = document.createElement('li');
  li.className = `idea is-${idea.kind}`;
  li.dataset.iid = idea.id;
  li.innerHTML = `
    <div class="idea-media"></div>
    <div class="idea-head">
      <input class="idea-title" aria-label="Title" spellcheck="false">
      <button class="icon del" data-idea="delete" aria-label="Delete idea">✕</button>
    </div>
    <textarea class="idea-note" rows="1" placeholder="What do you like about it?" aria-label="Note"></textarea>
    <select class="idea-card"></select>`;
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
}

const setValue = (el, v) => { if (el.value !== v && el !== document.activeElement) el.value = v; };

function patchTile(li, idea, words) {
  const key = mediaKey(idea);
  if (li.dataset.key !== key) {
    li.dataset.key = key;
    $('.idea-media', li).innerHTML = mediaHTML(idea);
    if (idea.kind === 'image') loadImage(li, idea);
  }
  setValue($('.idea-title', li), idea.title);
  setValue($('.idea-note', li), idea.note);
  const img = $('.idea-img img', li);
  if (img) img.alt = idea.title;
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
  for (const li of $$('#ideas .idea-audio')) {
    const idea = ideaOf(li);
    if (idea) patchPlayer(li.closest('.idea'), idea);
  }
  renderStripPlayers();
}

/* ---------- board ---------- */

export function showPane(next, gid) {
  pane = next;
  if (gid !== undefined) filter = gid;
  renderIdeas();
}

/** Opens the board for one card, ready to add to it. */
export function openBoard(gid) {
  showPane('ideas', gid);
  $('#ideaUrl').focus();
}

export function renderIdeas() {
  if (shownProject !== state.id) {
    if (shownProject) { pane = 'tasks'; stop(); }
    shownProject = state.id;
    filter = '';
    openEmbeds.clear();
    $('#ideas').textContent = '';
  }
  const playing = playerState().id;
  if (playing && !findIdea(playing)) stop();
  if (filter && !state.groups.some(g => g.id === filter)) filter = '';

  const onIdeas = pane === 'ideas';
  $('#taskPane').hidden = onIdeas;
  $('#ideaPane').hidden = !onIdeas;
  for (const b of $$('.pane-switch [data-pane]')) {
    b.classList.toggle('on', b.dataset.pane === pane);
    b.setAttribute('aria-pressed', b.dataset.pane === pane);
  }
  $('#ideaCount').textContent = state.ideas.length || '';
  if (!onIdeas) return renderStrips();

  const words = unitWords(state);
  $('#ideaFilterRow').hidden = !state.groups.length;
  $('#ideaFilter').innerHTML = `<option value="">All ideas</option>${groupOptions()}`;
  $('#ideaFilter').value = filter;

  const shown = state.ideas.filter(i => !filter || i.groupId === filter).reverse(); // newest first
  const list = $('#ideas');
  const ids = new Set(shown.map(i => i.id));
  const tiles = new Map();
  for (const li of [...list.children]) {
    if (ids.has(li.dataset.iid)) tiles.set(li.dataset.iid, li);
    else { openEmbeds.delete(li.dataset.iid); li.remove(); }
  }
  // Walk the list, inserting only what's new or out of place: moving an iframe would reload it.
  let at = list.firstElementChild;
  for (const idea of shown) {
    const li = tiles.get(idea.id) || makeTile(idea);
    if (li === at) at = at.nextElementSibling;
    else list.insertBefore(li, at);
    patchTile(li, idea, words);
  }

  const empty = $('#ideasEmpty');
  empty.hidden = shown.length > 0;
  empty.innerHTML = `<h3>${filter ? `No ideas for this ${esc(words.one)} yet` : 'No ideas yet'}</h3>
    Copy an image from Pinterest and paste it here, drop in a sample, or paste a link to a reel.`;
}

/* ---------- events ---------- */

async function zoom(idea) {
  const src = await fileUrl(idea.fileId);
  if (!src) return toast("This image isn't on this device yet.");
  const box = $('#lightbox');
  const img = $('img', box);
  img.src = src;
  img.alt = idea.title;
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
      $('[data-idea="embed"]', li).focus();
      break;
    }
    case 'delete': {
      const snap = snapshot();
      state.ideas.splice(state.ideas.indexOf(idea), 1);
      commit({ list: true });
      toast(`Deleted "${idea.title || 'idea'}"`, snap);
      break;
    }
  }
}

/** Clicks on the previews in the task list. */
function onStripClick(e) {
  const btn = e.target.closest('[data-strip]');
  if (!btn) return;
  const gid = btn.closest('.group').dataset.gid;
  if (btn.dataset.strip === 'add') return openBoard(gid);
  const idea = findIdea(btn.dataset.iid);
  if (!idea) return;
  if (btn.dataset.strip === 'zoom') zoom(idea);
  else if (btn.dataset.strip === 'play') togglePlay(idea);
  else {
    if (describeLink(idea.url).shape !== 'pin') { stop(); openEmbeds.add(idea.id); }
    showPane('ideas', gid);
    const li = $$('#ideas .idea').find(x => x.dataset.iid === idea.id);
    li.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    $('.idea-title', li).focus({ preventScroll: true });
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
const boardActive = () => pane === 'ideas' && workspaceActive();
const isTextField = el => el instanceof Element && el.matches('textarea, input:not([type="range"], [type="checkbox"], [type="file"])');

function onPaste(e) {
  if (!boardActive() || !e.clipboardData) return;
  // In a text field, pasted text is just text; only a pure file (a copied image) goes to the board.
  if (isTextField(e.target) && (!e.clipboardData.files.length || e.clipboardData.getData('text/plain'))) return;
  e.preventDefault();
  if (!addFrom(e.clipboardData)) toast('Paste an image, a sound file or a link.');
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
    if (el && !addFrom(e.dataTransfer, el.dataset.gid ?? filter)) toast('Drop an image, a sound file or a link.');
  });
}

export function initIdeas() {
  initPlayer({ onChange: renderPlayers, onError: msg => toast(msg, null, 5000) });
  onFilesArrived(() => {
    for (const li of $$('#ideas .is-image')) {
      if ($('.idea-img img', li).hidden) loadImage(li, ideaOf(li));
    }
    loadStripImages();
  });

  $('.pane-switch').addEventListener('click', e => {
    const b = e.target.closest('[data-pane]');
    if (b) showPane(b.dataset.pane);
  });
  $('#ideaFilter').addEventListener('change', e => showPane('ideas', e.target.value));
  $('#ideaAdd').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('#ideaUrl');
    if (addLink(input.value)) input.value = '';
    else toast("That doesn't look like a link.");
    input.focus();
  });
  $('#ideaPick').addEventListener('click', () => $('#ideaFiles').click());
  $('#ideaFiles').addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    addFiles(files);
  });

  const list = $('#ideas');
  list.addEventListener('click', onClick);
  $('#groups').addEventListener('click', onStripClick);
  list.addEventListener('input', onInput);
  list.addEventListener('change', e => {
    const idea = e.target.matches('.idea-card') && ideaOf(e.target);
    if (!idea) return;
    idea.groupId = e.target.value;
    commit({ list: true });
  });
  list.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.idea-title')) e.target.blur(); });

  const box = $('#lightbox');
  box.addEventListener('click', () => box.close());
  document.addEventListener('paste', onPaste);
  initDrop();
}
