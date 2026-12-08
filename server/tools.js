// Music tools the assistant can call. They run the app's own engine, so notes and fret
// numbers in answers are exact instead of guessed by the model.

import {
  CHORD_TYPES, INTERVALS, PROGRESSION_STYLES, SCALE_DEGREES, chordNotes, getType, mod, parseNote, progressionChords, spell, typeBlurb, typeName,
} from '../js/theory.js';
import { INSTRUMENTS, describeVoicing, fingerNumbers, findVoicings, voiceLead } from '../js/voicings.js';
import { chordName, parseChord, supportedSuffixes } from '../js/chords.js';
import { en } from './i18n.js';

const fmtFrets = (v) => v.frets.map((f) => (f === null ? 'x' : f)).join('-');

class ToolError extends Error {}

function chordArg(symbol) {
  const c = parseChord(symbol);
  if (!c) {
    throw new ToolError(
      `Unknown chord "${symbol}". Supported: root (C, F#, Bb…) + one of: ${supportedSuffixes().join(', ')}. Slash chords are not supported.`,
    );
  }
  return { ...c, type: getType(c.quality, c.typeId) };
}

function instrumentArg(name, fallback = 'guitar') {
  const id = (name || fallback).toLowerCase();
  if (!INSTRUMENTS[id]) throw new ToolError(`Unknown instrument "${name}". Use "guitar" or "ukulele".`);
  return INSTRUMENTS[id];
}

/** Voicing as compact data for the model and the UI. */
function voicingData(inst, v) {
  return {
    frets: fmtFrets(v),
    fingers: fingerNumbers(v.frets).map((f) => (f === null ? 'x' : f)).join('-'),
    where: describeVoicing(inst, v, en),
    tones: v.tones.map((t) => t ?? 'x').join(' '),
  };
}

/**
 * Voicing for a chord diagram in the assistant panel. The browser writes the label in the user's
 * language from position/bass; `label` (English) is kept for answers saved before that.
 */
function uiVoicing(inst, v) {
  return { frets: v.frets, position: v.position, bass: v.bass, label: describeVoicing(inst, v, en) };
}

const FINGER_NAMES = ['open', 'index', 'middle', 'ring', 'pinky'];

/**
 * What each string plays in a voicing, e.g. "D string fret 4 = F# (R, ring finger); …".
 * `fretsText` is "x-x-4-3-2-4". Returns null if it doesn't match the chord.
 */
export function voicingDetail(symbol, instrumentId, fretsText) {
  const c = parseChord(symbol);
  const inst = INSTRUMENTS[instrumentId] || INSTRUMENTS.guitar;
  if (!c || typeof fretsText !== 'string') return null;
  const frets = fretsText.split('-').map((f) => (f === 'x' ? null : Number(f)));
  if (frets.length !== inst.tuning.length || frets.some((f) => f !== null && !(Number.isInteger(f) && f >= 0 && f <= 24))) return null;
  const type = getType(c.quality, c.typeId);
  const notes = chordNotes(c.root, type);
  const rootPc = parseNote(c.root).pc;
  const fingers = fingerNumbers(frets);
  const parts = [];
  for (let i = 0; i < frets.length; i++) {
    const name = `${inst.shortNames[i]} string`;
    if (frets[i] === null) {
      parts.push(`${name} not played`);
      continue;
    }
    const pc = mod(inst.tuning[i] + frets[i], 12);
    const n = notes.find((x) => mod(rootPc + INTERVALS[x.interval].semi, 12) === pc);
    if (!n) return null;
    const where = frets[i] === 0 ? 'open' : `fret ${frets[i]}`;
    const finger = frets[i] === 0 ? '' : `, ${FINGER_NAMES[fingers[i]] || 'some'} finger`;
    parts.push(`${name} ${where} = ${n.name} (${n.label}${finger})`);
  }
  return parts.join('; ');
}

