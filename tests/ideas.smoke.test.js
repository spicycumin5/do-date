// @vitest-environment jsdom
// Drives the ideas board on the real page. IndexedDB is stood in for by a Map; jsdom can't play sound.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { db } = vi.hoisted(() => ({ db: new Map() }));
vi.mock('../src/sync/config.js', () => ({ firebaseConfig: {}, cloudEnabled: false }));
vi.mock('../src/state/filedb.js', () => ({
  dbGet: async id => db.get(id), dbPut: async r => { db.set(r.id, r); }, dbDelete: async id => { db.delete(id); },
  dbClear: async () => db.clear(), dbAll: async () => [...db.values()],
}));

const flush = () => new Promise(r => setTimeout(r, 20));
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const saved = () => JSON.parse(localStorage.getItem('dodate.v1')).projects[0].ideas;

function paste({ files = [], text = '' }, target = document.body) {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  e.clipboardData = { files, getData: t => (t === 'text/plain' ? text : '') };
  target.dispatchEvent(e);
  return e;
}

let playing = null;
beforeAll(async () => {
  document.body.innerHTML = readFileSync(resolve(__dirname, '../index.html'), 'utf8').match(/<body>([\s\S]*)<\/body>/)[1];
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 0);
  Element.prototype.scrollIntoView = () => {};
  let n = 0;
  URL.createObjectURL = () => `blob:test/${++n}`;
  URL.revokeObjectURL = () => {};
  globalThis.createImageBitmap = async () => ({ width: 100, height: 100, close() {} });
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get() { return playing !== this.src; } });
  HTMLMediaElement.prototype.play = async function () { playing = this.src; this.dispatchEvent(new Event('play')); };
  HTMLMediaElement.prototype.pause = function () { playing = null; this.dispatchEvent(new Event('pause')); };
  localStorage.clear();
  await import('../src/main.js');
  await flush();
});

