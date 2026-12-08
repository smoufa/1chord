// Finds playable chord voicings by searching the fretboard.

import { INTERVALS, mod, parseNote } from './theory.js';

export const INSTRUMENTS = {
  guitar: {
    id: 'guitar',
    // MIDI notes of the open strings, lowest string first.
    tuning: [40, 45, 50, 55, 59, 64],
    stringNames: ['E', 'A', 'D', 'G', 'B', 'E'],
    shortNames: ['E', 'A', 'D', 'G', 'B', 'e'], // tab style: lowercase e = high E
    frets: 15,
    markers: [3, 5, 7, 9, 12, 15],
    maxSpan: 3, // max distance between lowest and highest fretted note
    minStrings: 3,
    maxInteriorMutes: 1,
    // When the bass is on one of these strings it must be the root (otherwise it sounds like a slash chord).
    // Voicings on the higher strings may be inversions.
    rootBassStrings: 2,
  },
  ukulele: {
    id: 'ukulele',
    // Re-entrant GCEA: the G string is high, so the "bass" is the C string.
    tuning: [67, 60, 64, 69],
    stringNames: ['G', 'C', 'E', 'A'],
    shortNames: ['G', 'C', 'E', 'A'],
    frets: 12,
    markers: [5, 7, 10, 12],
    maxSpan: 3,
    minStrings: 4,
    maxInteriorMutes: 0,
    rootBassStrings: 0,
  },
};

/** Tones that every voicing must contain. Drops omittable tones, then the root if it still can't fit. */
function requiredTones(type, strings, rootless) {
  const req = type.tones.filter((t) => !(type.omit || []).includes(t));
  if (rootless || req.length > strings) return req.filter((t) => t !== 'R');
  return req;
}

/**
 * Good voicings of a chord, easiest and best-sounding first.
 * A voicing: { frets: [fret|null per string, low to high], tones: [interval|null], barre, position, bass, score }
 */
export function findVoicings(inst, root, type, opts = {}) {
  let found = search(inst, root, type, opts, {});
  // Some extended chords only fit with a less comfortable hand shape…
  if (!found.length) found = search(inst, root, type, opts, { relaxed: true });
  // …or, on small instruments, without the root.
  if (!found.length && inst.rootBassStrings === 0) found = search(inst, root, type, opts, { rootless: true });
  return found;
}

function search(inst, root, type, { max = 6, diverse = true } = {}, { rootless = false, relaxed = false }) {
  const rootPc = parseNote(root).pc;
  const toneAt = new Map(type.tones.map((t) => [mod(rootPc + INTERVALS[t].semi, 12), t]));
  const required = requiredTones(type, inst.tuning.length, rootless);
  const seen = new Set();
  const all = [];

  for (let base = 1; base <= inst.frets - inst.maxSpan; base++) {
    // Options per string: muted, open, or a chord tone inside the hand window [base, base + span].
    const opts = inst.tuning.map((open) => {
      const o = [null];
      if (toneAt.has(mod(open, 12))) o.push(0);
      for (let f = base; f <= base + inst.maxSpan; f++) if (toneAt.has(mod(open + f, 12))) o.push(f);
      return o;
    });
    const cur = [];
    const walk = (i) => {
      if (i === opts.length) {
        const key = cur.join(',');
        if (seen.has(key)) return;
        seen.add(key);
        const v = evaluate(inst, cur.slice(), toneAt, required, type, relaxed);
        if (v) all.push(v);
        return;
      }
      for (const f of opts[i]) {
        cur.push(f);
        walk(i + 1);
        cur.pop();
      }
    };
    walk(0);
  }

  all.sort((a, b) => a.score - b.score);
  if (!diverse) return all.slice(0, max);

  // Keep voicings that feel different: a different set of strings or a different area of the neck.
  const picked = [];
  const cutoff = all.length ? all[0].score + 4.5 : 0;
  const strings = (v) => v.frets.map((f) => (f === null ? 0 : 1)).join('');
  for (const v of all) {
    if (picked.length >= max || v.score > cutoff) break;
    // Too similar: the same strings in the same area of the neck, or just part of a shape already
    // listed — unless that part is clearly easier (a much shorter or no barre, or two fingers fewer), like the
    // top three strings of a barre chord.
    const subsetOf = (p) => v.frets.every((f, i) => f === null || f === p.frets[i]);
    const barreWidth = (x) => (x.barre ? x.barre.to - x.barre.from + 1 : 0);
    const easier = (p) => barreWidth(p) - barreWidth(v) >= 2 || p.fingers - v.fingers >= 2;
    const similar = (p) =>
      (strings(p) === strings(v) && Math.abs(p.position - v.position) < 3) || (subsetOf(p) && !easier(p));
    if (picked.some(similar)) continue;
    picked.push(v);
  }
  return picked;
}