// Scale degrees for key_chords: [interval from key root, roman, triad suffix, seventh suffix]
const KEY_DEGREES = {
  major: [
    ['R', 'I', '', 'maj7'], ['2', 'ii', 'm', 'm7'], ['3', 'iii', 'm', 'm7'], ['4', 'IV', '', 'maj7'],
    ['5', 'V', '', '7'], ['6', 'vi', 'm', 'm7'], ['7', 'vii°', 'dim', 'm7b5'],
  ],
  minor: [
    ['R', 'i', 'm', 'm7'], ['2', 'ii°', 'dim', 'm7b5'], ['b3', '♭III', '', 'maj7'], ['4', 'iv', 'm', 'm7'],
    ['5', 'v', 'm', 'm7'], ['b6', '♭VI', '', 'maj7'], ['b7', '♭VII', '', '7'],
  ],
};

export const TOOLS = {
  chord_info: {
    description: 'Notes, intervals and character of a chord. Use before explaining what is in a chord.',
    parameters: {
      type: 'object',
      properties: { chord: { type: 'string', description: 'Chord symbol, e.g. "Cmaj7", "F#m9", "Gsus4"' } },
      required: ['chord'],
    },
    run({ chord }) {
      const c = chordArg(chord);
      const plain = CHORD_TYPES[c.quality][0];
      return {
        result: {
          chord: chordName(c.root, c.type),
          name: typeName(en, c.type),
          notes: chordNotes(c.root, c.type).map((n) => `${n.name} (${n.label})`),
          optional: c.type.omit || [],
          sound: typeBlurb(en, c.type),
          plainChord: chordName(c.root, plain),
        },
      };
    },
  },

  find_voicings: {
    description:
      'Playable fingerings (voicings) of a chord on guitar or ukulele, easiest first. Frets are listed from the lowest-pitched string to the highest (guitar: E A D G B e; ukulele: G C E A); x = not played, 0 = open. Always use this instead of inventing fret numbers.',
    parameters: {
      type: 'object',
      properties: {
        chord: { type: 'string', description: 'Chord symbol, e.g. "Am7"' },
        instrument: { type: 'string', enum: ['guitar', 'ukulele'], description: 'Defaults to the instrument the user has selected' },
        max: { type: 'integer', minimum: 1, maximum: 6, description: 'How many voicings (default 3)' },
      },
      required: ['chord'],
    },
    run({ chord, instrument, max = 3 }, ctx) {
      const c = chordArg(chord);
      const inst = instrumentArg(instrument, ctx.instrument);
      const vs = findVoicings(inst, c.root, c.type).slice(0, Math.min(6, Math.max(1, max)));
      const name = chordName(c.root, c.type);
      return {
        result: { chord: name, instrument: inst.id, voicings: vs.map((v) => voicingData(inst, v)) },
        ui: { kind: 'voicings', instrument: inst.id, chords: vs.map((v) => ({ chord: name, ...uiVoicing(inst, v) })) },
      };
    },
  },

  key_chords: {
    description: 'The diatonic chords (triads and seventh chords) of a major or natural minor key, with roman numerals.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key root, e.g. "G", "F#", "Bb"' },
        quality: { type: 'string', enum: ['major', 'minor'] },
      },
      required: ['key', 'quality'],
    },
    run({ key, quality }) {
      const root = chordArg(key).root;
      const degrees = KEY_DEGREES[quality];
      if (!degrees) throw new ToolError('quality must be "major" or "minor"');
      return {
        result: {
          key: `${root} ${quality}`,
          chords: degrees.map(([interval, roman, triad, seventh]) => {
            const r = spell(root, interval);
            return { roman, triad: r + triad, seventh: r + seventh };
          }),
          note: quality === 'minor' ? 'In minor, V or V7 (major) is often borrowed from harmonic minor for a stronger pull to i.' : undefined,
        },
      };
    },
  },

  build_progression: {
    description:
      'Build a chord progression in a key with voicings that stay close together on the neck. Use a preset name or your own roman numerals.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key root, e.g. "C"' },
        quality: { type: 'string', enum: ['major', 'minor'] },
        romans: {
          type: 'array',
          items: { type: 'string' },
          description: `Roman numerals. Major keys: ${SCALE_DEGREES.major.join(' ')}. Minor keys: ${SCALE_DEGREES.minor.join(' ')} (write ♭ or b).`,
        },
        style: { type: 'string', enum: PROGRESSION_STYLES.map((s) => s.id), description: 'How the chords are coloured (default sweet)' },
        instrument: { type: 'string', enum: ['guitar', 'ukulele'] },
      },
      required: ['key', 'quality', 'romans'],
    },
    run({ key, quality, romans, style = 'sweet', instrument }, ctx) {
      const root = chordArg(key).root;
      if (!['major', 'minor'].includes(quality)) throw new ToolError('quality must be "major" or "minor"');
      if (!Array.isArray(romans) || !romans.length || romans.length > 8) throw new ToolError('romans must be 1–8 roman numerals');
      const allowed = new Set(SCALE_DEGREES[quality]);
      const norm = romans.map((r) => String(r).trim().replace(/^b/, '♭'));
      const bad = norm.filter((r) => !allowed.has(r));
      if (bad.length) throw new ToolError(`Unsupported numerals for a ${quality} key: ${bad.join(', ')}. Allowed: ${[...allowed].join(' ')}`);
      if (!PROGRESSION_STYLES.some((s) => s.id === style)) throw new ToolError(`Unknown style "${style}"`);
      const inst = instrumentArg(instrument, ctx.instrument);
      const chords = progressionChords(root, quality, { romans: norm }, style);
      const voiced = voiceLead(chords.map((c) => findVoicings(inst, c.root, c.type, { max: 8 })));
      const list = chords.map((c, i) => ({ roman: c.roman, chord: chordName(c.root, c.type), voicing: voiced[i] }));
      return {
        result: {
          key: `${root} ${quality}`,
          instrument: inst.id,
          chords: list.map((c) => ({ roman: c.roman, chord: c.chord, ...(c.voicing ? voicingData(inst, c.voicing) : {}) })),
        },
        ui: {
          kind: 'progression',
          instrument: inst.id,
          chords: list.filter((c) => c.voicing).map((c) => ({ chord: c.chord, roman: c.roman, ...uiVoicing(inst, c.voicing) })),
        },
      };
    },
  },
};

