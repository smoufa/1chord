// Dark mode in a real browser (Playwright + Chromium): the switch, persistence,
// following the system setting, no flash on load, and a contrast audit of every
// view in both themes. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 5300 + Math.floor(Math.random() * 500);
const URL_ = `http://localhost:${PORT}/`;
const SETTINGS_KEY = 'chord-enhancer:settings';

let server;
let browser;

before(async () => {
  server = spawn('python3', ['serve.py', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL_)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.kill();
});

/** A fresh page. `settings` is put into localStorage before the app loads. */
async function open({ colorScheme = 'light', settings, viewport = { width: 1280, height: 900 }, block } = {}) {
  const context = await browser.newContext({ colorScheme, viewport });
  if (settings) {
    await context.addInitScript(([k, v]) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(k, v);
        sessionStorage.setItem('seeded', '1');
      }
    }, [SETTINGS_KEY, JSON.stringify(settings)]);
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Web fonts are not needed for these checks; keep the test offline-safe.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  if (block) await page.route(block, (r) => r.abort());
  await page.goto(URL_);
  return { page, errors, close: () => context.close() };
}

const themeOf = (page) => page.evaluate(() => document.documentElement.dataset.theme);
const switchState = (page) => page.getAttribute('#switch-theme', 'aria-checked');
const savedTheme = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k))?.theme ?? null, SETTINGS_KEY);
const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const token = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test('follows the system setting when nothing is saved', async () => {
  for (const scheme of ['light', 'dark']) {
    const { page, errors, close } = await open({ colorScheme: scheme });
    assert.equal(await themeOf(page), scheme);
    assert.equal(await switchState(page), String(scheme === 'dark'));
    assert.equal(await page.getAttribute('meta[name="theme-color"]', 'content'), await token(page, '--page-bg'));
    assert.deepEqual(errors, []);
    await close();
  }
});

test('the switch toggles the theme, is saved, and beats the system setting after reload', async () => {
  const { page, errors, close } = await open({ colorScheme: 'light' });
  const lightBg = await bodyBg(page);
  await page.click('#switch-theme');
  assert.equal(await themeOf(page), 'dark');
  assert.equal(await switchState(page), 'true');
  assert.equal(await savedTheme(page), 'dark');
  assert.notEqual(await bodyBg(page), lightBg, 'page background changes');
  assert.equal(await page.getAttribute('meta[name="theme-color"]', 'content'), await token(page, '--page-bg'));

  await page.reload();
  assert.equal(await themeOf(page), 'dark', 'choice survives reload in a light system');

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.click('#switch-theme');
  assert.equal(await themeOf(page), 'light');
  await page.reload();
  assert.equal(await themeOf(page), 'light', 'choice survives reload in a dark system');
  assert.deepEqual(errors, []);
  await close();
});

