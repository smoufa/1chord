import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { createObsidianApi } from '../server/obsidian.js';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), '1chord-vault-'));
  const vault = join(dir, 'Gitarre');
  await mkdir(join(vault, '.obsidian'), { recursive: true });
  const server = createServer(createApp({ api: createObsidianApi() }));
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

const piece = { composer: 'Tárrega', title: 'Lágrima', id: 'p1', notePath: 'Pieces/Tárrega - Lágrima/Tárrega - Lágrima.md' };

test('creates folder, media/ and the note from the built-in template, then reports it exists', async () => {
  const s = await setup();
  try {
    const res = await s.post({ ...piece, vaultPath: s.vault });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'created', notePath: piece.notePath });
    const note = await readFile(join(s.vault, piece.notePath), 'utf8');
    assert.match(note, /^composer: "Tárrega"$/m);
    assert.match(note, /^app_id: "p1"$/m);
    assert.match(note, /^## Tabs & Sheet Music$/m);
    assert.ok((await stat(join(s.vault, 'Pieces/Tárrega - Lágrima/media'))).isDirectory());

    await writeFile(join(s.vault, piece.notePath), 'my own notes');
    const again = await s.post({ ...piece, vaultPath: s.vault, id: 'other' });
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
    const res = await s.post({ composer: 'Bach', title: 'Prelude', id: 'p2', notePath: 'Pieces/Bach: Prelude/Bach: Prelude', vaultPath: s.vault });
    const { status, notePath } = await res.json();
    assert.equal(status, 'created');
    assert.equal(notePath, 'Pieces/Bach Prelude/Bach Prelude.md');
    assert.equal(await readFile(join(s.vault, notePath), 'utf8'), 'by Bach: Prelude (p2)');
  } finally {
    await s.close();
  }
});

test('refuses folders that are not vaults, unsafe paths and cross-site requests', async () => {
  const s = await setup();
  try {
    const notVault = await s.post({ ...piece, vaultPath: s.dir });
    assert.equal(notVault.status, 422);
    assert.deepEqual(await notVault.json(), { error: 'not-a-vault' });
    assert.equal((await s.post({ ...piece, vaultPath: join(s.dir, 'missing') })).status, 422);
    const relative = await s.post({ ...piece, vaultPath: 'relative/path' });
    assert.equal(relative.status, 400);
    assert.deepEqual(await relative.json(), { error: 'vault-path-not-absolute' });
    for (const notePath of ['../escape.md', 'Pieces/../../escape.md', '/etc/passwd', '']) {
      assert.equal((await s.post({ ...piece, notePath, vaultPath: s.vault })).status, 400, notePath);
    }
    await assert.rejects(stat(join(s.dir, 'escape.md')));
    assert.equal((await s.post({ ...piece, title: 7, vaultPath: s.vault })).status, 400);
    assert.equal((await s.post('{oops')).status, 400);
    assert.equal((await s.post({ ...piece, vaultPath: s.vault }, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await s.post({ ...piece, vaultPath: s.vault }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await s.post({ ...piece, vaultPath: s.vault }, { Origin: 'null' })).status, 403);
    await assert.rejects(stat(join(s.vault, piece.notePath)), 'nothing was written');
  } finally {
    await s.close();
  }
});

test('expands ~ in the vault path to the home folder', async () => {
  const s = await setup();
  const vault = await mkdtemp(join(homedir(), '.1chord-test-vault-'));
  try {
    await mkdir(join(vault, '.obsidian'));
    const res = await s.post({ ...piece, vaultPath: '~/' + vault.slice(homedir().length + 1) });
    assert.equal((await res.json()).status, 'created');
    assert.ok((await stat(join(vault, piece.notePath))).isFile());
  } finally {
    await rm(vault, { recursive: true, force: true });
    await s.close();
  }
});
