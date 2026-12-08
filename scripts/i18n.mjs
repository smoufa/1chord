#!/usr/bin/env node
// Translation tooling. No network, no dependencies. See README "Translations" and the /translate skill.
//
//   node scripts/i18n.mjs check [--strict]          problems in locales/*.json and keys used in code
//   node scripts/i18n.mjs todo  [--locale de-DE]    what needs translating, as JSON (for Claude or a person)
//   node scripts/i18n.mjs stamp [--locale de-DE] [--keep key]…
//                                                   record which English each translation was made from;
//                                                   rewrites locale files in en-GB key order
//
// en-GB.json is the source. "@key" entries are notes for translators; "@prefix" notes apply to every
// key under that prefix. i18n/lock.json remembers, per translated key, the English text it was
// translated from, so `check` can say which translations are stale after the English changes.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_LOCALE, isNoteKey, messageShape, parseMessage } from '../js/i18n.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = DEFAULT_LOCALE;
// Where translation keys are used. Calls look like t('area.name'), tEn('area.name') or tr(`prefix.${id}`),
// and HTML attributes like data-i18n="area.name" / data-i18n-title="area.name". Keys always contain a dot.
const CODE_DIRS = ['js', 'server'];
const CODE_FILES = ['index.html'];

// ------------------------------------------------------------------ loading

export function loadProject(root = ROOT) {
  const readJson = (p, fallback) => (existsSync(join(root, p)) ? JSON.parse(readFileSync(join(root, p), 'utf8')) : fallback);
  const index = readJson('locales/index.json');
  const locales = {};
  for (const tag of Object.keys(index.locales)) locales[tag] = readJson(`locales/${tag}.json`, {});
  const files = [...CODE_FILES.filter((f) => existsSync(join(root, f))), ...CODE_DIRS.flatMap((d) => walk(root, d))].map((f) => ({
    file: f,
    text: readFileSync(join(root, f), 'utf8'),
  }));
  return { root, index, locales, lock: readJson('i18n/lock.json', {}), files };
}

function walk(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) return walk(root, rel);
    return /\.(m?js|html)$/.test(name) ? [rel] : [];
  });
}

// ------------------------------------------------------------------ analysis

export const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const messageKeys = (messages) => Object.keys(messages).filter((k) => !isNoteKey(k));

const KEY = String.raw`[a-z][\w-]*(?:\.[\w-]+)+`;
// t('a.b') · t("a.b") · t(`a.b`) → exact key;  t(`a.${x}.name`) → prefix "a."
const CALL_RE = new RegExp(String.raw`\b(?:t|tEn|tr)\(\s*(?:'(${KEY})'|"(${KEY})"|\x60(${KEY})\x60|\x60([a-z][\w.-]*\.)\$\{)`, 'g');
const ATTR_RE = new RegExp(String.raw`data-i18n(?:-[a-z-]+)?=["'](${KEY})["']`, 'g');

/** Keys referenced in code: exact keys and dynamic prefixes (from template literals). */
export function usedKeys(files) {
  const exact = new Map(); // key → "file:line"
  const prefixes = new Map();
  const add = (map, key, file, text, index) => {
    if (!map.has(key)) map.set(key, `${file}:${text.slice(0, index).split('\n').length}`);
  };
  for (const { file, text } of files) {
    for (const m of text.matchAll(CALL_RE)) {
      if (m[4]) add(prefixes, m[4], file, text, m.index);
      else add(exact, m[1] ?? m[2] ?? m[3], file, text, m.index);
    }
    for (const m of text.matchAll(ATTR_RE)) add(exact, m[1], file, text, m.index);
  }
  return { exact, prefixes };
}

/** Notes for a key: its own "@key" plus "@prefix" notes for each enclosing prefix, outermost first. */
export function notesFor(source, key) {
  const parts = key.split('.');
  const notes = [];
  for (let i = 1; i <= parts.length; i++) {
    const note = source[`@${parts.slice(0, i).join('.')}`];
    if (typeof note === 'string') notes.push(note);
  }
  return notes;
}

