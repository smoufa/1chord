import {
  CHORD_TYPES, CIRCLE, INTERVALS, PROGRESSIONS, PROGRESSION_STYLES,
  chordNotes, chordSymbol, getType, parseNote, prettyNote, progressionChords, progressionName, spell, styleName, typeBlurb, typeName,
} from './theory.js';
import {
  INSTRUMENTS, centroid, describeVoicing, findVoicings, instrumentName, positionLabel, voiceLead, voicingMidi,
} from './voicings.js';
import { renderBox, renderNeck } from './fretboard.js';
import { createCircle, circleIndex } from './circle.js';
import { audioNow, playChord, stopAll } from './audio.js';
import { chordName, parseChord } from './chords.js';
import { createAssistant } from './assistant.js';
import { LOCALES, currentLocale, initLocale, setLocale, t, tEn } from './locale.js';
import {
  DEFAULT_VAULT_NAME, PIECE_TEMPLATE, defaultNotePath, fillTemplate, normaliseNotePath, obsidianNewUri, obsidianOpenUri,
} from './pieces.js';

const $ = (id) => document.getElementById(id);

// Messages must be loaded before anything renders text.
try {
  await initLocale();
} catch (err) {
  console.error('[i18n] could not load translations', err);
}
document.documentElement.classList.remove('i18n-loading');
renderLanguageSwitch();

/** EN | DE buttons in the masthead, one per entry in locales/index.json. */
function renderLanguageSwitch() {
  const box = $('lang-switch');
  box.replaceChildren(
    ...Object.entries(LOCALES).map(([tag, l]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.lang = tag;
      b.textContent = l.short;
      b.title = l.name;
      b.setAttribute('aria-pressed', String(tag === currentLocale()));
      b.addEventListener('click', () => tag !== currentLocale() && setLocale(tag));
      return b;
    }),
  );
}
const SETTINGS_KEY = 'chord-enhancer:settings';
const FAVORITES_KEY = 'chord-enhancer:favorites';
const PIECES_KEY = '1chord:pieces';

// ---------------------------------------------------------------- state

const state = {
  inst: 'guitar',
  root: 'C',
  quality: 'major',
  typeId: 'add9',
  vi: 0,
  labels: 'intervals',
  view: 'explore',
  progId: 'pop',
  styleId: 'sweet',
  rhythm: 'folk',
  tempo: 80,
  loop: true,
  vaultName: DEFAULT_VAULT_NAME,
  vaultPath: '',
  ...load(SETTINGS_KEY, {}),
};
let favorites = load(FAVORITES_KEY, []);
/** Pieces: { id, composer, title, notePath (vault-relative), noteCreated (asked Obsidian to create it) }. */
let pieces = load(PIECES_KEY, []);

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function saveSettings() {
  const { inst, root, quality, typeId, vi, labels, view, progId, styleId, rhythm, tempo, loop, vaultName, vaultPath } = state;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ inst, root, quality, typeId, vi, labels, view, progId, styleId, rhythm, tempo, loop, vaultName, vaultPath }));
}
function saveFavorites() {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
}
function savePieces() {
  localStorage.setItem(PIECES_KEY, JSON.stringify(pieces));
}

const inst = () => INSTRUMENTS[state.inst];
const type = () => getType(state.quality, state.typeId) || CHORD_TYPES[state.quality][1];

// ---------------------------------------------------------------- voicings

const voicingCache = new Map();
/** Voicings for a chord, plus any saved favorite the generator doesn't produce. */
function voicingsFor(instId, root, quality, typeId) {
  const key = `${instId}|${root}|${typeId}`;
  if (!voicingCache.has(key)) {
    voicingCache.set(key, findVoicings(INSTRUMENTS[instId], root, getType(quality, typeId)));
  }
  const list = voicingCache.get(key);
  for (const f of favorites) {
    if (f.inst === instId && f.root === root && f.quality === quality && f.typeId === typeId &&
        !list.some((v) => sameFrets(v.frets, f.voicing.frets))) {
      list.push(f.voicing);
    }
  }
  return list;
}
const sameFrets = (a, b) => a.length === b.length && a.every((f, i) => f === b[i]);
const currentVoicings = () => voicingsFor(state.inst, state.root, state.quality, type().id);
function currentVoicing() {
  const list = currentVoicings();
  if (state.vi >= list.length) state.vi = 0;
  return list[state.vi];
}