function evaluate(inst, frets, toneAt, required, type, relaxed) {
  const n = frets.length;
  const sounding = [];
  for (let i = 0; i < n; i++) if (frets[i] !== null) sounding.push(i);
  if (sounding.length < inst.minStrings || sounding.length < required.length) return null;

  // Muted strings between the outermost sounding strings are hard to play cleanly.
  const first = sounding[0];
  const last = sounding[sounding.length - 1];
  const interiorMutes = last - first + 1 - sounding.length;
  if (interiorMutes > inst.maxInteriorMutes) return null;
  if (interiorMutes && sounding.length < 4) return null; // small voicings sit on neighbouring strings

  const tones = frets.map((f, i) => (f === null ? null : toneAt.get(mod(inst.tuning[i] + f, 12))));
  const present = new Set(tones.filter(Boolean));
  if (!required.every((t) => present.has(t))) return null;

  const pitches = sounding.map((i) => inst.tuning[i] + frets[i]);
  const lowest = sounding[pitches.indexOf(Math.min(...pitches))];
  if (inst.rootBassStrings) {
    // The lowest string played carries the bass note; on the low strings that note must be the root.
    if (lowest !== first) return null;
    if (first < inst.rootBassStrings && tones[first] !== 'R') return null;
  }

  const hand = fingering(frets, relaxed);
  if (!hand) return null;

  // An open string sandwiched between notes high up the neck is awkward to read and sounds disjointed.
  for (let i = first + 1; i < last; i++) {
    if (frets[i] !== 0) continue;
    const below = frets.slice(0, i).filter((f) => f > 0);
    const above = frets.slice(i + 1).filter((f) => f > 0);
    if (below.length && above.length && Math.min(...below, ...above) >= 4) return null;
  }

  const fretted = sounding.filter((i) => frets[i] > 0);
  const fs = fretted.map((i) => frets[i]);
  const minF = fs.length ? Math.min(...fs) : 0;
  const span = fs.length ? Math.max(...fs) - minF : 0;
  const opens = sounding.length - fretted.length;
  const highest = sounding[pitches.indexOf(Math.max(...pitches))];
  const bass = tones[lowest];
  const colorCount = tones.filter((t) => t && type.color.includes(t)).length;
  const thirds = tones.filter((t) => t === '3' || t === 'b3').length;

  // Difficulty: what the fretting hand has to do.
  let difficulty = hand.fingers * 0.45 + hand.stretch * 1.3 + (hand.barre ? 0.9 : 0) + span * 0.5;
  difficulty += interiorMutes * 2;
  if (inst.rootBassStrings) difficulty += (n - 1 - last) * 0.6 + first * 0.15; // strings to avoid when strumming
  difficulty += minF * 0.05;

  // Sound: fuller, complete, colour tone on top, root in the bass, ringing open strings.
  let sound = sounding.length * 0.6;
  sound += (present.size - required.length) * 0.5;
  if (type.color.includes(tones[highest])) sound += 0.9;
  if (bass === 'R') sound += 1.2;
  sound += opens * 0.2;
  if (colorCount === 0 && type.color.length) sound -= 5;
  if (thirds > 1) sound -= 0.3;
  // Open strings next to high frets: big leaps that sound thin and are hard to read.
  const maxF = fs.length ? Math.max(...fs) : 0;
  if (opens && maxF >= 5) sound -= 1;
  if (opens && minF >= 7) sound -= 4;

  return {
    frets,
    tones,
    barre: hand.barre,
    fingers: hand.fingers,
    position: fs.length ? (opens && minF <= 4 ? 0 : minF) : 0,
    bass,
    score: difficulty - sound,
  };
}

/**
 * Can a hand fret this? Assigns fingers 1–4 (optionally with an index-finger barre) and
 * returns { fingers, barre, stretch } or null.
 *
 * Rules, roughly how a teacher would check a shape:
 *  - fingers go up the neck in order (one finger per fret, one fret of extra stretch allowed);
 *  - notes on the same fret are fingered from the lower string to the higher one;
 *  - no crossed fingers (a higher finger reaching back under two lower ones);
 *  - a barre lies across neighbouring strings with nothing open or muted under it, and either
 *    starts at the lowest fretted string or is a short barre on the top strings.
 */
function fingering(frets, relaxed = false) {
  const notes = [];
  frets.forEach((f, s) => {
    if (f) notes.push({ s, f });
  });
  if (!notes.length) return { fingers: 0, barre: null, stretch: 0, placed: [] };
  const minF = Math.min(...notes.map((x) => x.f));
  if (Math.max(...notes.map((x) => x.f)) - minF > 3) return null;

  const assign = (rest, firstFinger, barre) => {
    const sorted = [...rest].sort((a, b) => a.f - b.f || a.s - b.s);
    for (const stretch of [0, 1]) {
      let prev = firstFinger - 1;
      const placed = [];
      let ok = true;
      for (const x of sorted) {
        const finger = Math.max(prev + 1, 1 + x.f - minF - stretch);
        if (finger > 4) {
          ok = false;
          break;
        }
        placed.push({ ...x, finger });
        prev = finger;
      }
      if (ok && (relaxed || !crossed(placed))) return { fingers: placed.length + (barre ? 1 : 0), barre, stretch, placed };
    }
    return null;
  };

  const options = [assign(notes, 1, null)];

  const onMin = notes.filter((x) => x.f === minF);
  if (onMin.length >= 2) {
    const from = onMin[0].s;
    const to = onMin[onMin.length - 1].s;
    let ok = true;
    for (let s = from; s <= to; s++) if (!(frets[s] >= minF)) ok = false; // nothing open/muted under the barre
    for (let s = to + 1; s < frets.length; s++) if (frets[s] === 0) ok = false; // the finger would mute open strings above
    const below = notes.some((x) => x.s < from);
    // Notes on strings below the barre are only reachable for a short barre on the top strings.
    if (below && (to !== frets.length - 1 || to - from > 2)) ok = false;
    if (ok) {
      const rest = notes.filter((x) => !(x.f === minF && x.s >= from && x.s <= to));
      options.push(assign(rest, 2, { fret: minF, from, to }));
    }
  }

  const cost = (o) => o.fingers + o.stretch * 1.5 + (o.barre ? 2 : 0); // a barre is tiring: prefer separate fingers
  const valid = options.filter(Boolean);
  if (!valid.length) return null;
  return valid.sort((a, b) => cost(a) - cost(b))[0];
}

