// Browser side of translations: picks the language, loads its messages and fills the page.
//
//   import { t } from './locale.js';     t('explore.strum')  ·  t('fav.count', { count: 3 })
//
// HTML elements are translated with attributes (filled by applyTranslations):
//   data-i18n="key"              → textContent
//   data-i18n-title="key"        → title
//   data-i18n-aria-label="key"   → aria-label
//   data-i18n-placeholder="key"  → placeholder

import { DEFAULT_LOCALE, createTranslator, matchLocale } from './i18n.js';

const STORAGE_KEY = '1chord:locale';
const ATTRS = ['title', 'aria-label', 'placeholder'];

/** Locales offered in the app: { tag: { name, short } }, from locales/index.json. */
export let LOCALES = {};
let current = createTranslator(DEFAULT_LOCALE, {});
let english = current;

/** Translate in the user's language. */
export const t = (key, params) => current(key, params);
/** Translate in English: for text sent to the assistant's server (the model's prompt is English). */
export const tEn = (key, params) => english(key, params);
export const currentLocale = () => current.locale;

/** Load the language to use. Call (and await) once, before the first render. */
export async function initLocale() {
  const index = await fetchJson('locales/index.json');
  LOCALES = index.locales;
  const tags = Object.keys(LOCALES);
  const fromUrl = new URLSearchParams(location.search).get('lang');
  const locale = matchLocale([fromUrl, readSaved(), ...(navigator.languages || [navigator.language])], tags, index.default);

  const enMessages = await fetchJson(`locales/${DEFAULT_LOCALE}.json`);
  const messages = locale === DEFAULT_LOCALE ? enMessages : await fetchJson(`locales/${locale}.json`).catch(() => ({}));
  const onMissing = (key, loc) => console.warn(`[i18n] missing ${loc} translation: ${key}`);
  english = createTranslator(DEFAULT_LOCALE, enMessages, { onMissing });
  current = locale === DEFAULT_LOCALE ? english : createTranslator(locale, messages, { fallback: enMessages, onMissing });

  document.documentElement.lang = locale;
  applyTranslations(document);
  document.documentElement.classList.remove('i18n-loading');
  return locale;
}

/** Switch language: remembered in this browser; the page reloads to apply it everywhere. */
export function setLocale(tag) {
  try {
    localStorage.setItem(STORAGE_KEY, tag);
  } catch {
    /* storage blocked: the URL parameter below still applies it for this visit */
  }
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  if (readSaved() !== tag) url.searchParams.set('lang', tag);
  location.replace(url);
}

/** Fill data-i18n* attributes inside `root`. */
export function applyTranslations(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const attr of ATTRS) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
  }
}

function readSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

async function fetchJson(path) {
  const res = await fetch(new URL(`../${path}`, import.meta.url));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}