function shapeOf(message) {
  try {
    return { shape: messageShape(parseMessage(message)) };
  } catch (err) {
    return { error: err.message };
  }
}

/** Plural categories a locale uses, for cardinal (plural) and ordinal (selectordinal) messages. */
function categories(locale, type) {
  return new Intl.PluralRules(locale, { type: type === 'selectordinal' ? 'ordinal' : 'cardinal' }).resolvedOptions().pluralCategories;
}

/**
 * Compare a translation's ICU structure with the English one.
 * Returns { errors: [...], warnings: [...] } as plain sentences.
 */
export function compareShapes(en, tr, locale) {
  const errors = [];
  const warnings = [];
  for (const [name, kind] of Object.entries(en.args)) {
    if (!(name in tr.args)) errors.push(`{${name}} is missing`);
    else if (tr.args[name] !== kind) errors.push(`{${name}} must be ${kind === 'arg' ? 'a plain argument' : `a ${kind}`}, not ${tr.args[name] === 'arg' ? 'a plain argument' : `a ${tr.args[name]}`}`);
  }
  for (const name of Object.keys(tr.args)) if (!(name in en.args)) errors.push(`{${name}} is not in the English (it would show as "{${name}}")`);
  for (const [name, keys] of Object.entries(tr.selects)) {
    const known = en.selects[name] || [];
    const extra = keys.filter((k) => !known.includes(k));
    if (extra.length) errors.push(`{${name}, select} has options the English doesn't: ${extra.join(', ')}`);
    const missing = known.filter((k) => !keys.includes(k));
    if (missing.length) warnings.push(`{${name}, select} has no ${missing.join(', ')} option (falls back to "other")`);
  }
  for (const [name, keys] of Object.entries(tr.plurals)) {
    const kind = tr.args[name];
    const valid = categories(locale, kind);
    const bad = keys.filter((k) => !k.startsWith('=') && !valid.includes(k));
    if (bad.length) errors.push(`{${name}, ${kind}}: ${bad.join(', ')} ${bad.length > 1 ? 'are not categories' : 'is not a category'} in ${locale} (use ${valid.join(', ')})`);
    const missing = valid.filter((k) => k !== 'other' && !keys.includes(k));
    if (missing.length) warnings.push(`{${name}, ${kind}} has no ${missing.join(', ')} form`);
    const exact = (en.plurals[name] || []).filter((k) => k.startsWith('=') && !keys.includes(k));
    if (exact.length) warnings.push(`{${name}, ${kind}} has no ${exact.join(', ')} case like the English`);
  }
  return { errors, warnings };
}

/**
 * Everything wrong or pending, per locale. Items: { level: 'error' | 'warning', locale, key, kind, message }.
 * todo kinds (what a translator must do): missing, invalid, stale, extra. Others are about code or the source.
 */
