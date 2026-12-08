// Music theory basics: note spelling, intervals, chord types, keys.

export const mod = (n, m) => ((n % m) + m) % m;

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

/** Parse a note name like "F#", "Bb", "C" into letter index + pitch class. */
export function parseNote(name) {
  const letterIndex = LETTERS.indexOf(name[0]);
  let acc = 0;
  for (const c of name.slice(1)) acc += c === '#' ? 1 : c === 'b' ? -1 : 0;
  return { letterIndex, pc: mod(LETTER_PC[letterIndex] + acc, 12) };
}

/** "F#" -> "F♯", "Bb" -> "B♭" */
export function prettyNote(name) {
  return name[0] + name.slice(1).replace(/##/g, '𝄪').replace(/#/g, '♯').replace(/bb/g, '𝄫').replace(/b/g, '♭');
}

// Each interval knows its size in semitones and its scale degree (for correct spelling).
export const INTERVALS = {
  R: { semi: 0, deg: 1, label: 'R' },
  2: { semi: 2, deg: 2, label: '2' },
  9: { semi: 2, deg: 2, label: '9' },
  b3: { semi: 3, deg: 3, label: '♭3' },
  3: { semi: 4, deg: 3, label: '3' },
  4: { semi: 5, deg: 4, label: '4' },
  11: { semi: 5, deg: 4, label: '11' },
  '#11': { semi: 6, deg: 4, label: '♯11' },
  5: { semi: 7, deg: 5, label: '5' },
  b6: { semi: 8, deg: 6, label: '♭6' },
  6: { semi: 9, deg: 6, label: '6' },
  b7: { semi: 10, deg: 7, label: '♭7' },
  7: { semi: 11, deg: 7, label: '7' },
};

/** Spell the note that is `interval` above `root`, e.g. spell('F#', '7') -> 'E#'. */
export function spell(root, interval) {
  const { semi, deg } = INTERVALS[interval];
  const r = parseNote(root);
  const li = (r.letterIndex + deg - 1) % 7;
  const target = mod(r.pc + semi, 12);
  const acc = mod(target - LETTER_PC[li] + 6, 12) - 6;
  return LETTERS[li] + (acc > 0 ? '#'.repeat(acc) : 'b'.repeat(-acc));
}

/*
 * Chord types, grouped by the quality of the chord picked on the circle.
 * tones: intervals in the chord. omit: tones a voicing may leave out.
 * color: the tones that make the "enhancement" (highlighted on the fretboard).
 * pair: the equivalent type in the other family (to keep the choice when switching major/minor).
 */
export const CHORD_TYPES = {
  major: [
    { id: 'maj', suffix: '', name: 'Major', tones: ['R', '3', '5'], color: [], pair: 'm',
      blurb: 'The plain triad: bright, stable, home. Every enhancement below starts from here.' },
    { id: 'add9', suffix: 'add9', name: 'Add 9', tones: ['R', '3', '5', '9'], omit: ['5'], color: ['9'], pair: 'madd9',
      blurb: 'Adds the 9th (the 2nd, an octave up). Same chord with extra shimmer. A pop and worship favourite.' },
    { id: 'sus2', suffix: 'sus2', name: 'Sus 2', tones: ['R', '2', '5'], color: ['2'], pair: 'sus2',
      blurb: 'Swaps the 3rd for the 2nd: open and airy, neither happy nor sad.' },
    { id: 'sus4', suffix: 'sus4', name: 'Sus 4', tones: ['R', '4', '5'], color: ['4'], pair: 'sus4',
      blurb: 'Swaps the 3rd for the 4th: tension that wants to fall back to the plain chord. Try sus4 → major.' },
    { id: '6', suffix: '6', name: 'Six', tones: ['R', '3', '5', '6'], omit: ['5'], color: ['6'], pair: 'm6',
      blurb: 'Adds the 6th: sweet and vintage, a little jazzy. Lovely as a final chord.' },
    { id: 'maj7', suffix: 'maj7', name: 'Major 7', tones: ['R', '3', '5', '7'], omit: ['5'], color: ['7'], pair: 'm7',
      blurb: 'Adds the major 7th, a half step below the root: dreamy, lush, bittersweet.' },
    { id: '69', suffix: '6/9', name: 'Six-Nine', tones: ['R', '3', '5', '6', '9'], omit: ['5'], color: ['6', '9'], pair: 'm6',
      blurb: 'Both the 6th and the 9th: wide open and warm. The classic bossa nova ending.' },
    { id: 'maj9', suffix: 'maj9', name: 'Major 9', tones: ['R', '3', '5', '7', '9'], omit: ['5'], color: ['7', '9'], pair: 'm9',
      blurb: 'Major 7th plus the 9th: the lushest major sound. Neo-soul in one chord.' },
    { id: 'maj7#11', suffix: 'maj7♯11', name: 'Lydian', tones: ['R', '3', '5', '7', '#11'], omit: ['5'], color: ['#11'], pair: 'm11',
      blurb: 'Major 7th with a raised 11th: floating, cinematic, slightly mysterious.' },
    { id: '7', suffix: '7', name: 'Dominant 7', tones: ['R', '3', '5', 'b7'], omit: ['5'], color: ['b7'], pair: 'm7',
      blurb: 'Adds the flat 7th: bluesy, restless, and pulls strongly to the chord a fifth below.' },
    { id: '9', suffix: '9', name: 'Dominant 9', tones: ['R', '3', '5', 'b7', '9'], omit: ['5'], color: ['b7', '9'], pair: 'm9',
      blurb: 'A dominant 7th with the 9th on top: funky and soulful.' },
  ],
  minor: [
    { id: 'm', suffix: 'm', name: 'Minor', tones: ['R', 'b3', '5'], color: [], pair: 'maj',
      blurb: 'The plain minor triad: dark, tender, serious. Every enhancement below starts from here.' },
    { id: 'madd9', suffix: 'm(add9)', name: 'Minor add 9', tones: ['R', 'b3', '5', '9'], omit: ['5'], color: ['9'], pair: 'add9',
      blurb: 'The 9th rubs against the minor 3rd, a half step apart. Haunting and cinematic.' },
    { id: 'm7', suffix: 'm7', name: 'Minor 7', tones: ['R', 'b3', '5', 'b7'], omit: ['5'], color: ['b7'], pair: 'maj7',
      blurb: 'Adds the flat 7th: softens the minor chord into something mellow and relaxed.' },
    { id: 'm9', suffix: 'm9', name: 'Minor 9', tones: ['R', 'b3', '5', 'b7', '9'], omit: ['5'], color: ['b7', '9'], pair: 'maj9',
      blurb: 'Minor 7th plus the 9th: smooth, moody, R&B. One of the most beautiful chords there is.' },
    { id: 'm11', suffix: 'm11', name: 'Minor 11', tones: ['R', 'b3', '5', 'b7', '9', '11'], omit: ['5', '9'], color: ['11'], pair: 'maj7#11',
      blurb: 'Stacks the 11th on a minor 7th: open, modal, spacious. Think Dorian grooves.' },
    { id: 'm6', suffix: 'm6', name: 'Minor 6', tones: ['R', 'b3', '5', '6'], omit: ['5'], color: ['6'], pair: '6',
      blurb: 'Minor with a major 6th: dark and elegant, a gypsy jazz and film noir sound.' },
    { id: 'sus2', suffix: 'sus2', name: 'Sus 2', tones: ['R', '2', '5'], color: ['2'], pair: 'sus2',
      blurb: 'Drops the minor 3rd for the 2nd: the sadness lifts into something open and ambiguous.' },
    { id: 'sus4', suffix: 'sus4', name: 'Sus 4', tones: ['R', '4', '5'], color: ['4'], pair: 'sus4',
      blurb: 'Drops the 3rd for the 4th: suspended tension. Try sus4 → minor for a sighing resolution.' },
  ],
};

export function getType(quality, id) {
  return CHORD_TYPES[quality].find((t) => t.id === id);
}

export function chordSymbol(root, type) {
  return prettyNote(root) + type.suffix;
}

/** Notes of a chord, spelled correctly, each with its interval. */
export function chordNotes(root, type) {
  return type.tones.map((t) => ({ interval: t, label: INTERVALS[t].label, name: spell(root, t) }));
}

// Circle of fifths. Index i: major key and its relative minor.
export const CIRCLE = [
  { major: 'C', minor: 'A' }, { major: 'G', minor: 'E' }, { major: 'D', minor: 'B' },
  { major: 'A', minor: 'F#' }, { major: 'E', minor: 'C#' }, { major: 'B', minor: 'G#' },
  { major: 'F#', minor: 'D#' }, { major: 'Db', minor: 'Bb' }, { major: 'Ab', minor: 'F' },
  { major: 'Eb', minor: 'C' }, { major: 'Bb', minor: 'G' }, { major: 'F', minor: 'D' },
];

// --- Keys & progressions ---------------------------------------------------

// Diatonic chords: scale-degree interval from the key root, chord quality, roman numeral.
const MAJOR_KEY = [
  { roman: 'I', interval: 'R', quality: 'major' },
  { roman: 'ii', interval: '2', quality: 'minor' },
  { roman: 'iii', interval: '3', quality: 'minor' },
  { roman: 'IV', interval: '4', quality: 'major' },
  { roman: 'V', interval: '5', quality: 'major' },
  { roman: 'vi', interval: '6', quality: 'minor' },
  // Borrowed from the parallel minor: very common in pop and rock.
  { roman: '♭VII', interval: 'b7', quality: 'major' },
  { roman: 'iv', interval: '4', quality: 'minor' },
];
const MINOR_KEY = [
  { roman: 'i', interval: 'R', quality: 'minor' },
  { roman: '♭III', interval: 'b3', quality: 'major' },
  { roman: 'iv', interval: '4', quality: 'minor' },
  { roman: 'v', interval: '5', quality: 'minor' },
  { roman: 'V', interval: '5', quality: 'major' },
  { roman: '♭VI', interval: 'b6', quality: 'major' },
  { roman: '♭VII', interval: 'b7', quality: 'major' },
];

/** Roman numerals usable in each key type (for custom progressions). */
export const SCALE_DEGREES = { major: MAJOR_KEY.map((d) => d.roman), minor: MINOR_KEY.map((d) => d.roman) };

export const PROGRESSIONS = {
  major: [
    { id: 'pop', name: 'Pop anthem', romans: ['I', 'V', 'vi', 'IV'] },
    { id: '50s', name: "’50s doo-wop", romans: ['I', 'vi', 'IV', 'V'] },
    { id: 'ii-V-I', name: 'Jazz ii–V–I', romans: ['ii', 'V', 'I', 'I'] },
    { id: 'sad', name: 'Sensitive', romans: ['vi', 'IV', 'I', 'V'] },
    { id: 'folk', name: 'Folk / campfire', romans: ['I', 'IV', 'I', 'V'] },
    { id: 'soul', name: 'Neo-soul drift', romans: ['IV', 'iii', 'ii', 'I'] },
  ],
  minor: [
    { id: 'epic', name: 'Epic minor', romans: ['i', '♭VI', '♭III', '♭VII'] },
    { id: 'andalusian', name: 'Andalusian cadence', romans: ['i', '♭VII', '♭VI', 'V'] },
    { id: 'aeolian', name: 'Aeolian loop', romans: ['i', '♭VII', '♭VI', '♭VII'] },
    { id: 'minor-blues', name: 'Minor turnaround', romans: ['i', 'iv', 'v', 'i'] },
    { id: 'dorian', name: 'Moody drift', romans: ['i', 'iv', '♭VII', '♭III'] },
  ],
};

// How each style decorates a chord, by its quality and function.
export const PROGRESSION_STYLES = [
  { id: 'plain', name: 'Plain', pick: (q) => (q === 'major' ? 'maj' : 'm') },
  { id: 'sweet', name: 'Sweet (add9 / m7)', pick: (q, roman) => (q === 'major' ? (roman === 'V' ? 'sus4' : 'add9') : 'm7') },
  { id: 'jazzy', name: 'Jazzy (7ths & 9ths)', pick: (q, roman) => (q === 'major' ? (roman === 'V' ? '9' : 'maj7') : 'm9') },
  { id: 'dreamy', name: 'Dreamy (maj9 / m11)', pick: (q, roman) => (q === 'major' ? (roman === 'V' ? '7' : roman === 'IV' || roman === '♭VI' ? 'maj7#11' : 'maj9') : 'm11') },
];

/** Resolve a progression into concrete chords in the given key. */
export function progressionChords(keyRoot, keyQuality, progression, styleId) {
  const scale = keyQuality === 'major' ? MAJOR_KEY : MINOR_KEY;
  const style = PROGRESSION_STYLES.find((s) => s.id === styleId);
  return progression.romans.map((roman) => {
    const d = scale.find((s) => s.roman === roman);
    const root = simplify(spell(keyRoot, d.interval));
    const typeId = style.pick(d.quality, roman);
    return { roman, root, quality: d.quality, type: getType(d.quality, typeId) };
  });
}

/** Avoid double sharps/flats and rare spellings (E#, Cb...) for chord roots. */
function simplify(name) {
  const { pc } = parseNote(name);
  if (/##|bb/.test(name) || ['E#', 'B#', 'Cb', 'Fb'].includes(name)) {
    return ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][pc];
  }
  return name;
}