describe('ideas board', () => {
  it('ignores pastes until the board is open', async () => {
    paste({ text: 'https://example.com' });
    expect($('#ideaPane').hidden).toBe(true);
    $('[data-pane="ideas"]').click();
    expect($('#ideaPane').hidden).toBe(false);
    expect($('#taskPane').hidden).toBe(true);
    expect($$('.idea')).toHaveLength(0);
  });

  it('adds a pasted image and a sound, and refuses other files', async () => {
    paste({ files: [new File(['x'], 'image.png', { type: 'image/png' })] });
    await flush();
    expect($('.idea-title').hidden).toBe(true);
    expect($('.idea-note').hidden).toBe(true);
    expect($('.idea-img img').src).toMatch(/^blob:/);

    paste({ files: [new File(['x'], 'kick.wav', { type: '' }), new File(['x'], 'a.pdf', { type: 'application/pdf' })] });
    await flush();
    expect($$('.idea')).toHaveLength(2);
    expect($('.idea-title').value).toBe('kick');
    expect($('#toastMsg').textContent).toMatch('a.pdf');
    expect(saved().map(i => i.kind)).toEqual(['image', 'audio']);
    expect(db.size).toBe(2);
  });

  it('plays a sound, and keeps playing through a task edit', async () => {
    $('.play').click();
    await flush();
    expect($('.play').getAttribute('aria-label')).toBe('Pause');
    const box = $('.task:not(.done) input[type=checkbox]');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(playing).not.toBeNull();
    $('.loop').click();
    expect(saved()[1].loop).toBe(true);
  });

  it('plays a reel only on click, without reloading it on later changes', () => {
    paste({ text: 'https://www.instagram.com/reel/C8qWk/' });
    expect($('iframe')).toBeNull();
    $('.idea-face').click();
    const frame = $('iframe');
    expect(frame.src).toBe('https://www.instagram.com/reel/C8qWk/embed/');
    expect(playing).toBeNull(); // the sound stopped
    paste({ text: 'https://splice.com/sounds/abc' });
    expect($('iframe')).toBe(frame);
    expect($('.idea-link a').getAttribute('href')).toBe('https://splice.com/sounds/abc');
  });

  it('shows a Pinterest pin right away', () => {
    paste({ text: 'https://www.pinterest.com/pin/123456/' });
    const tile = $('.idea');
    expect(tile.querySelector('iframe').src).toBe('https://assets.pinterest.com/ext/embed.html?id=123456');
    expect(tile.querySelector('[data-idea="embed"]')).toBeNull();
    tile.querySelector('[data-idea="delete"]').click();
  });

  it('leaves text pasted into a note alone', () => {
    $('.idea [data-idea="note"]').click();
    expect(document.activeElement).toBe($('.idea-note'));
    const e = paste({ text: 'https://example.com' }, $('.idea-note'));
    expect(e.defaultPrevented).toBe(false);
    expect($$('.idea')).toHaveLength(4);
  });

  it('assigns an idea to a song and opens the board inside its card', () => {
    const sel = $('.idea-card');
    sel.value = $('.group').dataset.gid;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    $('[data-pane="tasks"]').click();
    const chip = $('.group [data-act="ideas"]');
    expect(chip.textContent).toBe('1 idea');
    chip.click();
    expect($('#taskPane').hidden).toBe(false); // opens in the card, not on the Ideas pane
    expect($$('.group .g-board .idea')).toHaveLength(1);
    expect($('.group [data-act="ideas"]').getAttribute('aria-expanded')).toBe('true');
    expect($('.group .g-ideas').hidden).toBe(true);
    expect($('.group [data-act="ideas"]').textContent).toBe('Hide ideas');
    $('.group [data-board-hide]').click();
    expect($('.group .g-board').hidden).toBe(true);
    expect($('.group .g-ideas').hidden).toBe(false);
    $('[data-pane="ideas"]').click();
    expect($$('.idea')).toHaveLength(4);
  });

  it('shows a card\'s ideas in the task list, and plays, zooms and opens them from there', async () => {
    $('[data-pane="tasks"]').click();
    const [first, second] = $$('.group');
    expect(first.querySelectorAll('.strip-chip')).toHaveLength(1);
    expect(second.querySelector('.g-ideas').hidden).toBe(true);
    expect(second.querySelector('[data-act="ideas"]').textContent).toBe('+ Add idea');

    const e = new Event('drop', { bubbles: true, cancelable: true });
    e.dataTransfer = { types: ['Files'], files: [new File(['x'], 'fog.png', { type: 'image/png' }), new File(['x'], 'snare.wav', { type: 'audio/wav' })], getData: () => '' };
    second.querySelector('.task').dispatchEvent(e);
    await flush();
    const strip = () => $$('.group')[1].querySelector('.g-ideas');
    expect(strip().hidden).toBe(false);
    expect(strip().querySelector('.strip-img img').src).toMatch(/^blob:/);
    expect(saved().slice(-2).map(i => i.groupId)).toEqual([second.dataset.gid, second.dataset.gid]);

    strip().querySelector('.strip-audio').click();
    await flush();
    expect(strip().querySelector('.strip-audio').getAttribute('aria-label')).toBe('Pause snare');
    strip().querySelector('.strip-audio').click();

    strip().querySelector('.strip-add').click();
    const board = second.querySelector('.g-board');
    expect(document.activeElement).toBe(board.querySelector('.idea-url'));
    expect(board.querySelectorAll('.idea')).toHaveLength(2);

    // A paste goes to the open board, and its player survives edits elsewhere in the list.
    paste({ text: 'https://youtu.be/dQw4w9WgXcQ' });
    expect(saved().at(-1).groupId).toBe(second.dataset.gid);
    board.querySelector('.idea-face').click();
    const frame = board.querySelector('iframe');
    const box = second.querySelector('.task:not(.done) input[type=checkbox]');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect($$('.group')[1].querySelector('iframe')).toBe(frame);

    // Collapsing the card takes the player away; expanding brings the board back.
    second.querySelector('[data-act="collapse"]').click();
    expect($('iframe')).toBeNull();
    second.querySelector('[data-act="collapse"]').click();
    expect(board.querySelectorAll('.idea')).toHaveLength(3);

    board.querySelectorAll('[data-idea="delete"]').forEach(b => b.click());
    $('[data-pane="ideas"]').click();
    expect($$('.idea')).toHaveLength(4);
    for (const id of [...db.keys()].slice(2)) db.delete(id);
  });

  it('places new tiles, and moves and resizes them with the arrow keys', async () => {
    await flush();
    const tile = $('#ideas .is-link');
    const get = () => saved().find(i => i.id === tile.dataset.iid);
    const before = get().spotAll;
    expect(before.w).toBeGreaterThan(0);
    const press = (sel, key) => tile.querySelector(sel).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('.idea-grip', 'ArrowDown');
    expect(get().spotAll).toEqual({ ...before, y: before.y + 20 });
    press('.idea-resize', 'ArrowLeft');
    expect(get().spotAll.w).toBe(before.w - 20);
    expect(tile.style.getPropertyValue('--w')).toBe(String(before.w - 20));
  });

  it('deletes with undo, keeping the file', async () => {
    const image = $('.is-image');
    image.querySelector('[data-idea="delete"]').click();
    expect($$('.idea')).toHaveLength(3);
    expect(db.size).toBe(2);
    $('#toastUndo').click();
    await flush();
    expect($$('.idea')).toHaveLength(4);
    expect($('.is-image img').src).toMatch(/^blob:/);
  });

  it('exports files with the workspace and imports them back', async () => {
    const { exportFiles, importFiles } = await import('../src/state/media.js');
    const { workspace } = await import('../src/state/store.js');
    const { files, missing } = await exportFiles(workspace);
    expect(missing).toBe(0);
    expect(Object.keys(files)).toHaveLength(2);
    db.clear();
    await importFiles(files, workspace);
    expect(db.size).toBe(2);
    expect(await [...db.values()][0].blob.text()).toBe('x');
  });
});
