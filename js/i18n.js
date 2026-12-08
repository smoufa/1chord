// Translations: a small ICU MessageFormat formatter, translators with fallback, and locale matching.
// Pure (no DOM), so the browser, the server and the i18n script all use the same code.
//
// Supported ICU subset (enough for UI labels; swap for `intl-messageformat` if needs grow,
// the locale files would not change):
//   {name}                                        argument (numbers are formatted for the locale)
//   {n, plural, =0 {none} one {# item} other {# items}}   with Intl.PluralRules, `#` = the number
//   {n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}
//   {kind, select, major {…} minor {…} other {…}}
//   '{' quoting: '' is a literal apostrophe; '{…}' is literal text. Other apostrophes are plain text.

export const DEFAULT_LOCALE = 'en-GB';

// ------------------------------------------------------------------ parsing

/**
 * Parse a message into nodes:
 *   string | { type: 'arg', name } | { type: 'pound' }
 *   | { type: 'plural' | 'selectordinal' | 'select', name, options: { key: nodes } }
 * Throws SyntaxError with a readable message on malformed input.
 */
export function parseMessage(src) {
  let i = 0;

  const fail = (msg) => {
    throw new SyntaxError(`${msg} at position ${i} in "${src}"`);
  };

  function nodes(inPlural, untilBrace) {
    const out = [];
    let text = '';
    const flush = () => {
      if (text) out.push(text);
      text = '';
    };
    while (i < src.length) {
      const c = src[i];
      if (c === "'") {
        const next = src[i + 1];
        if (next === "'") {
          text += "'";
          i += 2;
        } else if (next === '{' || next === '}' || (inPlural && next === '#')) {
          // Quoted literal up to the next single apostrophe.
          i += 1;
          while (i < src.length) {
            if (src[i] === "'" && src[i + 1] === "'") {
              text += "'";
              i += 2;
            } else if (src[i] === "'") {
              i += 1;
              break;
            } else text += src[i++];
          }
        } else {
          text += c;
          i += 1;
        }
      } else if (c === '{') {
        flush();
        out.push(argument());
      } else if (c === '}') {
        if (!untilBrace) fail('Unexpected "}"');
        break;
      } else if (c === '#' && inPlural) {
        flush();
        out.push({ type: 'pound' });
        i += 1;
      } else {
        text += c;
        i += 1;
      }
    }
    flush();
    return out;
  }

  const skipSpace = () => {
    while (/\s/.test(src[i] ?? '')) i += 1;
  };
  function word() {
    skipSpace();
    const m = /^[^\s{},#']+/.exec(src.slice(i));
    if (!m) fail('Expected a name');
    i += m[0].length;
    skipSpace();
    return m[0];
  }

  function argument() {
    i += 1; // {
    const name = word();
    if (!/^[A-Za-z_][\w]*$/.test(name)) fail(`Invalid argument name "${name}"`);
    if (src[i] === '}') {
      i += 1;
      return { type: 'arg', name };
    }
    if (src[i] !== ',') fail('Expected "," or "}"');
    i += 1;
    const type = word();
    if (!['plural', 'selectordinal', 'select'].includes(type)) fail(`Unsupported argument type "${type}"`);
    if (src[i] !== ',') fail('Expected ","');
    i += 1;
    const options = {};
    skipSpace();
    while (src[i] !== '}') {
      if (i >= src.length) fail('Unclosed argument');
      const key = word();
      if (src[i] !== '{') fail(`Expected "{" after "${key}"`);
      if (key in options) fail(`Duplicate option "${key}"`);
      i += 1;
      options[key] = nodes(type !== 'select', true);
      if (src[i] !== '}') fail(`Unclosed option "${key}"`);
      i += 1;
      skipSpace();
    }
    i += 1;
    if (!('other' in options)) fail(`"${name}" needs an "other" option`);
    return { type, name, options };
  }

  const ast = nodes(false, false);
  if (i < src.length) fail('Unexpected "}"');
  return ast;
}

// ------------------------------------------------------------------ formatting

const pluralRules = new Map();
function pluralCategory(locale, n, ordinal) {
  const key = `${locale}|${ordinal}`;
  if (!pluralRules.has(key)) pluralRules.set(key, new Intl.PluralRules(locale, { type: ordinal ? 'ordinal' : 'cardinal' }));
  return pluralRules.get(key).select(n);
}

const numberFormats = new Map();
function formatNumber(locale, n) {
  if (!numberFormats.has(locale)) numberFormats.set(locale, new Intl.NumberFormat(locale));
  return numberFormats.get(locale).format(n);
}

function formatNodes(ast, params, locale, pound) {
  let out = '';
  for (const node of ast) {
    if (typeof node === 'string') out += node;
    else if (node.type === 'pound') out += pound ?? '#';
    else if (node.type === 'arg') {
      const v = params[node.name];
      out += v === undefined || v === null ? `{${node.name}}` : typeof v === 'number' ? formatNumber(locale, v) : String(v);
    } else {
      const v = params[node.name];
      let branch;
      if (node.type === 'select') {
        branch = node.options[String(v)] ?? node.options.other;
        out += formatNodes(branch, params, locale, pound);
      } else {
        const n = Number(v);
        branch = node.options[`=${n}`] ?? node.options[pluralCategory(locale, n, node.type === 'selectordinal')] ?? node.options.other;
        out += formatNodes(branch, params, locale, formatNumber(locale, n));
      }
    }
  }
  return out;
}

/** Format one ICU message. Prefer a translator, which caches parsed messages. */
export function formatMessage(message, params = {}, locale = DEFAULT_LOCALE) {
  return formatNodes(parseMessage(message), params, locale);
}

// ------------------------------------------------------------------ structure (for the checker)

/**
 * What a message needs from its caller and how it branches, for comparing a translation with the
 * English: { args: { name: 'arg' | 'plural' | … }, selects: { name: [keys] }, plurals: { name: [keys] } }.
 */
export function messageShape(ast) {
  const shape = { args: {}, selects: {}, plurals: {} };
  const walk = (nodes) => {
    for (const n of nodes) {
      if (typeof n === 'string' || n.type === 'pound') continue;
      // A name used both plainly and as plural/select counts as the richer kind.
      if (!shape.args[n.name] || shape.args[n.name] === 'arg') shape.args[n.name] = n.type;
      if (n.type === 'select') shape.selects[n.name] = [...new Set([...(shape.selects[n.name] || []), ...Object.keys(n.options)])].sort();
      if (n.type === 'plural' || n.type === 'selectordinal') {
        shape.plurals[n.name] = [...new Set([...(shape.plurals[n.name] || []), ...Object.keys(n.options)])].sort();
      }
      if (n.options) Object.values(n.options).forEach(walk);
    }
  };
  walk(ast);
  return shape;
}

// ------------------------------------------------------------------ translators

/** Locale message files may carry translator notes as "@key": "…"; they are not messages. */
export const isNoteKey = (key) => key.startsWith('@');

/**
 * Create t(key, params) for `locale`. Missing keys fall back to `fallback` (English), then to the key itself.
 * `onMissing(key, locale)` is called once per missing key (e.g. to warn in the console).
 */
export function createTranslator(locale, messages, { fallback = null, fallbackLocale = DEFAULT_LOCALE, onMissing } = {}) {
  const cache = new Map();
  const reported = new Set();

  function compiled(key) {
    if (cache.has(key)) return cache.get(key);
    let entry = null;
    if (typeof messages[key] === 'string') entry = { ast: parseSafe(messages[key], key, locale), locale };
    else if (fallback && typeof fallback[key] === 'string') entry = { ast: parseSafe(fallback[key], key, fallbackLocale), locale: fallbackLocale };
    if (typeof messages[key] !== 'string') report(key);
    cache.set(key, entry);
    return entry;
  }

  function report(key) {
    if (onMissing && !reported.has(key)) {
      reported.add(key);
      onMissing(key, locale);
    }
  }

  function t(key, params = {}) {
    const entry = compiled(key);
    return entry ? formatNodes(entry.ast, params, entry.locale) : key;
  }
  t.locale = locale;
  t.has = (key) => typeof messages[key] === 'string' || (!!fallback && typeof fallback[key] === 'string');
  return t;
}

function parseSafe(message, key, locale) {
  try {
    return parseMessage(message);
  } catch (err) {
    // A broken translation must not break the page: show it raw and say where it is.
    console.warn(`[i18n] ${locale} "${key}": ${err.message}`);
    return [message];
  }
}

// ------------------------------------------------------------------ locale matching

/**
 * Pick the best supported locale for a list of requested ones (e.g. navigator.languages):
 * exact match first (case-insensitive), then same language (de-AT → de-DE). Falls back to `fallback`.
 */
export function matchLocale(requested, supported, fallback = DEFAULT_LOCALE) {
  const list = (Array.isArray(requested) ? requested : [requested]).filter((x) => typeof x === 'string' && x);
  const lower = supported.map((s) => s.toLowerCase());
  for (const r of list) {
    const i = lower.indexOf(r.toLowerCase());
    if (i >= 0) return supported[i];
    const lang = r.toLowerCase().split(/[-_]/)[0];
    const j = lower.findIndex((s) => s.split('-')[0] === lang);
    if (j >= 0) return supported[j];
  }
  return fallback;
}