/** Root spelled the way the circle spells it (A# minor → Bb minor). */
function circleRoot(root, quality) {
  const pc = parseNote(root).pc;
  return CIRCLE.map((p) => p[quality]).find((r) => parseNote(r).pc === pc) ?? root;
}

const narrow = window.matchMedia('(max-width: 600px)');
narrow.addEventListener('change', () => render());

// ---------------------------------------------------------------- circle

const updateCircle = createCircle($('circle'), (root, quality) => pickChord(root, quality));

function pickChord(root, quality) {
  if (quality !== state.quality) {
    // Keep the "same" enhancement when moving between major and minor.
    const pair = type().pair;
    state.typeId = getType(quality, pair) ? pair : CHORD_TYPES[quality][1].id;
  }
  state.root = root;
  state.quality = quality;
  state.vi = 0;
  render();
  if (state.view === 'explore') strum();
}

// ---------------------------------------------------------------- render

function render() {
  const I = inst();
  $('switch-inst').setAttribute('aria-checked', state.inst === 'ukulele');
  for (const b of document.querySelectorAll('.inst-label')) b.classList.toggle('active', b.dataset.inst === state.inst);
  document.title = `1Chord · ${instrumentName(t, I)}`;
  document.body.dataset.inst = state.inst;

  for (const b of document.querySelectorAll('.tabs [data-view]')) {
    b.setAttribute('aria-selected', b.dataset.view === state.view);
  }
  for (const v of ['explore', 'progressions', 'favorites', 'pieces']) $(`view-${v}`).hidden = v !== state.view;
  $('fav-count').textContent = favorites.length || '';
  $('piece-count').textContent = pieces.length || '';

  const keyMode = state.view === 'progressions';
  updateCircle(
    state.root,
    state.quality,
    prettyNote(state.root) + (state.quality === 'minor' ? 'm' : ''),
    t('circle.hub', { quality: state.quality, mode: keyMode ? 'key' : 'chord' }),
  );
  renderHint(
    $('wheel-hint'),
    keyMode
      ? [[[], t('hint.pickKey')], [['←', '→'], t('hint.moveAround')]]
      : [
        [['←', '→'], t('hint.aroundCircle')],
        [['↑', '↓'], t('hint.majorMinor')],
        [['1', '–', '9'], t('hint.enhancements')],
        [[',', '.'], t('hint.voicings')],
        [['F'], t('hint.save')],
        [['U'], t('hint.instrument')],
        [['H'], t('hint.assistant')],
      ],
  );

  if (state.view === 'explore') renderExplore();
  if (state.view === 'progressions') renderProgressions();
  if (state.view === 'favorites') renderFavorites();
  if (state.view === 'pieces') renderPieces();
  saveSettings();
  assistant?.refresh();
}

/** Keyboard hint line: [[keys, text], …] → "<kbd>←</kbd><kbd>→</kbd> around the circle · …". */
function renderHint(el, items) {
  el.replaceChildren();
  items.forEach(([keys, text], i) => {
    if (i) el.append(' · ');
    for (const k of keys) el.append(k === '–' ? k : Object.assign(document.createElement('kbd'), { textContent: k }));
    el.append((keys.length ? ' ' : '') + text);
  });
}

/** Interval label: the root is a word ("R"), the others are numbers. */
const intervalLabel = (tone) => (tone === 'R' ? t('interval.root') : INTERVALS[tone].label);

function labelFor(tone) {
  return state.labels === 'notes' ? prettyNote(spell(state.root, tone)) : intervalLabel(tone);
}

