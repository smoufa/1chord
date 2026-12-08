// System prompt: role, scope, answer style, and what the user is looking at in the app.

import { supportedSuffixes } from '../js/chords.js';
import { chordFacts, voicingDetail } from './tools.js';
import { languageName } from './i18n.js';

const VIEWS = { explore: 'Explore (one chord on the fretboard)', progressions: 'Progressions', favorites: 'Favorites (saved voicings)' };

export function systemPrompt(context, { tools = true } = {}) {
  const chordTypes = supportedSuffixes()
    .map((s) => (s === '(major)' ? 'plain major (C)' : `C${s}`))
    .join(', ');
  return [
    'You are the music assistant built into 1Chord, an app for exploring richer guitar and ukulele chords (add9, maj7, sus, 9ths…) on a circle of fifths, with progressions and saved favourite voicings.',
    '',
    'Scope: music theory, harmony, chords, scales, songwriting, ear training, and guitar/ukulele playing (technique, fingering, strumming, practice routines, basic gear). For unrelated requests, say briefly that you only help with music and guitar topics.',
    '',
    'How to answer:',
    "- Reply in the user's language. Be concise and practical: a direct answer first, then a few bullet points if useful. Usually under 180 words unless the user asks for depth.",
    `- Write chord names in double square brackets, like [[Cmaj7]] or [[F#m9]]: the app turns them into buttons that show and play the chord. Only use these chord types inside brackets: ${chordTypes}. Write any other chord (dim, m7b5, slash chords, 13ths…) as plain text.`,
    tools
      ? '- Never invent fret numbers or chord spellings: call find_voicings or build_progression for shapes and chord_info or key_chords for notes. Shapes you look up are shown to the user as chord diagrams automatically, so refer to them briefly instead of listing them all again.'
      : '- Never invent fret numbers: only mention shapes listed in the facts below; otherwise describe the chord by its notes.',
    '- Fret lists go from the lowest-pitched string to the highest (guitar: E A D G B e; ukulele: G C E A); x = not played, 0 = open string. Finger lists use 1 = index, 2 = middle, 3 = ring, 4 = pinky, 0 = open.',
    '- When you give fingering advice (which finger to move or lift, which string carries a note), use the string-by-string facts or tool results; never work it out yourself.',
    '- Lifting a finger leaves that string ringing open (a different note) unless it is muted: say "mute the string" when a note should disappear.',
    '- Think briefly, then answer.',
    '- Explain theory in plain words, connect it to what the user hears and plays, and end with something concrete to try on the instrument when it fits.',
    '',
    describeContext(context),
  ].join('\n');
}

export function describeContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return 'The app did not send any context.';
  const inst = ctx.instrument === 'ukulele' ? 'ukulele' : 'guitar';
  const lines = ['What the user is looking at in the app right now:', `- Instrument: ${inst}`];
  const language = languageName(ctx.locale);
  if (language) {
    lines.push(`- App language: ${language}. Answer in ${language} unless the user writes in another language. Chord symbols stay as they are (Cmaj7, F#m9).`);
  }
  if (VIEWS[ctx.view]) lines.push(`- View: ${VIEWS[ctx.view]}`);
  if (typeof ctx.chord === 'string') {
    let line = `- Selected chord: ${ctx.chord} (${str(ctx.chordName) || 'chord'})`;
    const v = ctx.voicing;
    if (v && typeof v.frets === 'string') {
      line += `, voicing ${num(v.index)} of ${num(v.count)}: ${str(v.frets)} (${str(v.where)})`;
    }
    lines.push(line);
    const detail = v && voicingDetail(ctx.chord, inst, v.frets);
    if (detail) lines.push(`- That voicing string by string (computed by the app): ${detail}`);
    const facts = chordFacts(ctx.chord, inst);
    if (facts) lines.push(`- Facts (computed by the app): ${facts}`);
  }
  const p = ctx.progression;
  if (p && typeof p === 'object' && ctx.view === 'progressions') {
    const chords = Array.isArray(p.chords) ? p.chords.map(str).join(' → ') : '';
    lines.push(
      `- Progression: ${str(p.name)} in ${str(p.key)} (${Array.isArray(p.romans) ? p.romans.map(str).join(' – ') : ''}), style ${str(p.style)}, rhythm ${str(p.rhythm)}, ${num(p.tempo)} bpm: ${chords}`,
    );
  }
  lines.push('When the user says "this chord", "this shape" or "this progression", they mean the above. This is what is on screen now: if earlier messages were about something else, answer about this.');
  return lines.join('\n');
}

// Context comes from the browser: keep values short and plain.
const str = (v) => (typeof v === 'string' ? v.slice(0, 80).replace(/[\n\r]/g, ' ') : '');
const num = (v) => (Number.isFinite(v) ? v : '?');
