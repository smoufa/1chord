// Light/dark theme. The colors themselves are CSS tokens in css/style.css;
// this only decides which set is active by setting <html data-theme="…">.
// index.html runs the same rule inline before the first paint.

export const THEMES = ['light', 'dark'];
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/** A saved choice wins; with none (or an invalid one) follow the system setting. */
export function resolveTheme(saved, systemDark) {
  return THEMES.includes(saved) ? saved : systemDark ? 'dark' : 'light';
}

/** Activate a theme and give the browser chrome (mobile address bar) the matching color. */
export function applyTheme(theme, doc = document) {
  const root = doc.documentElement;
  root.dataset.theme = theme;
  const meta = doc.querySelector('meta[name="theme-color"]');
  const bg = doc.defaultView?.getComputedStyle(root).getPropertyValue('--page-bg').trim();
  if (meta && bg) meta.setAttribute('content', bg);
}
