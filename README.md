# 1Chord

A personal practice tool for guitar and ukulele. Pick a chord on the circle of fifths and see richer versions of it (add9, maj7, sus2, m9…) on the fretboard. You can hear each one, save the voicings you like, try them in common progressions, and ask a built-in assistant about theory and playing. In English (en-GB) and German (de-DE).

## Run it

Needs Node.js 22.9 or newer. There is no build step and nothing to install.

```bash
npm start
```

Then open http://localhost:5173. The server only listens on your own machine.

## Assistant

Press `H` or click **✦ Ask**. The assistant knows what you have selected (chord, voicing, progression), answers in your language, and looks notes and fingerings up in the app's own chord engine instead of guessing them. Chord names in answers are buttons that open and play the chord; suggested shapes appear as chord diagrams.

### Setup

Copy `.env.example` to `.env` (git-ignored) and add a key:

```bash
cp .env.example .env
```

```
HETZNER_API_KEY=your-token
```

Restart `npm start`. To test a provider against the real API:

```bash
npm run check-provider
```

**With 1Password:** put a secret reference instead of the key in `.env` (in 1Password: open the item → field menu → *Copy Secret Reference*):

```
HETZNER_API_KEY=op://Private/Hetzner Inference/credential
```

Then start through the [1Password CLI](https://developer.1password.com/docs/cli/), which fills in the key at launch, so it's never stored in a file:

```bash
npm run start:1password
```

`npm run check-provider:1password` does the same for the provider check.

### Providers

| Provider | `.env` settings | Notes |
| --- | --- | --- |
| Hetzner Inference (default) | `HETZNER_API_KEY`, optional `HETZNER_MODEL`, `HETZNER_BASE_URL` | [Docs](https://experiments.hetzner.com/docs/inference). Free while experimental; 10 requests/min per key |
| Any OpenAI-compatible API | `OPENAI_COMPAT_BASE_URL`, optional `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL`, `OPENAI_COMPAT_NAME` | OpenAI, Ollama (`http://localhost:11434/v1`), LM Studio, vLLM… |
| Offline demo | `ASSISTANT_ENABLE_MOCK=1` | Canned answers, for trying the UI without an API |

`ASSISTANT_PROVIDER` picks the default; you can also switch provider and model in the panel (⚙).

**Adding a provider:** add a factory to `server/providers/index.js`. For OpenAI-compatible APIs that's a new `OpenAICompatibleProvider` preset; for anything else, implement the interface documented at the top of `server/providers/openai-compatible.js` (`listModels()` and a streaming `chat()` that yields `text`, `reasoning`, `tool_calls` and `done` events).

### How an answer is made

1. The panel sends your question, the conversation and a snapshot of what you see to `POST /api/assistant/chat`.
2. The server builds the system prompt (scope, answer style, your current chord with notes and shapes computed by the app).
3. The model may call tools (`chord_info`, `find_voicings`, `key_chords`, `build_progression`); the server runs them with the app's engine and sends the results back. At most 4 model requests per answer, paced to the provider's rate limit.
4. Text, tool activity and diagrams stream back to the panel as Server-Sent Events.

If a provider rejects tool calling, the assistant switches to prompt-only mode automatically. The API key stays on the server and is never sent to the browser. Conversation history is stored in your browser only.

## Pieces and Obsidian

The **Pieces** tab lists what you're learning: songs, classical works, studies. Each piece has a note in an [Obsidian](https://obsidian.md) vault for its tabs, sheet music, videos and links; 1Chord only links to it.

- Notes live at `Pieces/<Composer> - <Title>/<Composer> - <Title>.md`, with a `media/` folder next to them. Characters that Windows, macOS or Obsidian links can't take are dropped from the names. The path is saved per piece and can be edited.
- **Open in Obsidian** opens `obsidian://open?vault=<vault>&file=<path>`. Set the vault name under *Obsidian settings* (default `Gitarre`).
- A missing note is created by the server, from the vault's `Templates/Piece.md` with `app_id` filled in. The server finds the vault by its name in Obsidian's own vault list (`~/.config/obsidian/obsidian.json` on Linux), so the browser never chooses a folder: open the vault in Obsidian once and it works. Without the server, 1Chord uses `obsidian://new` and Obsidian creates the note.

## Languages

The app starts in the browser's language when it has it, otherwise in British English. **EN | DE** at the top right switches the language, and the choice is remembered in the browser. `?lang=de-DE` in the URL forces a language for one visit. The assistant answers in the app's language unless you write to it in another one.

### Translations

All visible text lives in `locales/`, as ICU MessageFormat:

```json
"explore.compare": "Compare with {chord}",
"@explore.compare": "Button that plays the plain chord, then the enhanced one. {chord} is a chord symbol like C or Am",
"voicing.position": "{fret, selectordinal, =0 {Open position} one {#st fret} two {#nd fret} few {#rd fret} other {#th fret}}"
```

- `locales/en-GB.json` is the source. `"@key"` entries are notes for translators, and `"@area"` notes cover a whole area.
- `locales/de-DE.json` is the German translation. `i18n/de-DE.md` is its style guide and glossary.
- `i18n/lock.json` records which English text each translation was made from, so changed English shows up as *stale*.

To change or add text, edit `en-GB.json` and use the key in code (`t('area.name')`, or `data-i18n="area.name"` in HTML). Then run `/translate` in Claude Code. It runs these steps, which you can also run yourself:

```bash
npm run i18n:check                          # what is missing, stale or broken (also part of npm test)
npm run i18n:todo -- --locale de-DE         # the work to do, as JSON with the English and the notes
npm run i18n:stamp -- --locale de-DE        # after translating: record it (and sort the file)
```

To add a language, add it to `locales/index.json` and run `/translate fr-FR`.

## Tests

```bash
npm test
```

## How it works

| File | What it does |
| --- | --- |
| `js/theory.js` | Note spelling, chord types, the circle, keys and progressions (ids only: names and descriptions are in `locales/`) |
| `js/voicings.js` | Searches the fretboard for voicings, checks that a hand can play them (finger order, stretch, barre placement, no crossed fingers) and ranks them by ease and sound. Upper-string voicings may be inversions; on the low E/A strings the bass is always the root. Also does voice leading for progressions |
| `js/chords.js` | Parses chord symbols (`F#add9`, `Bbm7`, `CM7`, German `H7`…) into the app's chord types |
| `js/fretboard.js` | SVG neck diagram and compact chord boxes |
| `js/circle.js` | SVG circle of fifths |
| `js/audio.js` | Plucked-string synth: Karplus–Strong strings with two polarizations, pick-position filtering, body resonance and a small room; humanized strums |
| `js/assistant.js`, `js/markdown.js` | Assistant panel and a safe Markdown renderer for answers |
| `js/app.js` | UI state, views and keyboard shortcuts. Settings, favorites and pieces are saved in `localStorage` |
| `js/pieces.js` | Pieces and their Obsidian notes: file-name cleaning, the note path convention, the note template and `obsidian://` links (shared with the server) |
| `js/i18n.js`, `js/locale.js` | ICU MessageFormat subset and translators (shared with the server and tooling); picking and loading the language in the browser |
| `server/index.js`, `server/static.js` | Local server: the app (only `index.html`, `css/`, `js/`, `locales/` are served, never cached) and the API |
| `server/assistant.js`, `server/conversation.js` | Assistant API, tool loop, rate limiting |
| `server/prompt.js`, `server/tools.js` | System prompt and the music tools |
| `server/providers/` | Pluggable LLM providers |
| `server/obsidian.js` | `POST /api/obsidian/note`: creates a missing piece note (folder, `media/`, note from the vault's `Templates/Piece.md`) in a vault Obsidian knows by name |
| `server/i18n.js` | English text for the model: tool results and the prompt stay English in every app language |
| `scripts/i18n.mjs` | Translation tooling: `check`, `todo`, `stamp` |

To add a chord type, add an entry to `CHORD_TYPES` in `js/theory.js` and its name and description to `locales/en-GB.json` (`chordType.<quality>.<id>.name` / `.blurb`), then run `/translate`. Voicings for it are generated automatically.

## Keyboard

`←` `→` move around the circle · `↑` `↓` switch between major and minor · `1`–`9` enhancements · `,` `.` voicings · `Space` strum · `A` arpeggio · `C` compare with the plain chord · `F` save · `U` switch instrument · `H` assistant · `Esc` close the assistant / stop an answer
