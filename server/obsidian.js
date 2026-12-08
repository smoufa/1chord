// HTTP route that creates a piece's note in an Obsidian vault on this machine:
//   POST /api/obsidian/note  { vaultPath, notePath, composer, title, id }
//     vaultPath is absolute or starts with ~ (the home folder).
//     → 200 { status: "exists" | "created", notePath }   notePath as cleaned by normaliseNotePath
//     → 400 { error: "vault-path-not-absolute" | … } · 415 not JSON · 403 other origin · 422 { error: "not-a-vault" }
//
// Creates the note's folder, a media/ folder next to it and the note, filled from the vault's
// Templates/Piece.md (or the built-in copy in js/pieces.js). Never overwrites a note and only
// writes into a folder that has an .obsidian/ folder, i.e. a vault.

import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { PIECE_TEMPLATE, TEMPLATE_PATH, fillTemplate, normaliseNotePath } from '../js/pieces.js';

const MAX_BODY = 16 * 1024;
const MAX_FIELD = 500;

export function createObsidianApi() {
  const routes = {
    'POST /api/obsidian/note': async (req, res) => {
      // A JSON content type makes cross-site requests need a CORS preflight, which this server never grants.
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'Send JSON' });
      if (req.headers.origin && originHost(req.headers.origin) !== req.headers.host) return json(res, 403, { error: 'Forbidden' });

      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        return json(res, 400, { error: err.message === 'too large' ? 'Request too large' : 'Invalid JSON' });
      }
      const { composer = '', title = '', id = '' } = body || {};
      const vaultPath = expandHome(body?.vaultPath);
      if (!vaultPath || !isAbsolute(vaultPath)) return json(res, 400, { error: 'vault-path-not-absolute' });
      if (![composer, title, id].every((v) => typeof v === 'string' && v.length <= MAX_FIELD)) return json(res, 400, { error: 'Invalid piece' });
      const notePath = normaliseNotePath(body.notePath);
      if (!notePath) return json(res, 400, { error: 'Invalid notePath' });

      const vault = await realpath(vaultPath).catch(() => null);
      if (!vault || !(await isDir(join(vault, '.obsidian')))) return json(res, 422, { error: 'not-a-vault' });
      const file = join(vault, ...notePath.split('/'));
      if (!file.startsWith(vault + sep)) return json(res, 400, { error: 'Invalid notePath' });

      if (await exists(file)) return json(res, 200, { status: 'exists', notePath });
      const folder = dirname(file);
      await mkdir(join(folder, 'media'), { recursive: true });
      const template = await readFile(join(vault, ...TEMPLATE_PATH.split('/')), 'utf8').catch(() => PIECE_TEMPLATE);
      try {
        await writeFile(file, fillTemplate(template, { composer, title, id }), { flag: 'wx' });
      } catch (err) {
        if (err.code === 'EEXIST') return json(res, 200, { status: 'exists', notePath });
        throw err;
      }
      json(res, 200, { status: 'created', notePath });
    },
  };

  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return json(res, 404, { error: 'Not found' });
    await route(req, res, url);
  };
}

/** "~" and "~/…" → the home folder; other values unchanged. Null if not a string. */
function expandHome(path) {
  if (typeof path !== 'string') return null;
  const p = path.trim();
  if (p === '~') return homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
  return p;
}

function originHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

async function isDir(path) {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
}

async function exists(path) {
  return (await stat(path).catch(() => null)) !== null;
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
