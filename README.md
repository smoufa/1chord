# 1Chord

A personal practice tool for guitar and ukulele. Pick a chord on the circle of fifths and see richer versions of it (add9, maj7, sus2, m9…) on the fretboard. You can hear each one, save the voicings you like, and try them in common progressions.

## Run it

```bash
npm start            # or: python3 serve.py
```

Then open http://localhost:5173. There is no build step and nothing to install.

## Tests

```bash
npm test             # theory, voicings, theme logic and color guards (plain Node)
npm run test:e2e     # dark mode in a real browser; needs Playwright with Chromium
```

## How it works

| File | What it does |
| --- | --- |
| `js/theory.js` | Note spelling, chord types (with the short descriptions), the circle, keys and progressions |
| `js/voicings.js` | Searches the fretboard for voicings, checks that a hand can play them (finger order, stretch, barre placement, no crossed fingers) and ranks them by ease and sound. Upper-string voicings may be inversions; on the low E/A strings the bass is always the root. Also does voice leading for progressions |
| `js/fretboard.js` | SVG neck diagram and compact chord boxes |
| `js/circle.js` | SVG circle of fifths |
| `js/audio.js` | Plucked-string synth: Karplus–Strong strings with two polarizations, pick-position filtering, body resonance and a small room; humanized strums |
| `js/theme.js` | Light/dark theme: a saved choice wins, otherwise the system setting is followed |
| `js/app.js` | UI state, views and keyboard shortcuts. Settings and favorites are saved in `localStorage` |
| `css/style.css` | All colors are tokens at the top: one block for light, one for dark |

## Dark mode

The switch at the top right (or `D`) toggles light and dark. Until you use it, the app follows the system setting. `index.html` sets the theme before the first paint, so there is no light flash.

When you add UI, color it only with the `var(--…)` tokens from the top of `css/style.css`. If you need a new color, add a token to **both** the light and the dark block. `npm test` fails on literal colors in rules, markup or scripts and on tokens missing from the dark block; `npm run test:e2e` checks the text contrast of every view in both themes.

To add a chord type, add an entry to `CHORD_TYPES` in `js/theory.js`. Voicings for it are generated automatically.

## Keyboard

`←` `→` move around the circle · `↑` `↓` switch between major and minor · `1`–`9` enhancements · `,` `.` voicings · `Space` strum · `A` arpeggio · `C` compare with the plain chord · `F` save · `U` switch instrument · `D` dark mode
