import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_TYPES, CIRCLE, PROGRESSIONS, PROGRESSION_STYLES, chordNotes, getType, progressionChords, spell } from '../js/theory.js';
import { INSTRUMENTS, findVoicings, voiceLead } from '../js/voicings.js';

const fmt = (v) => v.frets.map((f) => (f === null ? 'x' : f)).join(' ');

test('spells chord tones by scale degree', () => {
  assert.equal(spell('F#', '7'), 'E#');
  assert.equal(spell('Db', '3'), 'F');
  assert.equal(spell('Bb', 'b3'), 'Db');
  assert.deepEqual(chordNotes('F#', getType('major', 'add9')).map((n) => n.name), ['F#', 'A#', 'C#', 'G#']);
});

test('finds the familiar open shapes first', () => {
  const g = INSTRUMENTS.guitar;
  assert.equal(fmt(findVoicings(g, 'C', getType('major', 'maj'))[0]), 'x 3 2 0 1 0');
  assert.equal(fmt(findVoicings(g, 'G', getType('major', 'maj'))[0]), '3 2 0 0 0 3');
  assert.equal(fmt(findVoicings(g, 'A', getType('minor', 'm'))[0]), 'x 0 2 2 1 0');
  assert.equal(fmt(findVoicings(g, 'F', getType('major', 'maj'))[0]), '1 3 3 2 1 1');
  assert.equal(fmt(findVoicings(INSTRUMENTS.ukulele, 'C', getType('major', 'maj'))[0]), '0 0 0 3');
});

test('every chord on the circle has a voicing on both instruments', () => {
  for (const inst of Object.values(INSTRUMENTS)) {
    for (const pair of CIRCLE) {
      for (const quality of ['major', 'minor']) {
        for (const type of CHORD_TYPES[quality]) {
          const vs = findVoicings(inst, pair[quality], type);
          assert.ok(vs.length > 0, `${inst.id} ${pair[quality]} ${type.id}`);
        }
      }
    }
  }
});

test('bass on the low E or A string is always the root; upper-string inversions are allowed', () => {
  const g = INSTRUMENTS.guitar;
  for (const type of CHORD_TYPES.major) {
    for (const v of findVoicings(g, 'D', type)) {
      const first = v.frets.findIndex((f) => f !== null);
      if (first < 2) assert.equal(v.tones[first], 'R', `${type.id}: ${fmt(v)}`);
      if (type.color.length) assert.ok(v.tones.some((t) => type.color.includes(t)), `${type.id}: ${fmt(v)}`);
    }
  }
});

test('includes easy upper-string triads', () => {
  const am = findVoicings(INSTRUMENTS.guitar, 'A', getType('minor', 'm')).map(fmt);
  assert.ok(am.includes('x x x 5 5 5'), am.join(' | '));
  const f = findVoicings(INSTRUMENTS.guitar, 'F', getType('major', 'maj')).map(fmt);
  assert.ok(f.includes('x x 3 2 1 1'), f.join(' | '));
});

test('rejects shapes that need crossed fingers or a barre with notes reaching under it', () => {
  const awkward = ['14 11 11 11 11 14', 'x 9 6 6 7 6', '2 1 4 1 2 x', '1 0 3 2 1 x', 'x 9 8 11 9 x'];
  const all = [];
  for (const pair of CIRCLE) {
    for (const quality of ['major', 'minor']) {
      for (const type of CHORD_TYPES[quality]) all.push(...findVoicings(INSTRUMENTS.guitar, pair[quality], type).map(fmt));
    }
  }
  for (const shape of awkward) assert.ok(!all.includes(shape), shape);
});

test('progressions resolve in every key and style', () => {
  for (const pair of CIRCLE) {
    for (const quality of ['major', 'minor']) {
      for (const p of PROGRESSIONS[quality]) {
        for (const s of PROGRESSION_STYLES) {
          const chords = progressionChords(pair[quality], quality, p, s.id);
          assert.equal(chords.length, p.romans.length);
          for (const c of chords) assert.ok(c.type, `${pair[quality]} ${p.id} ${s.id} ${c.roman}`);
          const voiced = voiceLead(chords.map((c) => findVoicings(INSTRUMENTS.guitar, c.root, c.type, { max: 8 })));
          assert.equal(voiced.length, chords.length);
        }
      }
    }
  }
});
