// Parse chord symbols like "F#add9", "Bbm7", "C6/9", "Ebmaj7#11", "Am(add9)" into the app's chord types.
// Shared by the browser (chord chips) and the server (assistant tools).

import { CHORD_TYPES, mod, parseNote } from './theory.js';

const ROOT_RE = /^([A-Ha-h])([#♯b♭]{0,2})/; // H = B (German naming)

// Suffix (normalized: ascii, no spaces) → [quality, typeId]
const SUFFIXES = new Map();
for (const quality of ['minor', 'major']) {
  for (const t of CHORD_TYPES[quality]) SUFFIXES.set(ascii(t.suffix), [quality, t.id]);
}
// sus chords are the same notes in both families: prefer the major family.
SUFFIXES.set('sus2', ['major', 'sus2']);
SUFFIXES.set('sus4', ['major', 'sus4']);
const ALIASES = {
  maj: '', M: '', major: '',
  min: 'm', mi: 'm', '-': 'm', minor: 'm',
  madd9: 'm(add9)', 'm(add2)': 'm(add9)', madd2: 'm(add9)', 'min(add9)': 'm(add9)',
  add2: 'add9', '2': 'sus2', sus: 'sus4',
  M7: 'maj7', ma7: 'maj7', 'Δ': 'maj7', 'Δ7': 'maj7', major7: 'maj7',
  M9: 'maj9', ma9: 'maj9', 'Δ9': 'maj9',
  '69': '6/9', '6add9': '6/9',
  'maj7(#11)': 'maj7#11', 'Δ#11': 'maj7#11', 'M7#11': 'maj7#11',
  min7: 'm7', mi7: 'm7', '-7': 'm7', min9: 'm9', '-9': 'm9', min11: 'm11', '-11': 'm11', min6: 'm6', '-6': 'm6',
  dom7: '7', dom9: '9',
};

export function ascii(s) {
  return s.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '');
}

/** "F#add9" → { root: 'F#', quality: 'major', typeId: 'add9' }, or null if not a chord the app knows. */
export function parseChord(symbol) {
  if (typeof symbol !== 'string') return null;
  const s = ascii(symbol.trim());
  const m = ROOT_RE.exec(s);
  if (!m) return null;
  const letter = m[1].toUpperCase() === 'H' ? 'B' : m[1].toUpperCase();
  const root = letter + m[2].replace(/♯/g, '#').replace(/♭/g, 'b');
  if (/##|bb|#b|b#/.test(root.slice(1))) return null;
  let suffix = s.slice(m[0].length);
  if (suffix.includes('/') && !/^6\/9/.test(suffix)) return null; // slash chords (C/E) aren't modelled
  suffix = ALIASES[suffix] ?? suffix;
  const hit = SUFFIXES.get(suffix);
  if (!hit) return null;
  return { root, quality: hit[0], typeId: hit[1] };
}

/** ASCII chord symbol, e.g. ('F#', type maj7#11) → "F#maj7#11". */
export function chordName(root, type) {
  return root + ascii(type.suffix);
}

/** All supported suffixes, for error messages and the prompt. */
export function supportedSuffixes() {
  return [...new Set([...SUFFIXES.keys()])].map((s) => s || '(major)');
}

/** Root spelled with the same pitch class but the given preference, used to match circle spellings. */
export function samePitch(a, b) {
  return mod(parseNote(a).pc - parseNote(b).pc, 12) === 0;
}