function renderExplore() {
  const I = inst();
  const ty = type();
  const list = currentVoicings();
  const v = currentVoicing();

  $('type-name').textContent = typeName(t, ty);
  $('symbol').textContent = chordSymbol(state.root, ty);
  renderNeck($('neck'), I, v, ty, labelFor, { window: narrow.matches ? 6 : I.frets });

  $('voicing-label').textContent = v
    ? t('explore.voicingOf', { index: state.vi + 1, count: list.length, where: describeVoicing(I, v, t) })
    : t('explore.noVoicing');
  $('prev-voicing').disabled = $('next-voicing').disabled = list.length < 2;

  const fav = v && isFavorite(v);
  $('star').textContent = fav ? '★' : '☆';
  $('star').classList.toggle('on', !!fav);
  $('star').setAttribute('aria-pressed', !!fav);
  $('star').disabled = !v;

  for (const b of $('label-toggle').children) b.setAttribute('aria-pressed', b.dataset.labels === state.labels);

  const plain = CHORD_TYPES[state.quality][0];
  $('play-compare').replaceChildren(
    t('explore.compare', { chord: chordSymbol(state.root, plain) }) + ' ',
    Object.assign(document.createElement('kbd'), { textContent: 'C' }),
  );
  $('play-compare').disabled = ty.id === plain.id;

  // Enhancement chips
  const chips = $('chips');
  chips.replaceChildren();
  CHORD_TYPES[state.quality].forEach((ct, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (ct.id === ty.id ? ' active' : '');
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', ct.id === ty.id);
    b.innerHTML = `<span class="chip-sym"></span><span class="chip-name"></span>${i < 9 ? `<kbd>${i + 1}</kbd>` : ''}`;
    b.querySelector('.chip-sym').textContent = chordSymbol(state.root, ct);
    b.querySelector('.chip-name').textContent = typeName(t, ct);
    b.addEventListener('click', () => pickType(ct.id));
    chips.append(b);
  });

  $('blurb').textContent = typeBlurb(t, ty);
  const present = new Set(v ? v.tones.filter(Boolean) : []);
  const notes = $('notes');
  notes.replaceChildren();
  for (const n of chordNotes(state.root, ty)) {
    const li = document.createElement('li');
    const kind = n.interval === 'R' ? 'root' : ty.color.includes(n.interval) ? 'color' : 'tone';
    li.className = kind + (present.has(n.interval) ? '' : ' absent');
    li.innerHTML = '<b></b><span></span>';
    li.querySelector('b').textContent = prettyNote(n.name);
    li.querySelector('span').textContent = present.has(n.interval)
      ? intervalLabel(n.interval)
      : t('explore.leftOut', { interval: intervalLabel(n.interval) });
    li.title = present.has(n.interval) ? '' : t('explore.leftOut.title');
    notes.append(li);
  }
}

function pickType(id) {
  state.typeId = id;
  state.vi = 0;
  render();
  strum();
}

// ---------------------------------------------------------------- audio

function strum(mode = 'strum') {
  const v = currentVoicing();
  if (v) playChord(voicingMidi(inst(), v), { mode, inst: state.inst });
}

function compare() {
  const v = currentVoicing();
  const plain = CHORD_TYPES[state.quality][0];
  if (!v || type().id === plain.id) return;
  // Plain chord in the same area of the neck, then the enhanced one.
  const plainList = voicingsFor(state.inst, state.root, state.quality, plain.id);
  const near = [...plainList].sort((a, b) => Math.abs(centroid(a) - centroid(v)) - Math.abs(centroid(b) - centroid(v)))[0];
  if (!near) return;
  const btn = $('play-compare');
  btn.classList.add('playing');
  playChord(voicingMidi(inst(), near), { inst: state.inst });
  playChord(voicingMidi(inst(), v), { inst: state.inst, at: 1.6 });
  setTimeout(() => btn.classList.remove('playing'), 3200);
}

// ---------------------------------------------------------------- favorites

const favId = (v) => `${state.inst}|${state.root}|${state.quality}|${type().id}|${v.frets.join(',')}`;
const isFavorite = (v) => favorites.some((f) => f.id === favId(v));

