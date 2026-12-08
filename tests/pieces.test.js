import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PIECE_TEMPLATE, cleanFileName, defaultNotePath, fillTemplate, normaliseNotePath, obsidianNewUri, obsidianOpenUri, pieceName,
} from '../js/pieces.js';

test('file names drop characters Windows, macOS and Obsidian links reject', () => {
  assert.equal(cleanFileName('AC/DC'), 'AC DC');
  assert.equal(cleanFileName('Sonata K. 322/L. 483'), 'Sonata K. 322 L. 483');
  assert.equal(cleanFileName('Suite No. 1: Prélude'), 'Suite No. 1 Prélude');
  assert.equal(cleanFileName('What? <Why> "How" * | \\ #1 ^x [y]'), "What Why How 1 x y");
  assert.equal(cleanFileName('  Etude\tin   E  '), 'Etude in E');
  assert.equal(cleanFileName('Ends with dots...'), 'Ends with dots');
  assert.equal(cleanFileName('CON'), 'CON_');
  assert.equal(cleanFileName('nul.txt'), 'nul.txt_');
  assert.equal(cleanFileName('Concerto'), 'Concerto');
  assert.equal(cleanFileName('Lágrima'), 'Lágrima');
  assert.equal(cleanFileName('La\u0301grima'), 'Lágrima', 'decomposed accents are composed (NFC)');
});

test('default note path follows Pieces/<Composer> - <Title>/<Composer> - <Title>.md', () => {
  assert.equal(pieceName({ composer: 'Queen', title: 'Love of My Life' }), 'Queen - Love of My Life');
  assert.equal(
    defaultNotePath({ composer: 'J. S. Bach', title: 'Bourrée in E minor, BWV 996' }),
    'Pieces/J. S. Bach - Bourrée in E minor, BWV 996/J. S. Bach - Bourrée in E minor, BWV 996.md',
  );
  assert.equal(defaultNotePath({ composer: '', title: 'Greensleeves' }), 'Pieces/Greensleeves/Greensleeves.md');
  assert.equal(defaultNotePath({ composer: 'Tárrega', title: 'Recuerdos?' }), 'Pieces/Tárrega - Recuerdos/Tárrega - Recuerdos.md');
  assert.equal(defaultNotePath({}), 'Pieces/Untitled/Untitled.md');
});

test('note paths stay inside the vault', () => {
  assert.equal(normaliseNotePath('Pieces/A - B/A - B.md'), 'Pieces/A - B/A - B.md');
  assert.equal(normaliseNotePath('Pieces\\A - B\\A - B'), 'Pieces/A - B/A - B.md', 'backslashes and missing .md');
  assert.equal(normaliseNotePath('Pieces/A: B/A: B.md'), 'Pieces/A B/A B.md');
  for (const bad of ['', '   ', '/etc/passwd', 'C:/x.md', '../x.md', 'Pieces/../../x.md', 'Pieces/./x.md', 'Pieces//x.md', 'a/?/b.md', null, 42]) {
    assert.equal(normaliseNotePath(bad), null, String(bad));
  }
});

test('template is filled with YAML-safe values', () => {
  const note = fillTemplate(PIECE_TEMPLATE, { composer: 'Guns N\' Roses', title: 'Sweet "Child" \\ Mine', id: 'abc123' });
  assert.match(note, /^composer: "Guns N' Roses"$/m);
  assert.match(note, /^title: "Sweet \\"Child\\" \\\\ Mine"$/m);
  assert.match(note, /^app_id: "abc123"$/m);
  assert.match(note, /^status: wishlist$/m);
  for (const h of ['Tabs & Sheet Music', 'Videos', 'Links', 'Notes']) assert.match(note, new RegExp(`^## ${h}$`, 'm'));
  assert.doesNotMatch(note, /\{\{/);
});

test('Obsidian URIs percent-encode vault and path, without .md', () => {
  assert.equal(
    obsidianOpenUri('Gitarre', 'Pieces/Simon & Garfunkel - 50+ Ways/Simon & Garfunkel - 50+ Ways.md'),
    'obsidian://open?vault=Gitarre&file=Pieces%2FSimon%20%26%20Garfunkel%20-%2050%2B%20Ways%2FSimon%20%26%20Garfunkel%20-%2050%2B%20Ways',
  );
  const uri = new URL(obsidianNewUri('My Vault', 'Pieces/A/A.md', 'x: "1"\n## Notes'));
  assert.equal(uri.protocol, 'obsidian:');
  assert.equal(decodeURIComponent(uri.search.match(/vault=([^&]*)/)[1]), 'My Vault');
  assert.equal(decodeURIComponent(uri.search.match(/file=([^&]*)/)[1]), 'Pieces/A/A');
  assert.equal(decodeURIComponent(uri.search.match(/content=([^&]*)/)[1]), 'x: "1"\n## Notes');
});

