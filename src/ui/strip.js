// The row of small previews on each card in the task list, showing the ideas that belong to it.
// ideas.js owns what happens on a click; this only draws.

import { $, $$, esc } from './dom.js';
import { playerState } from './player.js';
import { describeLink } from '../lib/embeds.js';
import { fileUrl } from '../state/media.js';
import { state } from '../state/store.js';

const drawn = new WeakMap();  // strip element → the HTML it was last given
const scrolled = new Map();   // card id → how far its strip is scrolled, kept when the list is rebuilt

function itemHTML(idea) {
  const name = esc(idea.title || 'Untitled');
  const id = `data-iid="${esc(idea.id)}"`;
  if (idea.kind === 'image') {
    return `<button class="strip-img" data-strip="zoom" ${id} data-file="${esc(idea.fileId)}" aria-label="View ${name}" title="${name}"><img alt="" draggable="false" hidden></button>`;
  }
  if (idea.kind === 'audio') {
    return `<button class="strip-chip strip-audio" data-strip="play" ${id} aria-label="Play ${name}" title="${name}"><span class="strip-icon" aria-hidden="true">▶</span><span class="strip-name">${name}</span></button>`;
  }
  if (describeLink(idea.url).src) {
    return `<button class="strip-chip" data-strip="open" ${id} title="${name}"><span class="strip-name">${name}</span></button>`;
  }
  return `<a class="strip-chip" href="${esc(idea.url)}" target="_blank" rel="noopener noreferrer" title="${name}"><span class="strip-name">${name}</span><span aria-hidden="true">↗</span></a>`;
}

export function loadStripImages() {
  for (const btn of $$('.strip-img')) {
    const img = $('img', btn);
    if (!img.hidden) continue;
    fileUrl(btn.dataset.file).then(url => {
      if (url) { img.src = url; img.hidden = false; }
    });
  }
}

export function renderStripPlayers() {
  const p = playerState();
  for (const btn of $$('.strip-audio')) {
    const on = p.id === btn.dataset.iid;
    const label = `${on && p.playing ? 'Pause' : 'Play'} ${btn.title}`;
    if (btn.getAttribute('aria-label') !== label) {
      btn.setAttribute('aria-label', label);
      $('.strip-icon', btn).textContent = on && p.playing ? '❚❚' : '▶';
    }
    btn.style.setProperty('--played', on && p.duration ? `${((p.time / p.duration) * 100).toFixed(1)}%` : '0%');
  }
}

/** Fills every card's strip, newest idea first. Strips that haven't changed are left alone. */
export function renderStrips() {
  for (const el of $$('.g-ideas')) {
    const gid = el.closest('.group').dataset.gid;
    const items = state.ideas.filter(i => i.groupId === gid).reverse();
    const html = items.length
      ? items.map(itemHTML).join('') + '<button class="strip-add" data-strip="add" aria-label="Add an idea" title="Add an idea">+</button>' : '';
    if (drawn.get(el) === html) continue;
    drawn.set(el, html);
    el.innerHTML = html;
    el.hidden = !html;
    el.scrollLeft = scrolled.get(gid) || 0;
    el.onscroll = () => scrolled.set(gid, el.scrollLeft);
  }
  loadStripImages();
  renderStripPlayers();
}
