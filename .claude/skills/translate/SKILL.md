---
name: translate
description: Translate 1Chord's UI text into the other app languages (locales/*.json), or add a new language. Use after locales/en-GB.json changes, or when `npm run i18n:check` reports missing, stale or invalid translations.
argument-hint: "[locale, e.g. de-DE] (default: every locale)"
---

# Translate the app

`locales/en-GB.json` is the source. Each other locale in `locales/index.json` has its own file, and a style guide with a glossary at `i18n/<locale>.md`. Messages use ICU MessageFormat. `npm run i18n:todo` lists the work, `npm run i18n:check` checks it, and `npm run i18n:stamp` records it as done.

## Steps

1. **New language only:** add it to `locales/index.json` (`"fr-FR": { "name": "Français", "short": "FR" }`). Then write `i18n/fr-FR.md` with the same sections as `i18n/de-DE.md`: tone and form of address, terms, what stays untranslated.
2. Run `npm run -s i18n:todo -- --locale <locale>` (leave out `--locale` to get every locale). If `count` is 0, you're done.
3. Read the style guide named in `styleGuide`.
4. Work through **every** item in `items` and write the result into `locales/<locale>.json`. The key order doesn't matter, because `stamp` sorts the file.
   - `missing`: translate `english`.
   - `stale`: the English changed from `previousEnglish` to `english`. Change `current` to match. If the change doesn't affect the translation (for example a typo fix), leave it as it is and note the key for `--keep` in step 6.
   - `invalid`: `problem` says what's wrong. Fix `current`.
   - `extra`: delete the key.
5. Run `npm run i18n:check`. You're done with this locale when it lists no `missing`, `invalid`, `stale` or `shape` lines for it. Fix anything it reports and run it again.
6. Run `npm run -s i18n:stamp -- --locale <locale>`, adding `--keep <key>` for each stale key you kept on purpose.
7. Report how many keys you translated, and any recurring term you chose that should go into the style guide's glossary. Add those terms to the guide.

## Writing a message

- `notes` are the translator notes for the key, with notes for its area first. Follow them. They say where the text appears and what each `{argument}` holds.
- **ICU syntax is code.** Translate only the text. Keep these exactly as they are:
  - argument names: `{chord}`, not `{Akkord}`
  - the keywords `plural`, `selectordinal`, `select` and `other`
  - select option keys: `major`, `minor`, `guitar`, `sharp11`…
  - `=0`-style cases and `#`
- Plural and ordinal forms follow the target language's categories. German has only `one`/`other` for plurals and only `other` for ordinals (`{fret, selectordinal, =0 {Offene Lage} other {#. Bund}}`). `i18n:check` names the valid categories when one is wrong.
- These stay as in the English:
  - chord symbols (`Cmaj7`, `F♯m9`, `add9`)
  - roman numerals (`♭VII`)
  - note names
  - keyboard shortcuts in brackets (`(F)`, `(H)`, `(Esc)`)
  - symbols (`▶`, `☆`, `·`)
  - Markdown such as `**bold**` and `` `npm start` ``
- Match the English in length and register: buttons stay short, and hints stay lower case if the English is.