function toggleFavorite() {
  const v = currentVoicing();
  if (!v) return;
  const id = favId(v);
  if (isFavorite(v)) favorites = favorites.filter((f) => f.id !== id);
  else favorites.unshift({ id, inst: state.inst, root: state.root, quality: state.quality, typeId: type().id, voicing: v });
  saveFavorites();
  render();
}

function openVoicing(instId, root, quality, typeId, frets) {
  Object.assign(state, { inst: instId, root, quality, typeId, view: 'explore' });
  const list = voicingsFor(instId, root, quality, typeId);
  const i = list.findIndex((v) => sameFrets(v.frets, frets));
  state.vi = Math.max(0, i);
  stopProgression();
  render();
  strum();
}

function renderFavorites() {
  const box = $('fav-list');
  box.replaceChildren();
  if (!favorites.length) {
    box.append(Object.assign(document.createElement('p'), { className: 'empty', textContent: t('favorites.empty') }));
    return;
  }
  // Current instrument first.
  const sorted = [...favorites].sort((a, b) => (a.inst === state.inst ? 0 : 1) - (b.inst === state.inst ? 0 : 1));
  for (const f of sorted) {
    const ty = getType(f.quality, f.typeId);
    const I = INSTRUMENTS[f.inst];
    const card = document.createElement('div');
    card.className = 'mini-card';
    card.innerHTML = `
      <button class="remove" type="button">×</button>
      <div class="mini-sym"></div>
      <svg class="box"></svg>
      <div class="mini-meta"><span class="badge"></span><span class="pos"></span></div>
      <div class="mini-actions"><button class="play" type="button">▶</button><button class="open" type="button"></button></div>`;
    card.querySelector('.remove').title = t('favorites.remove');
    card.querySelector('.remove').setAttribute('aria-label', t('favorites.remove.label'));
    card.querySelector('.play').title = t('common.play');
    card.querySelector('.open').textContent = t('common.open');
    card.querySelector('.mini-sym').textContent = chordSymbol(f.root, ty);
    card.querySelector('.badge').textContent = instrumentName(t, I);
    card.querySelector('.pos').textContent = positionLabel(f.voicing, t);
    renderBox(card.querySelector('svg'), I, f.voicing, ty);
    card.querySelector('.play').addEventListener('click', () =>
      playChord(voicingMidi(I, f.voicing), { inst: f.inst }));
    card.querySelector('.open').addEventListener('click', () => openVoicing(f.inst, f.root, f.quality, f.typeId, f.voicing.frets));
    card.querySelector('.remove').addEventListener('click', () => {
      favorites = favorites.filter((x) => x.id !== f.id);
      saveFavorites();
      render();
    });
    box.append(card);
  }
}

// ---------------------------------------------------------------- pieces

function renderPieces() {
  $('vault-name').value = state.vaultName;
  $('vault-path').value = state.vaultPath;
  const list = $('piece-list');
  list.replaceChildren();
  if (!pieces.length) {
    list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: t('pieces.empty') }));
    return;
  }
  const collator = new Intl.Collator(currentLocale(), { sensitivity: 'base', numeric: true });
  const sorted = [...pieces].sort((a, b) => collator.compare(a.composer, b.composer) || collator.compare(a.title, b.title));
  for (const p of sorted) {
    const row = document.createElement('li');
    row.className = 'piece-row';
    row.innerHTML = `
      <div><div class="piece-name"></div><div class="piece-composer"></div></div>
      <a class="obsidian-link"></a>
      <label class="piece-path"><span></span><input type="text" spellcheck="false" /></label>
      <button class="remove" type="button">×</button>`;
    row.querySelector('.piece-name').textContent = p.title;
    row.querySelector('.piece-composer').textContent = p.composer;
    const link = row.querySelector('.obsidian-link');
    link.textContent = t('pieces.openInObsidian');
    link.href = obsidianOpenUri(state.vaultName, p.notePath);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      openInObsidian(p);
    });
    const path = row.querySelector('.piece-path');
    path.title = t('pieces.notePath.title');
    path.querySelector('span').textContent = t('pieces.notePath');
    const input = path.querySelector('input');
    input.value = p.notePath;
    input.addEventListener('change', () => {
      p.notePath = normaliseNotePath(input.value) || defaultNotePath(p);
      p.noteCreated = false;
      savePieces();
      render();
    });
    const remove = row.querySelector('.remove');
    remove.title = t('pieces.remove.label', { title: p.title });
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', () => {
      pieces = pieces.filter((x) => x.id !== p.id);
      savePieces();
      render();
    });
    list.append(row);
  }
}

