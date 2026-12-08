// Serves the app's static files. Only index.html, css/, js/ and locales/ are reachable,
// so .env, .git, server code and tests can never be downloaded.

import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const PUBLIC_DIRS = ['css', 'js', 'locales'];

/** Map a URL path to a file inside `root`, or null if it isn't public. */
export function resolvePublicPath(root, urlPath) {
  let path;
  try {
    path = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (path === '/' || path === '/index.html') return join(root, 'index.html');
  const rel = normalize(path).replace(/^[/\\]+/, '');
  const [dir] = rel.split(/[/\\]/);
  if (!PUBLIC_DIRS.includes(dir) || rel.split(/[/\\]/).some((p) => p.startsWith('.'))) return null;
  const full = join(root, rel);
  if (!full.startsWith(join(root, dir) + sep)) return null;
  return full;
}

export async function serveStatic(root, req, res) {
  const file = resolvePublicPath(root, req.url);
  if (!file) return notFound(res);
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      // Never cache: edits always show up on a normal reload.
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    notFound(res);
  }
}

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('Not found');
}
