// SVG renderers: a full horizontal neck, and a compact vertical chord box.

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, text) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];

function dotClass(tone, type) {
  if (tone === 'R') return 'dot root';
  if (type.color.includes(tone)) return 'dot color';
  return 'dot tone';
}

/**
 * Neck diagram, high string on top (like tab).
 * labelFor(tone) returns the text shown inside each dot.
 * window: number of frets to show around the voicing (default: the whole neck).
 */
export function renderNeck(svg, inst, voicing, type, labelFor, { window: span = inst.frets } = {}) {
  const n = inst.tuning.length;
  // Which frets to draw: the whole neck, or a window that contains the voicing.
  let first = 1;
  if (span < inst.frets && voicing) {
    const fretted = voicing.frets.filter((f) => f !== null && f > 0);
    const lo = fretted.length ? Math.min(...fretted) : 1;
    const hi = fretted.length ? Math.max(...fretted) : 1;
    first = hi <= span - 1 ? 1 : Math.max(1, Math.min(lo - 1, inst.frets - span + 1));
  }
  const last = Math.min(inst.frets, first + span - 1);
  const count = last - first + 1;

  const W = span < inst.frets ? 420 : 780;
  const nutX = 62;
  const fretW = (W - nutX - 14) / count;
  const sp = n === 6 ? 30 : 38;
  const top = 26;
  const bottom = top + (n - 1) * sp;
  const H = bottom + 42;
  const y = (i) => top + (n - 1 - i) * sp;
  const xFret = (f) => nutX + (f - first + 0.5) * fretW;

  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  // Inlay markers
  const midY = (top + bottom) / 2;
  for (const m of inst.markers) {
    if (m < first || m > last) continue;
    if (m % 12 === 0) {
      svg.append(el('circle', { cx: xFret(m), cy: midY - sp, r: 5, class: 'inlay' }));
      svg.append(el('circle', { cx: xFret(m), cy: midY + sp, r: 5, class: 'inlay' }));
    } else {
      svg.append(el('circle', { cx: xFret(m), cy: midY, r: 5, class: 'inlay' }));
    }
    svg.append(el('text', { x: xFret(m), y: bottom + 30, class: 'fret-num' }, ROMAN[m]));
  }
  if (first > 1 && !inst.markers.includes(first)) {
    svg.append(el('text', { x: xFret(first), y: bottom + 30, class: 'fret-num' }, ROMAN[first]));
  }

  // Frets and nut (a thin line instead of the nut when the window starts higher up)
  for (let f = first; f <= last; f++) {
    const x = nutX + (f - first + 1) * fretW;
    svg.append(el('line', { x1: x, y1: top - 4, x2: x, y2: bottom + 4, class: 'fret' }));
  }
  svg.append(el('line', { x1: nutX, y1: top - 6, x2: nutX, y2: bottom + 6, class: first === 1 ? 'nut' : 'fret' }));

  // Strings (thicker for low strings)
  for (let i = 0; i < n; i++) {
    const thick = inst.id === 'guitar' ? 2.4 - i * 0.32 : 1.6;
    svg.append(el('line', { x1: nutX, y1: y(i), x2: W - 14, y2: y(i), class: 'string', 'stroke-width': thick }));
    svg.append(el('text', { x: 14, y: y(i) + 4, class: 'string-name' }, inst.stringNames[i]));
  }

  if (!voicing) return;

  // Barre
  if (voicing.barre) {
    const { fret, from, to } = voicing.barre;
    svg.append(el('rect', {
      x: xFret(fret) - 13, y: y(to) - 13, width: 26, height: y(from) - y(to) + 26, rx: 13, class: 'barre',
    }));
  }

  // Notes
  voicing.frets.forEach((f, i) => {
    const cy = y(i);
    if (f === null) {
      svg.append(el('text', { x: nutX - 22, y: cy + 5, class: 'muted' }, '×'));
      return;
    }
    const tone = voicing.tones[i];
    const cx = f === 0 ? nutX - 22 : xFret(f);
    const g = el('g', { class: dotClass(tone, type) + (f === 0 ? ' open' : '') });
    g.append(el('circle', { cx, cy, r: 12 }));
    g.append(el('text', { x: cx, y: cy + 3.8 }, labelFor(tone)));
    svg.append(g);
  });
}

/** Compact vertical chord diagram (5 frets), low string on the left. */
export function renderBox(svg, inst, voicing, type) {
  const n = inst.tuning.length;
  const W = 120;
  const H = 150;
  const left = 22;
  const right = W - 14;
  const top = 30;
  const rows = 5;
  const rowH = 22;
  const sp = (right - left) / (n - 1);
  const x = (i) => left + i * sp;

  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!voicing) return;

  const fretted = voicing.frets.filter((f) => f !== null && f > 0);
  const maxF = fretted.length ? Math.max(...fretted) : 0;
  const minF = fretted.length ? Math.min(...fretted) : 0;
  const start = maxF <= rows ? 1 : minF;

  for (let r = 0; r <= rows; r++) {
    svg.append(el('line', { x1: left, y1: top + r * rowH, x2: right, y2: top + r * rowH, class: r === 0 && start === 1 ? 'nut' : 'fret' }));
  }
  for (let i = 0; i < n; i++) {
    svg.append(el('line', { x1: x(i), y1: top, x2: x(i), y2: top + rows * rowH, class: 'string', 'stroke-width': 1.2 }));
  }
  if (start > 1) svg.append(el('text', { x: right + 4, y: top + rowH / 2 + 4, class: 'box-start' }, `${start}`));

  if (voicing.barre && voicing.barre.fret >= start) {
    const { fret, from, to } = voicing.barre;
    const cy = top + (fret - start + 0.5) * rowH;
    svg.append(el('rect', { x: x(from) - 7, y: cy - 7, width: x(to) - x(from) + 14, height: 14, rx: 7, class: 'barre' }));
  }

  voicing.frets.forEach((f, i) => {
    if (f === null) {
      svg.append(el('text', { x: x(i), y: top - 9, class: 'muted small' }, '×'));
    } else if (f === 0) {
      svg.append(el('circle', { cx: x(i), cy: top - 13, r: 4.5, class: dotClass(voicing.tones[i], type) + ' open' }));
    } else {
      svg.append(el('circle', { cx: x(i), cy: top + (f - start + 0.5) * rowH, r: 7, class: dotClass(voicing.tones[i], type) }));
    }
  });
}