/**
 * Shapes that need crossed or tangled fingers:
 *  - a finger reaching to a lower string at a higher fret, past two fingers that climb across the strings;
 *  - two fingers on the same fret 3+ strings apart with another finger further up the neck between them.
 */
function crossed(placed) {
  for (const a of placed) {
    for (const b of placed) {
      if (a.f !== b.f || b.s - a.s < 3) continue;
      if (placed.some((c) => c.s > a.s && c.s < b.s && c.f > a.f)) return true;
    }
  }
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      if (placed[i].s >= placed[j].s) continue;
      for (let k = j + 1; k < placed.length; k++) {
        if (placed[k].s < placed[i].s && placed[k].f > placed[j].f) return true;
      }
    }
  }
  return false;
}

/**
 * Suggested finger for each string, chord-chart style: 1 = index … 4 = pinky,
 * 0 = open string, null = not played. Barre strings get finger 1.
 */
export function fingerNumbers(frets) {
  const hand = fingering(frets) || fingering(frets, true);
  return frets.map((f, s) => {
    if (f === null) return null;
    if (f === 0) return 0;
    if (!hand) return null;
    const { barre } = hand;
    if (barre && f === barre.fret && s >= barre.from && s <= barre.to) return 1;
    return hand.placed.find((p) => p.s === s)?.finger ?? (barre ? 1 : null);
  });
}

/** MIDI notes of a voicing, in string order. */
export function voicingMidi(inst, voicing) {
  return voicing.frets.map((f, i) => (f === null ? null : inst.tuning[i] + f));
}

/** Where the voicing sits on the neck: "Open position", "3rd fret". `tr` is a translator (js/i18n.js). */
export function positionLabel(v, tr) {
  return tr('voicing.position', { fret: v.position });
}

// Bass interval → `degree` value of the voicing.bass message (select keys must be plain words).
const BASS_DEGREES = { 2: '2', b3: '3', 3: '3', 4: '4', 5: '5', 6: '6', b7: '7', 7: '7', 9: '9', 11: '11', '#11': 'sharp11' };

/** Position plus which strings are played and what is in the bass, e.g. "5th fret · G B e · 3rd in bass". */
export function describeVoicing(inst, v, tr) {
  const parts = [positionLabel(v, tr)];
  const played = v.frets.map((f, i) => (f === null ? null : inst.shortNames[i])).filter(Boolean);
  if (played.length < inst.tuning.length) parts.push(played.join(' '));
  if (v.bass && v.bass !== 'R') parts.push(tr('voicing.bass', { degree: BASS_DEGREES[v.bass] ?? v.bass }));
  return parts.join(' · ');
}

/** Display name of an instrument. */
export const instrumentName = (tr, inst) => tr(`instrument.${inst.id}`);

/** Average fretted position, used to keep progressions in one area of the neck. */
export function centroid(v) {
  const fs = v.frets.filter((f) => f !== null && f > 0);
  return fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : 1;
}

/** Choose one voicing per chord so the hand moves as little as possible. */
export function voiceLead(candidatesPerChord) {
  const n = candidatesPerChord.length;
  if (!n) return [];
  // Dynamic programming over (chord, candidate).
  let cost = candidatesPerChord[0].map((v) => v.score);
  const back = [];
  for (let c = 1; c < n; c++) {
    const prev = candidatesPerChord[c - 1];
    const cur = candidatesPerChord[c];
    const next = [];
    const bp = [];
    for (const v of cur) {
      let best = Infinity;
      let arg = 0;
      prev.forEach((p, j) => {
        const k = cost[j] + Math.abs(centroid(p) - centroid(v)) * 1.5;
        if (k < best) {
          best = k;
          arg = j;
        }
      });
      next.push(best + v.score);
      bp.push(arg);
    }
    cost = next;
    back.push(bp);
  }
  let idx = cost.indexOf(Math.min(...cost));
  const out = [idx];
  for (let c = n - 2; c >= 0; c--) {
    idx = back[c][idx];
    out.unshift(idx);
  }
  return out.map((i, c) => candidatesPerChord[c][i]);
}
