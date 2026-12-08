// HTTP route that creates a piece's note in an Obsidian vault on this machine:
//   POST /api/obsidian/note  { vault, notePath, composer, title, id }
//     vault is a vault *name*. The folder comes from Obsidian's own list of vaults (obsidian.json),
//     so the browser can never choose where files are written.
//     → 200 { status: "exists" | "created", notePath }   notePath as cleaned by normaliseNotePath
//     → 422 { error: "vault-not-found" } · 400 bad request · 415 not JSON · 403 other origin
//
// Creates the note's folder, a media/ folder next to it and the note, filled from the vault's
// Templates/Piece.md (or the built-in copy in js/pieces.js). Never overwrites a note.

import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { PIECE_TEMPLATE, TEMPLATE_PATH, fillTemplate, normaliseNotePath } from '../js/pieces.js';

const MAX_BODY = 16 * 1024;
const MAX_FIELD = 500;

/** Where Obsidian keeps its list of vaults on this platform. */
export function obsidianConfigPath(env = process.env, platform = process.platform) {
  if (platform === 'darwin') return join(homedir(), 'Library/Application Support/obsidian/obsidian.json');
  if (platform === 'win32') return join(env.APPDATA || join(homedir(), 'AppData/Roaming'), 'obsidian/obsidian.json');
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'obsidian/obsidian.json');
}

/** Folder of the vault called `name` (Obsidian names a vault after its folder), or null. */
export async function findVault(name, configPath) {
  let config;
  try {
    config = JSON.parse(await readFile(configPath, 'utf8'));
  } catch {
    return null;
  }
  const match = Object.values(config?.vaults || {}).find((v) => typeof v?.path === 'string' && basename(v.path) === name);
  return match && (await isDir(join(match.path, '.obsidian'))) ? match.path : null;
}

export function createObsidianApi({ configPath = obsidianConfigPath() } = {}) {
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
      const { vault: name, composer = '', title = '', id = '' } = body || {};
      if (typeof name !== 'string' || !name || name.length > MAX_FIELD) return json(res, 400, { error: 'Invalid vault' });
      if (![composer, title, id].every((v) => typeof v === 'string' && v.length <= MAX_FIELD)) return json(res, 400, { error: 'Invalid piece' });
      const notePath = normaliseNotePath(body.notePath);
      if (!notePath) return json(res, 400, { error: 'Invalid notePath' });

      const vault = await findVault(name, configPath);
      if (!vault) return json(res, 422, { error: 'vault-not-found' });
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
