import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator, formatMessage, matchLocale, messageShape, parseMessage } from '../js/i18n.js';

test('formats plain text and arguments', () => {
  assert.equal(formatMessage('Strum'), 'Strum');
  assert.equal(formatMessage('Compare with {chord}', { chord: 'C' }), 'Compare with C');
  assert.equal(formatMessage('{a} and {b} and {a}', { a: 1, b: 'x' }), '1 and x and 1');
  assert.equal(formatMessage('Hi {name}', {}), 'Hi {name}', 'missing params stay visible');
  assert.equal(formatMessage('{n} bpm', { n: 1200 }, 'de-DE'), '1.200 bpm', 'numbers use the locale');
});

test('plural with #, =N and the locale’s rules', () => {
  const msg = '{count, plural, =0 {No voicings} one {# voicing} other {# voicings}}';
  assert.equal(formatMessage(msg, { count: 0 }), 'No voicings');
  assert.equal(formatMessage(msg, { count: 1 }), '1 voicing');
  assert.equal(formatMessage(msg, { count: 12 }), '12 voicings');
  // Polish has "few": falls back to other when the message doesn't have it.
  assert.equal(formatMessage('{n, plural, one {a} few {b} other {c}}', { n: 3 }, 'pl'), 'b');
  assert.equal(formatMessage('{n, plural, one {a} other {c}}', { n: 3 }, 'pl'), 'c');
});

test('selectordinal and select, nested', () => {
  const pos = '{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}} fret';
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map((n) => formatMessage(pos, { n })), [
    '1st fret', '2nd fret', '3rd fret', '4th fret', '11th fret', '12th fret', '13th fret', '21st fret', '22nd fret',
  ]);
  const key = '{root}-{quality, select, major {Dur} minor {Moll} other {?}}';
  assert.equal(formatMessage(key, { root: 'C', quality: 'major' }), 'C-Dur');
  assert.equal(formatMessage(key, { root: 'A', quality: 'minor' }), 'A-Moll');
  assert.equal(formatMessage(key, { root: 'A', quality: 'x' }), 'A-?');
  const nested = '{q, select, major {{n, plural, one {# major} other {# majors}}} other {{n} other}}';
  assert.equal(formatMessage(nested, { q: 'major', n: 2 }), '2 majors');
  assert.equal(formatMessage(nested, { q: 'minor', n: 2 }), '2 other');
});

test('apostrophes: plain text unless they quote syntax', () => {
  assert.equal(formatMessage("It's the app's engine"), "It's the app's engine");
  assert.equal(formatMessage("’50s doo-wop"), '’50s doo-wop');
  assert.equal(formatMessage("Use '{braces}' and ''quotes''"), "Use {braces} and 'quotes'");
  assert.equal(formatMessage("{n, plural, other {'#' is # }}", { n: 3 }), '# is 3 ');
  assert.equal(formatMessage('# outside plural'), '# outside plural');
});

test('rejects malformed messages with a useful error', () => {
  for (const bad of ['{', 'a }', '{n, plural, one {x}}', '{n, number}', '{n, select, a {x} a {y} other {z}}', '{1x}', '{n, plural, one {x} other {y}']) {
    assert.throws(() => parseMessage(bad), SyntaxError, bad);
  }
});

test('message shape lists arguments and branches', () => {
  const shape = messageShape(parseMessage('{name}: {n, plural, one {#} other {# {kind, select, a {A} other {B}}}}'));
  assert.deepEqual(shape.args, { name: 'arg', n: 'plural', kind: 'select' });
  assert.deepEqual(shape.plurals, { n: ['one', 'other'] });
  assert.deepEqual(shape.selects, { kind: ['a', 'other'] });
});

test('translator falls back to English, then to the key, and reports misses once', () => {
  const missing = [];
  const t = createTranslator('de-DE', { hi: 'Hallo {name}', broken: '{oops' }, {
    fallback: { hi: 'Hello {name}', bye: 'Bye' },
    onMissing: (k) => missing.push(k),
  });
  assert.equal(t('hi', { name: 'Ana' }), 'Hallo Ana');
  assert.equal(t('bye'), 'Bye');
  assert.equal(t('bye'), 'Bye');
  assert.equal(t('nope'), 'nope');
  assert.deepEqual(missing, ['bye', 'nope']);
  assert.equal(t.locale, 'de-DE');
  assert.ok(t.has('bye') && !t.has('nope'));
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(t('broken'), '{oops', 'a broken translation shows raw instead of throwing');
  } finally {
    console.warn = warn;
  }
});

test('locale matching: exact, then same language, then default', () => {
  const supported = ['en-GB', 'de-DE'];
  assert.equal(matchLocale(['de-DE'], supported), 'de-DE');
  assert.equal(matchLocale(['de-at', 'en-US'], supported), 'de-DE');
  assert.equal(matchLocale(['en-US', 'de-DE'], supported), 'en-GB');
  assert.equal(matchLocale(['fr-FR', 'de'], supported), 'de-DE');
  assert.equal(matchLocale([null, '', 'fr'], supported), 'en-GB');
  assert.equal(matchLocale('de_CH', supported), 'de-DE');
});
