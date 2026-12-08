// English translator for the server: tool results and the system prompt are written for the model, in English,
// whatever language the app is shown in. The model answers in the user's language (see prompt.js).

import { readFileSync } from 'node:fs';
import { DEFAULT_LOCALE, createTranslator } from '../js/i18n.js';

const messages = JSON.parse(readFileSync(new URL(`../locales/${DEFAULT_LOCALE}.json`, import.meta.url), 'utf8'));

export const en = createTranslator(DEFAULT_LOCALE, messages, {
  onMissing: (key) => console.warn(`[i18n] missing ${DEFAULT_LOCALE} message: ${key}`),
});

/** English name of a locale tag for the prompt, e.g. "de-DE" → "German". Null if it isn't a valid tag. */
export function languageName(tag) {
  if (typeof tag !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(tag)) return null;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(tag.split('-')[0]) || null;
  } catch {
    return null;
  }
}
