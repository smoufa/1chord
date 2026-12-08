import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { createObsidianApi, obsidianConfigPath } from '../server/obsidian.js';

/** A temp folder with a vault "Gitarre", a plain folder "NotAVault", and an obsidian.json listing both. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), '1chord-vault-'));
  const vault = join(dir, 'Gitarre');
  await mkdir(join(vault, '.obsidian'), { recursive: true });
  await mkdir(join(dir, 'NotAVault'));
  const configPath = join(dir, 'obsidian.json');
  await writeFile(configPath, JSON.stringify({
    vaults: { a1: { path: vault, ts: 1, open: true }, b2: { path: join(dir, 'NotAVault'), ts: 2 } },
  }));
  const server = createServer(createApp({ api: createObsidianApi({ configPath }) }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) =>
    fetch(base + '/api/obsidian/note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { dir, vault, post, close: async () => { server.close(); await rm(dir, { recursive: true, force: true }); } };
}

const piece = { vault: 'Gitarre', composer: 'Tárrega', title: 'Lágrima', id: 'p1', notePath: 'Pieces/Tárrega - Lágrima/Tárrega - Lágrima.md' };

test('finds the vault by name and creates folder, media/ and the note, then reports it exists', async () => {
  const s = await setup();
  try {
    const res = await s.post(piece);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'created', notePath: piece.notePath });
    const note = await readFile(join(s.vault, piece.notePath), 'utf8');
    assert.match(note, /^composer: "Tárrega"$/m);
    assert.match(note, /^app_id: "p1"$/m);
    assert.match(note, /^## Tabs & Sheet Music$/m);
    assert.ok((await stat(join(s.vault, 'Pieces/Tárrega - Lágrima/media'))).isDirectory());

    await writeFile(join(s.vault, piece.notePath), 'my own notes');
    const again = await s.post({ ...piece, id: 'other' });
    assert.deepEqual(await again.json(), { status: 'exists', notePath: piece.notePath });
    assert.equal(await readFile(join(s.vault, piece.notePath), 'utf8'), 'my own notes', 'never overwrites');
  } finally {
    await s.close();
  }
});

test("uses the vault's Templates/Piece.md when it has one, and cleans the path", async () => {
  const s = await setup();
  try {
    await mkdir(join(s.vault, 'Templates'));
    await writeFile(join(s.vault, 'Templates/Piece.md'), 'by {{composer}}: {{title}} ({{app_id}})');
    const res = await s.post({ ...piece, composer: 'Bach', title: 'Prelude', id: 'p2', notePath: 'Pieces/Bach: Prelude/Bach: Prelude' });
    const { status, notePath } = await res.json();
    assert.equal(status, 'created');
    assert.equal(notePath, 'Pieces/Bach Prelude/Bach Prelude.md');
    assert.equal(await readFile(join(s.vault, notePath), 'utf8'), 'by Bach: Prelude (p2)');
  } finally {
    await s.close();
  }
});

test('only writes into vaults Obsidian knows; never takes a folder path from the request', async () => {
  const s = await setup();
  try {
    for (const vault of ['Unknown', 'NotAVault', s.vault, '~/Gitarre', '../Gitarre']) {
      const res = await s.post({ ...piece, vault });
      assert.equal(res.status, 422, vault);
      assert.deepEqual(await res.json(), { error: 'vault-not-found' });
    }
    await assert.rejects(stat(join(s.vault, piece.notePath)), 'nothing was written');
  } finally {
    await s.close();
  }
});

test('refuses unsafe note paths, bad input and cross-site requests', async () => {
  const s = await setup();
  try {
    for (const notePath of ['../escape.md', 'Pieces/../../escape.md', '/etc/passwd', '']) {
      assert.equal((await s.post({ ...piece, notePath })).status, 400, notePath);
    }
    await assert.rejects(stat(join(s.dir, 'escape.md')));
    assert.equal((await s.post({ ...piece, vault: '' })).status, 400);
    assert.equal((await s.post({ ...piece, title: 7 })).status, 400);
    assert.equal((await s.post('{oops')).status, 400);
    assert.equal((await s.post(piece, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await s.post(piece, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await s.post(piece, { Origin: 'null' })).status, 403);
    await assert.rejects(stat(join(s.vault, piece.notePath)), 'nothing was written');
  } finally {
    await s.close();
  }
});

test("Obsidian's config file is where Obsidian keeps it on each platform", () => {
  assert.equal(obsidianConfigPath({ XDG_CONFIG_HOME: '/x' }, 'linux'), join('/x', 'obsidian/obsidian.json'));
  assert.match(obsidianConfigPath({}, 'linux'), /\.config[/\\]obsidian[/\\]obsidian\.json$/);
  assert.match(obsidianConfigPath({}, 'darwin'), /Library[/\\]Application Support[/\\]obsidian[/\\]obsidian\.json$/);
  assert.equal(obsidianConfigPath({ APPDATA: 'C:/Users/me/AppData/Roaming' }, 'win32'), join('C:/Users/me/AppData/Roaming', 'obsidian/obsidian.json'));
});
