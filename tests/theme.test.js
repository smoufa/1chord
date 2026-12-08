// Dark mode: theme logic, and guards that keep every current and future rule themeable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { THEMES, applyTheme, resolveTheme } from '../js/theme.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('css/style.css');
const html = read('index.html');

/** Custom properties declared in the first block that starts with `selector {`. */
function tokens(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing ${selector} block`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const light = tokens(':root');
const dark = { ...light, ...tokens(":root[data-theme='dark']") };

// ------------------------------------------------------------- logic

test('a saved choice wins, otherwise the system setting decides', () => {
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme(null, true), 'dark');
  assert.equal(resolveTheme(undefined, false), 'light');
  assert.equal(resolveTheme('sepia', true), 'dark', 'unknown values fall back to the system');
  assert.deepEqual(THEMES, ['light', 'dark']);
});

test('applyTheme sets data-theme and the browser theme color', () => {
  const meta = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const doc = {
    documentElement: { dataset: {} },
    querySelector: () => meta,
    defaultView: { getComputedStyle: () => ({ getPropertyValue: () => ' #070b14 ' }) },
  };
  applyTheme('dark', doc);
  assert.equal(doc.documentElement.dataset.theme, 'dark');
  assert.equal(meta.attrs.content, '#070b14');
});

test('the pre-paint script in index.html follows the same rule as resolveTheme', () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const saved of [undefined, 'light', 'dark', 'bogus', 'broken-json']) {
    for (const systemDark of [false, true]) {
      const raw = saved === undefined ? null : saved === 'broken-json' ? '{' : JSON.stringify({ theme: saved });
      const root = { dataset: {} };
      vm.runInNewContext(script, {
        localStorage: { getItem: () => raw },
        matchMedia: (q) => ({ matches: q === '(prefers-color-scheme: dark)' && systemDark }),
        document: { documentElement: root },
      });
      const expected = resolveTheme(saved === 'broken-json' ? undefined : saved, systemDark);
      assert.equal(root.dataset.theme, expected, `saved=${saved} systemDark=${systemDark}`);
    }
  }
  assert.ok(html.indexOf('<script>') < html.indexOf('stylesheet'), 'theme must be set before the stylesheet loads');
});

// ------------------------------------------------------------- guards for future changes

test('the dark theme overrides every color token of the light theme', () => {
  const isColor = (v) => /#|rgba?\(|hsla?\(/.test(v);
  for (const [name, value] of Object.entries(light)) {
    if (!isColor(value)) continue;
    assert.ok(name in tokens(":root[data-theme='dark']"), `${name} has no dark value`);
  }
  for (const name of Object.keys(tokens(":root[data-theme='dark']"))) {
    assert.ok(name in light, `${name} is only defined for dark`);
  }
});

test('no literal colors outside the token blocks (use var(--…) so rules follow the theme)', () => {
  const darkEnd = css.indexOf('}', css.indexOf(":root[data-theme='dark'] {"));
  const rules = css.slice(darkEnd + 1).replace(/\/\*[\s\S]*?\*\//g, '');
  const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(?:white|black)(?![\w-])/i;
  const hits = rules.split('\n').map((line, i) => [line, i]).filter(([line]) => literal.test(line));
  assert.deepEqual(hits.map(([line]) => line.trim()), []);
});

test('no inline colors in markup or scripts', () => {
  assert.ok(!/\sstyle=/.test(html), 'index.html: use classes, not style=""');
  for (const file of readdirSync(new URL('../js/', import.meta.url))) {
    const src = read(`js/${file}`);
    assert.ok(!/['"`]#[0-9a-f]{3,8}['"`]|rgba?\(|\.style\.(?:color|background|fill|stroke)|setAttribute\(\s*['"](?:fill|stroke|style)['"]/i.test(src),
      `js/${file}: set a class and color it in css/style.css`);
  }
});

// ------------------------------------------------------------- contrast (WCAG 2)

function luminance(hex) {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

// [text token, background token, minimum ratio]
const PAIRS = [
  ['--ink', '--surface', 4.5], ['--ink', '--panel', 4.5], ['--ink', '--panel-2', 4.5], ['--ink', '--accent-soft', 4.5],
  ['--ink', '--coral-soft', 4.5], ['--ink-soft', '--surface', 4.5], ['--ink-soft', '--panel', 4.5],
  ['--wheel-text', '--wheel', 4.5], ['--wheel-text', '--wheel-hover', 4.5], ['--wheel-muted', '--wheel-2', 4.5],
  ['--on-accent', '--accent', 4.5], ['--on-accent', '--coral', 4.5], ['--on-root', '--ink', 4.5],
  ['--accent-deep', '--surface', 4.5], ['--accent-deep', '--panel', 4.5], ['--accent-deep', '--panel-2', 4.5],
  ['--coral-deep', '--coral-soft', 3], ['--coral-deep', '--panel', 3], ['--string', '--panel', 3], ['--coral', '--panel', 2.5],
];

for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test(`${name} theme has readable contrast`, () => {
    for (const [fg, bg, min] of PAIRS) {
      const ratio = contrast(theme[fg], theme[bg]);
      assert.ok(ratio >= min, `${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`);
    }
  });
}