/** Tool definitions in OpenAI function-calling format. */
export function toolDefinitions() {
  return Object.entries(TOOLS).map(([name, t]) => ({
    type: 'function',
    function: { name, description: t.description, parameters: t.parameters },
  }));
}

/**
 * Run a tool call. Never throws: errors are returned to the model so it can correct itself.
 * @returns {{ result: object, ui?: object, error?: string }}
 */
export function runTool(name, rawArgs, ctx = {}) {
  const tool = TOOLS[name];
  if (!tool) return { result: { error: `Unknown tool "${name}"` }, error: 'unknown tool' };
  let args;
  try {
    args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : rawArgs || {};
  } catch {
    return { result: { error: 'Arguments must be valid JSON' }, error: 'bad json' };
  }
  try {
    return tool.run(args, ctx);
  } catch (err) {
    if (err instanceof ToolError) return { result: { error: err.message }, error: err.message };
    throw err;
  }
}

/** Facts about a chord, pre-computed for the prompt (works even without tool support). */
export function chordFacts(symbol, instrumentId = 'guitar') {
  const c = parseChord(symbol);
  if (!c) return null;
  const type = getType(c.quality, c.typeId);
  const inst = INSTRUMENTS[instrumentId] || INSTRUMENTS.guitar;
  const notes = chordNotes(c.root, type).map((n) => `${n.name} (${n.label})`).join(', ');
  const shapes = findVoicings(inst, c.root, type)
    .slice(0, 3)
    .map((v) => `${fmtFrets(v)} [${describeVoicing(inst, v, en)}; fingers ${fingerNumbers(v.frets).map((f) => (f === null ? 'x' : f)).join('-')}]`);
  return `${chordName(c.root, type)} (${typeName(en, type)}): notes ${notes}. Common ${inst.id} shapes: ${shapes.join('; ')}.`;
}
