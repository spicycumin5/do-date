// Project name, work pace (hours/day + work days), and the settings drawer (all per project).

import { $, $$ } from './dom.js';
import { toast } from './toast.js';
import { initTheme } from './theme.js';
import { fmt, parseQuick } from '../lib/duration.js';
import { exportFiles, importFiles } from '../state/media.js';
import { normalizeWorkspace, unitWords } from '../state/model.js';
import { workspace, state, commit, replaceWorkspace, snapshot } from '../state/store.js';

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const openDrawer = () => {
  document.body.classList.add('settings-open');
  setTimeout(() => $('#closeSettings').focus(), 50);
};
const closeDrawer = () => document.body.classList.remove('settings-open');

function setTitle(name) {
  document.title = (name ? name + ' · ' : '') + 'Do Date';
}

function renderDays(s) {
  $('#workDays').innerHTML = DAY_ORDER.map(d => {
    const on = s.project.workDays.includes(d);
    return `<button class="day${on ? ' on' : ''}" data-day="${d}" aria-pressed="${on}">${DAY_NAMES[d]}</button>`;
  }).join('');
}

function renderTemplate(s) {
  $('#templateText').value = s.template.map(t => `${t.name} ${fmt(t.minutes).replace(' ', '')}`).join('\n');
}

export function renderSettings(s) {
  $('#projectName').value = s.project.name;
  setTitle(s.project.name);
  $('#hoursPerDay').value = s.project.hoursPerDay;
  $('#bufferPct').value = s.project.bufferPct;
  $('#bufferOut').textContent = s.project.bufferPct + '%';
  renderDays(s);
  renderTemplate(s);
  const w = unitWords(s);
  if (document.activeElement !== $('#unitName')) $('#unitName').value = s.project.unit;
  $('#templateTitle').textContent = `${w.One} template`;
  $('#templateHelp').textContent = `One task per line with its time. "+ ${w.One} from template" adds a new ${w.one} with these tasks.`;
  $('#freshHelp').textContent = `Removes every ${w.one} and task in this project. Your settings, template and ideas stay.`;
}

async function exportJSON() {
  const { files, missing } = await exportFiles(workspace);
  if (missing) toast(`Exported, but ${missing} idea ${missing === 1 ? "file isn't" : "files aren't"} on this device and couldn't be included.`, null, 7000);
  const blob = new Blob([JSON.stringify({ ...workspace, files }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `do-date-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importJSON(file) {
  try {
    const raw = JSON.parse(await file.text());
    const w = normalizeWorkspace(raw);
    if (!w) throw new Error('not a Do Date export');
    await importFiles(raw.files, w);
    const snap = snapshot();
    replaceWorkspace(w);
    closeDrawer();
    commit({ list: true, settings: true });
    toast('Imported', snap);
  } catch (e) {
    toast("That file doesn't look like a Do Date export");
  }
}

export function initSettings() {
  initTheme();

  // project name
  const nameInput = $('#projectName');
  nameInput.addEventListener('input', () => {
    state.project.name = nameInput.value;
    setTitle(nameInput.value);
    commit();
  });
  nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') nameInput.blur(); });

  // pace
  const hpd = $('#hoursPerDay');
  hpd.addEventListener('input', () => {
    const v = parseFloat(hpd.value);
    state.project.hoursPerDay = Number.isFinite(v) ? Math.min(24, Math.max(0, v)) : 0;
    commit();
  });
  $('#workDays').addEventListener('click', e => {
    const b = e.target.closest('.day');
    if (!b) return;
    const d = +b.dataset.day;
    const days = state.project.workDays;
    state.project.workDays = days.includes(d) ? days.filter(x => x !== d) : [...days, d];
    renderDays(state);
    commit();
  });

  // drawer
  $('#settingsBtn').addEventListener('click', openDrawer);
  $('#closeSettings').addEventListener('click', closeDrawer);
  $('#scrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

  const buffer = $('#bufferPct');
  buffer.addEventListener('input', () => {
    state.project.bufferPct = +buffer.value;
    $('#bufferOut').textContent = buffer.value + '%';
    commit();
  });

  const unit = $('#unitName');
  unit.addEventListener('change', () => {
    const v = unit.value.trim().toLowerCase().slice(0, 24);
    if (!v) { unit.value = state.project.unit; return; }
    unit.value = v;
    state.project.unit = v;
    commit({ list: true, settings: true });
  });
  unit.addEventListener('keydown', e => { if (e.key === 'Enter') unit.blur(); });

  $('#templateText').addEventListener('change', e => {
    state.template = e.target.value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const q = parseQuick(l);
      return { name: q.name, minutes: q.minutes };
    });
    renderTemplate(state);
    commit();
    toast('Template saved');
  });

  $('#exportBtn').addEventListener('click', exportJSON);
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) importJSON(file);
  });

  // "Start fresh" / "Keep it" appear both in the sample banner and in the drawer.
  $$('[data-act="fresh"]').forEach(b => b.addEventListener('click', () => {
    const snap = snapshot();
    state.groups = [];
    state.log = [];
    state.session = null;
    state.sample = false;
    closeDrawer();
    commit({ list: true, settings: true });
    toast(`Cleared. Add your first ${state.project.unit}.`, snap);
  }));
  $$('[data-act="keep"]').forEach(b => b.addEventListener('click', () => {
    state.sample = false;
    commit({ list: true });
  }));
}