export function analyse(project) {
  const { index, locales, lock, files } = project;
  const source = locales[SOURCE];
  const items = [];
  const push = (level, locale, key, kind, message, extra = {}) => items.push({ level, locale, key, kind, message, ...extra });

  // The English source: valid messages, notes that point somewhere, plural categories that exist.
  const shapes = {};
  for (const key of messageKeys(source)) {
    if (typeof source[key] !== 'string') {
      push('error', SOURCE, key, 'source', 'must be a string');
      continue;
    }
    const r = shapeOf(source[key]);
    if (r.error) push('error', SOURCE, key, 'source', r.error);
    else {
      shapes[key] = r.shape;
      for (const e of compareShapes(r.shape, r.shape, SOURCE).errors) push('error', SOURCE, key, 'source', e);
    }
  }
  const keys = messageKeys(source);
  for (const note of Object.keys(source).filter(isNoteKey)) {
    const target = note.slice(1);
    if (!(target in source) && !keys.some((k) => k.startsWith(`${target}.`))) push('warning', SOURCE, note, 'note', 'note for a key that does not exist');
  }

  // Code ↔ keys.
  const used = usedKeys(files);
  for (const [key, where] of used.exact) {
    if (!(key in source)) push('error', SOURCE, key, 'undefined', `used in ${where} but not defined in ${SOURCE}.json`);
  }
  for (const [prefix, where] of used.prefixes) {
    if (!keys.some((k) => k.startsWith(prefix))) push('warning', SOURCE, `${prefix}…`, 'undefined', `dynamic key used in ${where} matches no key`);
  }
  const prefixList = [...used.prefixes.keys()];
  for (const key of keys) {
    if (!used.exact.has(key) && !prefixList.some((p) => key.startsWith(p))) push('warning', SOURCE, key, 'unused', 'not used in the code');
  }

  // Translations.
  for (const locale of Object.keys(index.locales)) {
    if (locale === SOURCE) continue;
    const messages = locales[locale] || {};
    const locks = lock[locale] || {};
    for (const key of keys) {
      const text = messages[key];
      if (typeof text !== 'string' || !text.trim()) {
        push('error', locale, key, 'missing', 'not translated');
        continue;
      }
      if (!shapes[key]) continue; // the English itself is broken: reported above
      const r = shapeOf(text);
      if (r.error) {
        push('error', locale, key, 'invalid', r.error);
        continue;
      }
      const cmp = compareShapes(shapes[key], r.shape, locale);
      if (cmp.errors.length) {
        push('error', locale, key, 'invalid', cmp.errors.join('; '));
        continue;
      }
      for (const w of cmp.warnings) push('warning', locale, key, 'shape', w);
      const stamp = locks[key];
      if (!stamp) push('warning', locale, key, 'unstamped', 'translated but not stamped yet (run i18n:stamp)');
      else if (stamp.en !== source[key] && stamp.hash === hash(text)) {
        push('warning', locale, key, 'stale', 'the English changed since this was translated', { previousEnglish: stamp.en });
      } else if (stamp.hash !== hash(text)) push('warning', locale, key, 'unstamped', 'translation changed since it was stamped (run i18n:stamp)');
    }
    for (const key of messageKeys(messages)) {
      if (!(key in source)) push('warning', locale, key, 'extra', `not in ${SOURCE}.json: remove it`);
    }
  }
  return items;
}

/** What a translator has to do for one locale, with everything needed to do it. */
export function todo(project, locale) {
  const source = project.locales[SOURCE];
  const messages = project.locales[locale] || {};
  const items = analyse(project)
    .filter((i) => i.locale === locale && ['missing', 'invalid', 'stale', 'extra'].includes(i.kind))
    .map((i) => ({
      key: i.key,
      reason: i.kind,
      ...(i.kind === 'extra' ? {} : { english: source[i.key] }),
      ...(i.previousEnglish !== undefined ? { previousEnglish: i.previousEnglish } : {}),
      ...(typeof messages[i.key] === 'string' ? { current: messages[i.key] } : {}),
      ...(i.kind === 'invalid' ? { problem: i.message } : {}),
      ...(i.kind !== 'extra' && notesFor(source, i.key).length ? { notes: notesFor(source, i.key) } : {}),
    }));
  const guide = `i18n/${locale}.md`;
  return {
    locale,
    file: `locales/${locale}.json`,
    styleGuide: existsSync(join(project.root, guide)) ? guide : null,
    count: items.length,
    items,
  };
}

/**
 * Record the English each valid translation was made from, and write locale files in en-GB order.
 * Stale translations keep their old stamp (they still need work) unless their key is in `keep`.
 * Returns { stamped, kept, removed } counts per locale. Writes files only when `write` is true.
 */