/**
 * Open a piece's note in Obsidian. With the vault folder set, the server creates a missing note first;
 * otherwise (or if the server can't be reached) obsidian://new lets Obsidian create it from the template.
 */
async function openInObsidian(p) {
  $('piece-status').textContent = '';
  const vault = state.vaultName || DEFAULT_VAULT_NAME;
  if (state.vaultPath) {
    try {
      const res = await fetch('/api/obsidian/note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vaultPath: state.vaultPath, notePath: p.notePath, composer: p.composer, title: p.title, id: p.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        Object.assign(p, { notePath: data.notePath, noteCreated: true });
        savePieces();
        location.href = obsidianOpenUri(vault, p.notePath);
        return;
      }
      // 404: a server without this API. Anything else is a problem with the settings or the vault: say so.
      if (res.status !== 404) {
        const path = state.vaultPath;
        $('piece-status').textContent =
          data.error === 'not-a-vault' ? t('pieces.error.notAVault', { path })
            : data.error === 'vault-path-not-absolute' ? t('pieces.error.vaultPath', { path })
              : t('pieces.error.create');
        return;
      }
    } catch {
      // Server not reachable: fall through to obsidian://new.
    }
  }
  if (p.noteCreated) {
    location.href = obsidianOpenUri(vault, p.notePath);
    return;
  }
  p.noteCreated = true;
  savePieces();
  location.href = obsidianNewUri(vault, p.notePath, fillTemplate(PIECE_TEMPLATE, p));
}

$('piece-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const composer = $('piece-composer').value.trim();
  const title = $('piece-title').value.trim();
  if (!title) return;
  const piece = { id: crypto.randomUUID().slice(0, 8), composer, title };
  piece.notePath = defaultNotePath(piece);
  pieces.push(piece);
  savePieces();
  e.target.reset();
  $('piece-composer').focus();
  render();
});
$('vault-name').addEventListener('change', (e) => {
  state.vaultName = e.target.value.trim() || DEFAULT_VAULT_NAME;
  render();
});
$('vault-path').addEventListener('change', (e) => {
  state.vaultPath = e.target.value.trim();
  render();
});

// ---------------------------------------------------------------- progressions

let prog = { timer: null, highlight: null, step: -1, chords: [] };

// Strum patterns: [beat, direction, velocity]. "picking" plays single strings in eighth notes.
// Names: rhythm.<id>.name in locales/<lang>.json.
const RHYTHMS = [
  { id: 'ballad', hits: [[0, 'down', 0.95]] },
  { id: 'folk', hits: [[0, 'down', 0.95], [1, 'down', 0.7], [1.5, 'up', 0.55], [2.5, 'up', 0.55], [3, 'down', 0.72], [3.5, 'up', 0.5]] },
  { id: 'pop', hits: [[0, 'down', 0.95], [1, 'down', 0.65], [2, 'down', 0.8], [3, 'down', 0.65]] },
  { id: 'picking', picking: true },
];
const rhythmName = (tr, r) => tr(`rhythm.${r.id}.name`);
const progressionCache = new Map();

function progressionsForKey() {
  return PROGRESSIONS[state.quality];
}

function currentProgression() {
  const list = progressionsForKey();
  return list.find((p) => p.id === state.progId) || list[0];
}

