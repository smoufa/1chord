import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, compareShapes, hash, loadProject, notesFor, stamp, todo, usedKeys } from '../scripts/i18n.mjs';
import { messageShape, parseMessage } from '../js/i18n.js';

// A small in-memory project: same shape as loadProject() returns.
function project({ en, de = {}, lock = {}, code = '' } = {}) {
  return {
    root: '/nowhere',
    index: { default: 'en-GB', locales: { 'en-GB': {}, 'de-DE': {} } },
    locales: {
      'en-GB': en ?? {
        'a.hello': 'Hello {name}',
        '@a.hello': 'Greeting',
        '@a': 'Area a',
        'a.count': '{n, plural, one {# chord} other {# chords}}',
        'b.kind': '{q, select, major {major} minor {minor} other {}}',
      },
      'de-DE': de,
    },
    lock,
    files: [{ file: 'x.js', text: code || "t('a.hello'); t(`a.count`); tr(`b.${x}`);" }],
  };
}
const kinds = (items, locale = 'de-DE') => items.filter((i) => i.locale === locale).map((i) => `${i.kind}:${i.key}`).sort();
const shape = (m) => messageShape(parseMessage(m));

test('finds keys in calls and data-i18n attributes, with dynamic prefixes', () => {
  const { exact, prefixes } = usedKeys([
    { file: 'a.js', text: "t('x.one')\nt(\"x.two\", {})\ntEn(`x.three`)\ntr(`chordType.${q}.${id}.name`)\nconst t = type(); t.id; t('notakey')" },
    { file: 'b.html', text: '<b data-i18n="y.one"></b><i data-i18n-aria-label="y.two"></i> data-i18n="key"' },
  ]);
  assert.deepEqual([...exact.keys()].sort(), ['x.one', 'x.three', 'x.two', 'y.one', 'y.two']);
  assert.deepEqual([...prefixes.keys()], ['chordType.']);
  assert.equal(exact.get('x.two'), 'a.js:2');
});

test('notes: own note plus enclosing prefix notes', () => {
  const p = project();
  assert.deepEqual(notesFor(p.locales['en-GB'], 'a.hello'), ['Area a', 'Greeting']);
  assert.deepEqual(notesFor(p.locales['en-GB'], 'a.count'), ['Area a']);
});

test('reports missing, invalid, extra and code problems', () => {
  const items = analyse(project({
    de: { 'a.hello': 'Hallo {nom}', 'a.count': '{n, plural, one {# Akkord} other {# Akkorde}}', 'old.key': 'Alt' },
    code: "t('a.hello'); t('a.nope'); t(`a.count`); tr(`b.${x}`); tr(`zzz.${y}`);",
  }));
  assert.deepEqual(kinds(items), ['extra:old.key', 'invalid:a.hello', 'missing:b.kind', 'unstamped:a.count']);
  assert.match(items.find((i) => i.key === 'a.hello').message, /\{name\} is missing; \{nom\} is not in the English/);
  assert.deepEqual(kinds(items, 'en-GB'), ['undefined:a.nope', 'undefined:zzz.…']);
  assert.equal(items.find((i) => i.key === 'a.nope').level, 'error');
});

test('ICU structure must match the English', () => {
  const en = shape('{n, plural, =0 {none} one {# x} other {# xs}} {q, select, a {A} b {B} other {}}');
  const ok = compareShapes(en, shape('{n, plural, =0 {keine} one {# x} other {# xe}} {q, select, a {A} b {B} other {}}'), 'de-DE');
  assert.deepEqual(ok, { errors: [], warnings: [] });
  const r = compareShapes(en, shape('{n, plural, one {# x} few {# y} other {# xs}} {q, select, a {A} c {C} other {}}'), 'de-DE');
  assert.deepEqual(r.errors, ['{q, select} has options the English doesn\'t: c', '{n, plural}: few is not a category in de-DE (use one, other)']);
  assert.deepEqual(r.warnings, ['{q, select} has no b option (falls back to "other")', '{n, plural} has no =0 case like the English']);
  assert.deepEqual(compareShapes(shape('{n} items'), shape('{n, plural, other {# Dinge}}'), 'de-DE').errors, ['{n} must be a plain argument, not a plural']);
  // Polish needs more forms than English: a warning names them.
  assert.deepEqual(compareShapes(shape('{n, plural, one {#} other {#}}'), shape('{n, plural, one {#} other {#}}'), 'pl').warnings, ['{n, plural} has no few, many form']);
  // German ordinals have only "other": English one/two/few would be errors there.
  assert.deepEqual(compareShapes(shape('{f, selectordinal, =0 {open} one {#st} other {#th}}'), shape('{f, selectordinal, =0 {offen} other {#.}}'), 'de-DE'), { errors: [], warnings: [] });
});

test('a broken English message is an error in the source', () => {
  const items = analyse(project({ en: { 'a.bad': '{oops', '@a.gone': 'note without key' }, code: "t('a.bad')" }));
  assert.deepEqual(kinds(items, 'en-GB'), ['note:@a.gone', 'source:a.bad']);
});

test('stale: English changed after the translation was stamped; todo carries the old English', () => {
  const en = { 'a.hi': 'Hello there' };
  const p = project({ en, de: { 'a.hi': 'Hallo' }, lock: { 'de-DE': { 'a.hi': { en: 'Hello', hash: hash('Hallo') } } }, code: "t('a.hi')" });
  assert.deepEqual(kinds(analyse(p)), ['stale:a.hi']);
  const list = todo(p, 'de-DE');
  assert.equal(list.count, 1);
  assert.deepEqual(list.items[0], { key: 'a.hi', reason: 'stale', english: 'Hello there', previousEnglish: 'Hello', current: 'Hallo' });

  // Updating the translation makes it "unstamped"; stamping records the new English.
  p.locales['de-DE']['a.hi'] = 'Hallo zusammen';
  assert.deepEqual(kinds(analyse(p)), ['unstamped:a.hi']);
  const report = stamp(p, { write: false });
  assert.deepEqual(report['de-DE'], { stamped: 1, kept: 0, removed: 0 });
});

test('stamp skips broken translations, keeps stale ones unless told, drops removed keys', () => {
  const en = { 'a.one': 'One', 'a.two': 'Two {n}', 'a.three': 'Three!' };
  const lock = { 'de-DE': { 'a.three': { en: 'Three', hash: hash('Drei') }, 'a.gone': { en: 'x', hash: 'y' } } };
  const p = project({ en, de: { 'a.one': 'Eins', 'a.two': 'Zwei {m}', 'a.three': 'Drei' }, lock, code: "t('a.one') t('a.two') t('a.three')" });
  const r1 = stamp(structuredClone(p), { write: false });
  assert.deepEqual(r1['de-DE'], { stamped: 1, kept: 0, removed: 1 }, 'only a.one: a.two is invalid, a.three is stale');
  const r2 = stamp(p, { write: false, keep: ['a.three'] });
  assert.deepEqual(r2['de-DE'], { stamped: 1, kept: 1, removed: 1 });
});

test('the app: every key used in code exists, every locale is complete and valid', () => {
  const errors = analyse(loadProject()).filter((i) => i.level === 'error');
  assert.deepEqual(
    errors.map((i) => `${i.locale} ${i.key}: ${i.message}`),
    [],
    'run `npm run i18n:check` for details and `/translate` (or npm run i18n:todo) to fix translations',
  );
});
