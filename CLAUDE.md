# 1Chord

## Translations

Every visible string is a key in `locales/en-GB.json`, the source. The other languages are filled by the `/translate` skill.

- Use keys as `t('area.name')` in browser code (`js/locale.js`) and as `data-i18n="area.name"` (or `data-i18n-title` / `-aria-label` / `-placeholder`) in HTML. A key always contains a dot. A note for translators goes next to its key as `"@area.name": "…"`, and an `"@area"` note covers the whole area.
- Write messages in ICU MessageFormat (`{chord}`, `{count, plural, one {# voicing} other {# voicings}}`, `select`) rather than building sentences out of pieces in code. Keep HTML out of messages: put markup such as `<kbd>` in the page or build it in JS.
- Engine modules shared with the server (`js/theory.js`, `js/voicings.js`) hold ids only. Their text helpers (`typeName`, `describeVoicing`…) take a translator argument: the browser passes `t`, and the server and the assistant context pass English (`en` in `server/i18n.js`, `tEn` in the browser), because the model's prompt is English.
- After changing English text, run `/translate`. `npm test` fails on missing or invalid translations; `npm run i18n:check` gives the full list.
