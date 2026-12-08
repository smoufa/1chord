// Pieces (songs, classical works, studies…) and their notes in an Obsidian vault.
// Pure functions, shared by the browser (Pieces tab in app.js) and the server (server/obsidian.js).
//
// Each piece has a note at Pieces/<Composer> - <Title>/<Composer> - <Title>.md, with a media/ folder
// next to it for PDFs, images, videos and audio. The vault's own "New piece" command (Templater
// script in the vault's Templates folder) follows the same naming and cleaning rules.

export const DEFAULT_VAULT_NAME = 'Gitarre';
export const PIECES_FOLDER = 'Pieces';
/** Where the vault keeps the note template. The server uses it if it exists, else PIECE_TEMPLATE. */
export const TEMPLATE_PATH = 'Templates/Piece.md';

/** Same text as Templates/Piece.md in the vault. {{composer}}, {{title}} and {{app_id}} are filled in. */
export const PIECE_TEMPLATE = `---
composer: "{{composer}}"
title: "{{title}}"
status: wishlist
tuning: standard
capo: 0
app_id: "{{app_id}}"
cssclasses:
  - piece
---

## Tabs & Sheet Music

## Videos

## Links

## Notes

`;

/**
 * A file or folder name that works on Windows, macOS and Linux and in Obsidian links:
 * drops < > : " / \ | ? * and control characters (Windows/macOS), # ^ [ ] (break Obsidian links),
 * trailing dots and spaces (Windows), and suffixes reserved device names (CON, NUL, COM1…).
 */
export function cleanFileName(name) {
  let n = String(name ?? '')
    .normalize('NFC')
    .replace(/[\x00-\x1f<>:"/\\|?*#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n += '_';
  return n;
}

/** "<Composer> - <Title>", cleaned; just the title when there is no composer. */
export function pieceName({ composer = '', title = '' }) {
  const c = String(composer).trim();
  const t = String(title).trim();
  return cleanFileName(c ? `${c} - ${t}` : t);
}

/** Vault-relative path of a piece's note by the naming convention. */
export function defaultNotePath(piece) {
  const name = pieceName(piece) || 'Untitled';
  return `${PIECES_FOLDER}/${name}/${name}.md`;
}

/**
 * A safe vault-relative note path: forward slashes, no empty, "." or ".." parts, no absolute path,
 * each part cleaned, ending in .md. Null if nothing usable is left.
 */
export function normaliseNotePath(path) {
  if (typeof path !== 'string') return null;
  const raw = path.replace(/\\/g, '/').trim();
  if (!raw || raw.startsWith('/') || /^[a-z]:/i.test(raw)) return null;
  const parts = raw.split('/');
  if (parts.some((p) => p === '..' || p === '.')) return null;
  const clean = parts.map((p) => cleanFileName(p));
  if (clean.some((p) => !p)) return null;
  const last = clean.length - 1;
  if (!/\.md$/i.test(clean[last])) clean[last] += '.md';
  return clean.join('/');
}

/** Fill the note template. Values go into double-quoted YAML strings, so \ and " are escaped. */
export function fillTemplate(template, { composer = '', title = '', id = '' }) {
  const yaml = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ');
  const values = { composer: yaml(composer), title: yaml(title), app_id: yaml(id) };
  return template.replace(/\{\{\s*(composer|title|app_id)\s*\}\}/g, (_, key) => values[key]);
}

// Obsidian URIs (https://help.obsidian.md/Extending+Obsidian/Obsidian+URI). Values are percent-encoded
// with encodeURIComponent: Obsidian reads "+" literally, so URLSearchParams' form encoding won't do.
const withoutMd = (path) => path.replace(/\.md$/i, '');
const query = (params) =>
  Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');

/** obsidian://open?vault=…&file=… for an existing note. */
export function obsidianOpenUri(vault, notePath) {
  return `obsidian://open?${query({ vault, file: withoutMd(notePath) })}`;
}

/** obsidian://new?vault=…&file=…&content=…: Obsidian creates the note with this text and opens it. */
export function obsidianNewUri(vault, notePath, content) {
  return `obsidian://new?${query({ vault, file: withoutMd(notePath), content })}`;
}