test('live system changes are followed only while nothing is saved', async () => {
  const { page, close } = await open({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await switchState(page), 'true');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await close();

  const saved = await open({ colorScheme: 'light', settings: { theme: 'light' } });
  await saved.page.emulateMedia({ colorScheme: 'dark' });
  await saved.page.waitForTimeout(100);
  assert.equal(await themeOf(saved.page), 'light');
  await saved.close();
});

test('keyboard: D switches the theme, but not while a form control has focus', async () => {
  const { page, close } = await open();
  await page.keyboard.press('d');
  assert.equal(await themeOf(page), 'dark');
  await page.keyboard.press('Shift+D');
  assert.equal(await themeOf(page), 'light');
  await page.click('[data-view=progressions]');
  await page.focus('#prog-select');
  await page.keyboard.press('d');
  assert.equal(await themeOf(page), 'light');
  // The switch itself works from the keyboard like a button.
  await page.focus('#switch-theme');
  await page.keyboard.press('Enter');
  assert.equal(await themeOf(page), 'dark');
  await close();
});

test('the saved theme is applied before any app code runs (no light flash)', async () => {
  const { page, close } = await open({ colorScheme: 'light', settings: { theme: 'dark' }, block: /js\/app\.js$/ });
  assert.equal(await themeOf(page), 'dark');
  assert.equal(await bodyBg(page), 'rgb(7, 11, 20)');
  await close();
});

test('other settings and features keep working in dark mode', async () => {
  const { page, errors, close } = await open({ colorScheme: 'dark' });
  await page.click('#switch-inst');
  assert.equal(await page.evaluate(() => document.body.dataset.inst), 'ukulele');
  await page.reload();
  assert.equal(await themeOf(page), 'dark');
  assert.equal(await page.evaluate(() => document.body.dataset.inst), 'ukulele', 'instrument kept with the theme saved');
  await page.keyboard.press('f');
  await page.click('[data-view=favorites]');
  assert.equal(await page.locator('#fav-list .mini-card').count(), 1);
  assert.deepEqual(errors, []);
  await close();
});

// ------------------------------------------------------------- contrast audit

/**
 * Runs in the page. Checks every visible HTML text against its effective background,
 * and every SVG label against the shape it sits on. Returns the failures.
 */
function audit() {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const background = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a === 1) break;
      }
    }
    return layers.reduceRight((acc, layer) => over(layer, acc), { r: 255, g: 255, b: 255, a: 1 });
  };
  // Faded on purpose (disabled controls, "left out" notes, hint badges): not body text.
  const faded = (el) => {
    for (let e = el; e; e = e.parentElement) if (+getComputedStyle(e).opacity < 1) return true;
    return el.closest('button:disabled') !== null;
  };
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const name = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.className?.baseVal ?? el.className ? `.${String(el.className?.baseVal ?? el.className).trim().replace(/\s+/g, '.')}` : '');

  const failures = [];
  for (const el of document.querySelectorAll('body *:not(svg *):not(script)')) {
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText || !visible(el) || faded(el)) continue;
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    const icon = /^[^\p{L}\p{N}]$/u.test(el.textContent.trim()); // ★ › × …: non-text contrast, 3:1
    const r = ratio(over(parse(cs.color), background(el)), background(el));
    if (r < (large || icon ? 3 : 4.5)) failures.push(`${name(el)} "${el.textContent.trim().slice(0, 20)}" ${r.toFixed(2)}`);
  }
  for (const text of document.querySelectorAll('svg text')) {
    if (!visible(text) || faded(text)) continue;
    // The topmost shape under the label's center is what it is read against.
    const box = text.getBoundingClientRect();
    const shape = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      .find((e) => e !== text && /^(circle|path|rect)$/.test(e.tagName) && getComputedStyle(e).fill !== 'none');
    const fill = parse(getComputedStyle(text).fill);
    const base = background(text.closest('svg'));
    const bg = shape ? parse(getComputedStyle(shape).fill) : base;
    const r = ratio(fill, bg.a < 1 ? over(bg, base) : bg);
    if (r < 3) failures.push(`svg ${name(text.parentElement)} "${text.textContent}" ${r.toFixed(2)}`);
  }
  // Non-text parts that must stay visible against the card: strings, frets, nut, dots.
  const card = background(document.querySelector('#neck') ?? document.body);
  for (const line of document.querySelectorAll('#neck .string, #neck .nut, .box .string')) {
    if (!visible(line)) continue;
    const r = ratio(parse(getComputedStyle(line).stroke), card);
    if (r < 3) failures.push(`${name(line)} stroke ${r.toFixed(2)}`);
  }
  return failures;
}

for (const scheme of ['light', 'dark']) {
  test(`${scheme}: every view passes the contrast audit`, async () => {
    const { page, errors, close } = await open({ colorScheme: scheme });
    // Measure final colors, not colors halfway through a hover or selection transition.
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
    const check = async (where) => assert.deepEqual(await page.evaluate(audit), [], `${scheme} · ${where}`);

    for (const inst of ['guitar', 'ukulele']) {
      if (inst === 'ukulele') await page.click('#switch-inst');
      await check(`${inst} explore`);
      await page.click('[data-labels=notes]');
      await page.keyboard.press('ArrowDown'); // minor chords
      await check(`${inst} explore, notes, minor`);
      await page.keyboard.press('ArrowUp');
      await page.click('[data-labels=intervals]');
    }
    await page.keyboard.press('f'); // starred voicing
    await page.evaluate(() => document.querySelector('#play-compare').classList.add('playing'));
    await check('explore, saved + playing');

    await page.click('[data-view=progressions]');
    await page.evaluate(() => document.querySelector('.prog-card').classList.add('current'));
    await check('progressions');
    await page.click('[data-view=favorites]');
    await check('favorites');
    await page.click('#fav-list .remove');
    await check('favorites, empty');

    await page.setViewportSize({ width: 375, height: 800 });
    await page.click('[data-view=explore]');
    await check('explore, phone');
    const [sw, inst] = await Promise.all(['#switch-theme', '.inst-switch'].map((s) => page.locator(s).boundingBox()));
    assert.ok(sw.x >= inst.x + inst.width, 'theme switch does not overlap the instrument switch on phones');

    assert.deepEqual(errors, []);
    await close();
  });
}