/** Chords of the current progression, each with a voice-led voicing. */
function buildProgression() {
  const p = currentProgression();
  const chords = progressionChords(state.root, state.quality, p, state.styleId);
  const candidates = chords.map((c) => {
    const key = `${state.inst}|${c.root}|${c.type.id}`;
    if (!progressionCache.has(key)) progressionCache.set(key, findVoicings(inst(), c.root, c.type, { max: 8 }));
    return progressionCache.get(key);
  });
  if (candidates.some((c) => !c.length)) return chords.map((c, i) => ({ ...c, voicing: candidates[i][0] }));
  const chosen = voiceLead(candidates);
  return chords.map((c, i) => ({ ...c, voicing: chosen[i] }));
}

function renderProgressions() {
  const I = inst();
  $('prog-key').textContent = t('progressions.key', { key: t('key.name', { root: prettyNote(state.root), quality: state.quality }) });

  const sel = $('prog-select');
  const list = progressionsForKey();
  const p = currentProgression();
  sel.replaceChildren(...list.map((x) => new Option(`${progressionName(t, x)} (${x.romans.join(' – ')})`, x.id, false, x.id === p.id)));
  const ssel = $('style-select');
  ssel.replaceChildren(...PROGRESSION_STYLES.map((s) => new Option(styleName(t, s), s.id, false, s.id === state.styleId)));
  const rsel = $('rhythm-select');
  rsel.replaceChildren(...RHYTHMS.map((r) => new Option(rhythmName(t, r), r.id, false, r.id === state.rhythm)));
  $('tempo').value = state.tempo;
  $('tempo-val').textContent = t('progressions.bpm', { tempo: state.tempo });
  $('prog-loop').checked = state.loop;
  setPlayButton(!!prog.timer);

  prog.chords = buildProgression();
  const box = $('prog-chords');
  box.replaceChildren();
  prog.chords.forEach((c, i) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mini-card prog-card' + (i === prog.step ? ' current' : '');
    card.title = t('progressions.openInExplore');
    card.innerHTML = `<div class="roman"></div><div class="mini-sym"></div><svg class="box"></svg><div class="mini-meta"><span class="pos"></span></div>`;
    card.querySelector('.roman').textContent = c.roman;
    card.querySelector('.mini-sym').textContent = chordSymbol(c.root, c.type);
    card.querySelector('.pos').textContent = c.voicing ? positionLabel(c.voicing, t) : '—';
    renderBox(card.querySelector('svg'), I, c.voicing, c.type);
    card.addEventListener('click', () => {
      if (c.voicing) openVoicing(state.inst, circleRoot(c.root, c.quality), c.quality, c.type.id, c.voicing.frets);
    });
    box.append(card);
  });
}

function setPlayButton(playing) {
  $('prog-play').textContent = playing ? `■ ${t('progressions.stop')}` : `▶ ${t('progressions.play')}`;
}

function highlightStep() {
  [...$('prog-chords').children].forEach((el, i) => el.classList.toggle('current', i === prog.step));
}

/** Schedule one bar of a chord in the chosen rhythm, `at` seconds from now. */
function scheduleBar(voicing, at, beat) {
  const notes = voicingMidi(inst(), voicing);
  const rhythm = RHYTHMS.find((r) => r.id === state.rhythm) || RHYTHMS[0];
  if (!rhythm.picking) {
    rhythm.hits.forEach(([b, direction, velocity], i) =>
      playChord(notes, { inst: state.inst, at: at + b * beat, direction, velocity, dampAll: i === 0 }));
    return;
  }
  // Thumb on the bass, fingers on the top strings.
  const s = notes.map((m, i) => (m === null ? null : i)).filter((i) => i !== null);
  const hi = s.slice(-3);
  const pattern = [s[0], hi[0], hi[1], hi[2], s[1], hi[0], hi[1], hi[2]];
  pattern.forEach((string, i) => {
    const one = notes.map((m, j) => (j === string ? m : null));
    playChord(one, { inst: state.inst, at: at + i * beat * 0.5, velocity: i === 0 ? 0.85 : 0.6, dampAll: i === 0 });
  });
}

