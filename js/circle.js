// Circle of fifths: majors on the outer ring, relative minors on the inner ring.

import { CIRCLE, prettyNote } from './theory.js';
import { t } from './locale.js';

const NS = 'http://www.w3.org/2000/svg';
const R_OUT = 190;
const R_MID = 138;
const R_IN = 92;

function el(name, attrs = {}, text) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

const polar = (r, deg) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [r * Math.cos(a), r * Math.sin(a)];
};

function wedge(r1, r2, a0, a1) {
  const [x0, y0] = polar(r2, a0);
  const [x1, y1] = polar(r2, a1);
  const [x2, y2] = polar(r1, a1);
  const [x3, y3] = polar(r1, a0);
  return `M${x0},${y0} A${r2},${r2} 0 0 1 ${x1},${y1} L${x2},${y2} A${r1},${r1} 0 0 0 ${x3},${y3} Z`;
}

/**
 * Draws the circle into `svg`. onPick(root, quality) fires on click.
 * Returns update(root, quality, centerLabel, centerSub) to refresh the selection.
 */
export function createCircle(svg, onPick) {
  svg.setAttribute('viewBox', '-200 -200 400 400');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', t('circle.label'));
  svg.append(el('circle', { r: R_OUT + 6, class: 'wheel-bg' }));

  const cells = [];
  CIRCLE.forEach((pair, i) => {
    const a0 = i * 30 - 15;
    const a1 = i * 30 + 15;
    for (const quality of ['major', 'minor']) {
      const [r1, r2] = quality === 'major' ? [R_MID, R_OUT] : [R_IN, R_MID];
      const root = pair[quality];
      const label = prettyNote(root) + (quality === 'minor' ? 'm' : '');
      const g = el('g', {
        class: `cell ${quality}`,
        tabindex: 0,
        role: 'button',
        'aria-label': t('key.name', { root: prettyNote(root), quality }),
      });
      g.append(el('path', { d: wedge(r1, r2, a0, a1) }));
      const [tx, ty] = polar((r1 + r2) / 2, i * 30);
      g.append(el('text', { x: tx, y: ty + (quality === 'major' ? 7 : 5) }, label));
      g.addEventListener('click', () => onPick(root, quality));
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPick(root, quality);
        }
      });
      svg.append(g);
      cells.push({ g, root, quality });
    }
  });

  svg.append(el('circle', { r: R_IN - 8, class: 'hub' }));
  const hubLabel = el('text', { y: 8, class: 'hub-label' });
  const hubSub = el('text', { y: 36, class: 'hub-sub' });
  svg.append(hubLabel, hubSub);

  return function update(root, quality, label, sub) {
    for (const c of cells) c.g.classList.toggle('selected', c.root === root && c.quality === quality);
    hubLabel.textContent = label;
    hubLabel.setAttribute('class', 'hub-label' + (label.length > 3 ? ' long' : ''));
    hubSub.textContent = sub;
  };
}

/** Index of a chord on the circle, for keyboard navigation. */
export function circleIndex(root, quality) {
  return CIRCLE.findIndex((p) => p[quality] === root);
}