export function stamp(project, { locales: only, keep = [], write = true } = {}) {
  const source = project.locales[SOURCE];
  const keys = messageKeys(source);
  const lock = structuredClone(project.lock);
  const problems = new Set(analyse(project).filter((i) => i.kind === 'invalid' || i.kind === 'missing').map((i) => `${i.locale}|${i.key}`));
  const report = {};
  for (const locale of Object.keys(project.index.locales)) {
    if (locale === SOURCE || (only && !only.includes(locale))) continue;
    const messages = project.locales[locale] || {};
    const locks = (lock[locale] ||= {});
    const r = (report[locale] = { stamped: 0, kept: 0, removed: 0 });
    for (const key of keys) {
      const text = messages[key];
      if (problems.has(`${locale}|${key}`) || typeof text !== 'string') continue;
      const prev = locks[key];
      const changed = !prev || prev.hash !== hash(text);
      if (changed || (keep.includes(key) && prev.en !== source[key])) {
        locks[key] = { en: source[key], hash: hash(text) };
        if (changed) r.stamped += 1;
        else r.kept += 1;
      }
    }
    for (const key of Object.keys(locks)) {
      if (!(key in source)) {
        delete locks[key];
        r.removed += 1;
      }
    }
    lock[locale] = sortLike(locks, keys);
    if (write) writeJson(project.root, `locales/${locale}.json`, sortLike(messages, Object.keys(source)));
  }
  if (write) writeJson(project.root, 'i18n/lock.json', lock);
  return report;
}

/** Same entries, in the order of `order`; keys not in it go last, in their own order. */
function sortLike(obj, order) {
  const out = {};
  for (const k of order) if (k in obj) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
  return out;
}

function writeJson(root, path, data) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), JSON.stringify(data, null, 2) + '\n');
}

// ------------------------------------------------------------------ CLI

function args(argv) {
  const out = { cmd: argv[0], locales: [], keep: [], strict: false };
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--locale') out.locales.push(argv[++i]);
    else if (argv[i] === '--keep') out.keep.push(argv[++i]);
    else if (argv[i] === '--strict') out.strict = true;
    else throw new Error(`Unknown option ${argv[i]}`);
  }
  return out;
}

function printCheck(items, strict) {
  const errors = items.filter((i) => i.level === 'error' || (strict && i.kind !== 'unused'));
  const warnings = items.filter((i) => !errors.includes(i));
  const line = (i) => `  ${i.locale.padEnd(6)} ${i.key}: ${i.message}`;
  const byKind = (list) => Object.groupBy(list, (i) => i.kind);
  for (const [title, list] of [['Errors', errors], ['Warnings', warnings]]) {
    if (!list.length) continue;
    console.log(`\n${title} (${list.length})`);
    for (const [kind, group] of Object.entries(byKind(list))) {
      console.log(` ${kind}:`);
      for (const i of group.slice(0, 40)) console.log(line(i));
      if (group.length > 40) console.log(`  … and ${group.length - 40} more`);
    }
  }
  const pending = items.filter((i) => ['missing', 'invalid', 'stale'].includes(i.kind)).length;
  console.log(`\n${errors.length ? '✖' : '✔'} ${errors.length} error(s), ${warnings.length} warning(s)${pending ? ` · ${pending} translation(s) to do: npm run i18n:todo` : ''}`);
  return errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = args(process.argv.slice(2));
  const project = loadProject();
  const targets = a.locales.length ? a.locales : Object.keys(project.index.locales).filter((l) => l !== SOURCE);
  for (const l of targets) if (!project.index.locales[l]) throw new Error(`${l} is not in locales/index.json`);
  if (a.cmd === 'check') {
    process.exitCode = printCheck(analyse(project), a.strict);
  } else if (a.cmd === 'todo') {
    const out = targets.map((l) => todo(project, l));
    console.log(JSON.stringify(out.length === 1 ? out[0] : out, null, 2));
  } else if (a.cmd === 'stamp') {
    const report = stamp(project, { locales: targets, keep: a.keep });
    for (const [l, r] of Object.entries(report)) {
      console.log(`${l}: ${r.stamped} stamped, ${r.kept} kept as still correct, ${r.removed} removed from the lock`);
    }
    console.log(`Wrote ${relative(process.cwd(), join(project.root, 'i18n/lock.json')) || 'i18n/lock.json'}`);
  } else {
    console.log('Usage: node scripts/i18n.mjs check [--strict] | todo [--locale xx-XX] | stamp [--locale xx-XX] [--keep key]…');
    process.exitCode = 2;
  }
}
