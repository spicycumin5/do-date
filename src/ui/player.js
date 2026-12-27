// One shared audio player for the ideas board, so starting a sound stops the last one,
// and redrawing the page never interrupts playback.

import { fileUrl } from '../state/media.js';

const audio = new Audio();
let current = null; // id of the idea that's loaded
let request = 0;    // guards against a slow load finishing after another sound was picked
let notify = () => {}, fail = () => {};

export const playerState = () => ({
  id: current,
  playing: !!current && !audio.paused,
  time: audio.currentTime || 0,
  duration: Number.isFinite(audio.duration) ? audio.duration : 0,
});

export async function togglePlay(idea) {
  if (current === idea.id) {
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
    return;
  }
  stop();
  const mine = ++request;
  const url = await fileUrl(idea.fileId);
  if (mine !== request) return;
  if (!url) return fail("That sound isn't on this device yet.");
  current = idea.id;
  audio.src = url;
  audio.loop = idea.loop;
  try {
    await audio.play();
  } catch (e) {
    if (mine !== request) return; // interrupted by another sound
    stop();
    fail("This browser can't play that sound. WAV and MP3 work best.");
  }
}

export function seek(id, time) {
  if (id === current) audio.currentTime = time;
}

export function setLoop(id, on) {
  if (id === current) audio.loop = on;
}

export function stop() {
  request++;
  if (!current) return;
  current = null;
  audio.pause();
  audio.removeAttribute('src');
  notify();
}

export function initPlayer({ onChange, onError }) {
  notify = onChange;
  fail = onError;
  for (const type of ['play', 'pause', 'timeupdate', 'loadedmetadata', 'ended', 'seeked']) audio.addEventListener(type, onChange);
}