function playProgression() {
  stopProgression();
  let count = 0;
  let next = audioNow() + 0.08;
  const tick = () => {
    if (!prog.chords.length) return;
    if (!state.loop && count >= prog.chords.length) {
      prog.timer = setTimeout(() => stopProgression(false), 1200);
      return;
    }
    const idx = count % prog.chords.length;
    const beat = 60 / state.tempo;
    const at = next - audioNow();
    const c = prog.chords[idx];
    if (c?.voicing) scheduleBar(c.voicing, at, beat);
    prog.highlight = setTimeout(() => {
      prog.step = idx;
      highlightStep();
    }, Math.max(0, at * 1000));
    count += 1;
    next += 4 * beat;
    // Wake up a little before the next bar so it can be scheduled on the audio clock.
    prog.timer = setTimeout(tick, Math.max(0, (next - audioNow() - 0.25) * 1000));
  };
  prog.timer = setTimeout(tick, 0);
  setPlayButton(true);
}

/** Stop playback. `silence` also cuts notes that are still ringing or scheduled. */
function stopProgression(silence = true) {
  const wasPlaying = !!prog.timer;
  clearTimeout(prog.timer);
  clearTimeout(prog.highlight);
  prog.timer = null;
  prog.step = -1;
  if (wasPlaying && silence) stopAll();
  setPlayButton(false);
  highlightStep();
}

// ---------------------------------------------------------------- assistant

const fretString = (v) => v.frets.map((f) => (f === null ? 'x' : f)).join('-');

/**
 * What the user is looking at, sent with every question. Text is English (tEn) because the model's
 * prompt is English; `locale` tells it which language to answer in. Ids let the panel show its own labels.
 */
function assistantContext() {
  const ctx = { instrument: state.inst, view: state.view, locale: currentLocale() };
  if (state.view !== 'progressions') {
    const ty = type();
    const v = currentVoicing();
    ctx.chord = chordName(state.root, ty);
    ctx.chordName = typeName(tEn, ty);
    if (v) ctx.voicing = { frets: fretString(v), where: describeVoicing(inst(), v, tEn), index: state.vi + 1, count: currentVoicings().length };
  } else {
    const p = currentProgression();
    const style = PROGRESSION_STYLES.find((s) => s.id === state.styleId);
    const rhythm = RHYTHMS.find((r) => r.id === state.rhythm);
    ctx.progression = {
      id: p.id,
      root: state.root,
      quality: state.quality,
      name: progressionName(tEn, p),
      key: `${state.root} ${state.quality}`,
      romans: p.romans,
      style: style && styleName(tEn, style),
      rhythm: rhythm && rhythmName(tEn, rhythm),
      tempo: state.tempo,
      chords: (prog.chords.length ? prog.chords : buildProgression()).map(
        (c) => chordName(c.root, c.type) + (c.voicing ? ` (${fretString(c.voicing)})` : ''),
      ),
    };
  }
  return ctx;
}

/** Open a chord named in an answer (e.g. "F#m9") in Explore and play it. */
function openChordSymbol(symbol, instId = state.inst, frets = null) {
  const c = parseChord(symbol);
  if (!c) return;
  const root = circleRoot(c.root, c.quality);
  if (frets) return openVoicing(instId, root, c.quality, c.typeId, frets);
  Object.assign(state, { root, quality: c.quality, typeId: c.typeId, vi: 0, view: 'explore' });
  stopProgression();
  render();
  strum();
}

let assistant = null;
assistant = createAssistant({
  getContext: assistantContext,
  openChord: (symbol) => openChordSymbol(symbol),
  openVoicing: (instId, symbol, frets) => openChordSymbol(symbol, instId, frets),
  playVoicing: (instId, frets) => playChord(voicingMidi(INSTRUMENTS[instId], { frets }), { inst: instId }),
});
$('ask-chord').addEventListener('click', () => assistant.open());
$('ask-prog').addEventListener('click', () => assistant.open());

