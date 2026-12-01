import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, prettyChord } from '../js/markdown.js';

test('renders the supported Markdown subset', () => {
  const html = renderMarkdown('# Title\nSome **bold**, *italic* and `code`.\n\n- a\n- b\n\n1. one\n2. two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\ne|--0--|\n```');
  assert.match(html, /<h3>Title<\/h3>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<table><thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<pre><code>e\|--0--\|<\/code><\/pre>/);
});

test('escapes HTML from the model everywhere', () => {
  const evil = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '**<b onmouseover=x>**',
    '[["><img src=x onerror=alert(1)>]]',
    '```\n<script>x</script>\n```',
    '| <i>a</i> |\n|---|\n| <svg onload=x> |',
    '`<b>`',
  ];
  for (const md of evil) {
    const html = renderMarkdown(md);
    assert.ok(!/<(script|img|svg|i |b )/i.test(html), `${md} → ${html}`);
    assert.ok(!/on\w+=/.test(html.replace(/&[a-z]+;/g, '')) || html.includes('&lt;'), html);
  }
});

test('chord tags become buttons only for chords the app knows', () => {
  const html = renderMarkdown('Try [[Cadd9]], [[F#maj7#11]] or [[Cdim]].');
  assert.match(html, /<button type="button" class="chord-chip" data-chord="Cadd9">Cadd9<\/button>/);
  assert.match(html, /data-chord="F#maj7#11">F♯maj7♯11</);
  assert.match(html, /<b>Cdim<\/b>/);
  assert.equal(prettyChord('CM7'), 'Cmaj7');
  assert.equal(prettyChord('H7'), 'B7');
});
