// 1Chord local server: serves the app, the assistant API and the Obsidian note API.
// Start with `npm start` (reads .env if present). Listens on localhost only.

import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './static.js';
import { createAssistantApi } from './assistant.js';
import { createObsidianApi } from './obsidian.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Build the request handler. `api` handles /api/* routes (injected so tests can swap it). */
export function createApp({ api } = {}) {
  return async (req, res) => {
    try {
      if (req.url.startsWith('/api/')) {
        if (api) return await api(req, res);
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Not found' }));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }
      await serveStatic(ROOT, req, res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal error');
    }
  };
}

export async function start({ port = Number(process.env.PORT) || 5173, host = process.env.HOST || '127.0.0.1' } = {}) {
  const obsidian = createObsidianApi();
  const assistant = createAssistantApi(process.env);
  const api = (req, res) => (req.url.startsWith('/api/obsidian/') ? obsidian : assistant)(req, res);
  const server = createServer(createApp({ api }));
  await new Promise((resolve) => server.listen(port, host, resolve));
  console.log(`1Chord running on http://localhost:${port}`);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) start();