// ---------------------------------------------------------------- events

$('switch-inst').addEventListener('click', switchInstrument);
for (const b of document.querySelectorAll('.inst-label')) {
  b.addEventListener('click', () => state.inst !== b.dataset.inst && switchInstrument());
}
function switchInstrument() {
  state.inst = state.inst === 'guitar' ? 'ukulele' : 'guitar';
  state.vi = 0;
  stopProgression();
  render();
}

for (const b of document.querySelectorAll('.tabs [data-view]')) {
  b.addEventListener('click', () => {
    state.view = b.dataset.view;
    if (state.view !== 'progressions') stopProgression();
    render();
  });
}

$('prev-voicing').addEventListener('click', () => stepVoicing(-1));
$('next-voicing').addEventListener('click', () => stepVoicing(1));
function stepVoicing(d) {
  const n = currentVoicings().length;
  if (n < 2) return;
  state.vi = (state.vi + d + n) % n;
  render();
  strum();
}

for (const b of $('label-toggle').children) {
  b.addEventListener('click', () => {
    state.labels = b.dataset.labels;
    render();
  });
}

$('star').addEventListener('click', toggleFavorite);
$('play-strum').addEventListener('click', () => strum('strum'));
$('play-arp').addEventListener('click', () => strum('arpeggio'));
$('play-compare').addEventListener('click', compare);

$('prog-select').addEventListener('change', (e) => {
  state.progId = e.target.value;
  const playing = !!prog.timer;
  render();
  if (playing) playProgression();
});
$('style-select').addEventListener('change', (e) => {
  state.styleId = e.target.value;
  const playing = !!prog.timer;
  render();
  if (playing) playProgression();
});
$('rhythm-select').addEventListener('change', (e) => {
  state.rhythm = e.target.value;
  saveSettings();
});
$('tempo').addEventListener('input', (e) => {
  state.tempo = +e.target.value;
  $('tempo-val').textContent = t('progressions.bpm', { tempo: state.tempo });
  saveSettings();
});
$('prog-loop').addEventListener('change', (e) => {
  state.loop = e.target.checked;
  saveSettings();
});
$('prog-play').addEventListener('click', () => (prog.timer ? stopProgression() : playProgression()));

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target instanceof Element ? e.target : document.body;
  if (target.closest('select, input, textarea')) return;
  const k = e.key;
  const idx = circleIndex(state.root, state.quality);

  if (k === 'ArrowRight' || k === 'ArrowLeft') {
    e.preventDefault();
    const d = k === 'ArrowRight' ? 1 : -1;
    const p = CIRCLE[(Math.max(idx, 0) + d + 12) % 12];
    pickChord(p[state.quality], state.quality);
  } else if (k === 'ArrowUp' || k === 'ArrowDown') {
    e.preventDefault();
    const q = state.quality === 'major' ? 'minor' : 'major';
    pickChord(CIRCLE[Math.max(idx, 0)][q], q);
  } else if (k === 'u' || k === 'U') {
    switchInstrument();
  } else if (k === 'h' || k === 'H') {
    assistant.toggle();
  } else if (state.view === 'explore') {
    if (k === ' ' && !target.closest('button')) {
      e.preventDefault();
      strum();
    } else if (k === 'a' || k === 'A') strum('arpeggio');
    else if (k === 'c' || k === 'C') compare();
    else if (k === 'f' || k === 'F') toggleFavorite();
    // , and . are unshifted on both US and German layouts; [ ] kept as aliases.
    else if (k === ',' || k === '[') stepVoicing(-1);
    else if (k === '.' || k === ']') stepVoicing(1);
    else if (/^[1-9]$/.test(k)) {
      const ct = CHORD_TYPES[state.quality][+k - 1];
      if (ct) pickType(ct.id);
    }
  } else if (state.view === 'progressions' && k === ' ' && !target.closest('button')) {
    e.preventDefault();
    prog.timer ? stopProgression() : playProgression();
  } else if (k === 'Escape') {
    stopAll();
  }
});

render();
