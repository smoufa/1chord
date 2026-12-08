import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { resolvePublicPath } from '../server/static.js';

const root = '/app';

test('only index.html, css/, js/ and locales/ are public', () => {
  assert.equal(resolvePublicPath(root, '/'), join(root, 'index.html'));
  assert.equal(resolvePublicPath(root, '/js/app.js?x=1'), join(root, 'js/app.js'));
  assert.equal(resolvePublicPath(root, '/css/style.css'), join(root, 'css/style.css'));
  assert.equal(resolvePublicPath(root, '/locales/de-DE.json'), join(root, 'locales/de-DE.json'));
  for (const bad of ['/.env', '/server/index.js', '/package.json', '/js/../.env', '/js/%2e%2e/.env', '/.git/config', '/js/.hidden', '/tests/engine.test.js', '/i18n/lock.json', '/scripts/i18n.mjs', '/%E0%A4%A']) {
    assert.equal(resolvePublicPath(root, bad), null, bad);
  }
});

test('serves the app with no-store and hides private files', async () => {
  const server = createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(await page.text(), /<h1>1Chord<\/h1>/);
    const js = await fetch(base + '/js/theory.js');
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(base + '/.env')).status, 404);
    assert.equal((await fetch(base + '/server/index.js')).status, 404);
    assert.equal((await fetch(base + '/api/nothing')).status, 404);
  } finally {
    server.close();
  }
});
