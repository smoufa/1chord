# AI music assistant

**Type:** Epic
**Date:** 26-12-01
**Base branch:** stable (twgit; created by `twgit init`)
**Branch:** `feature-ai-assistant` (twgit naming)

## Goal & context

Add an assistant to 1Chord that answers music theory and guitar/ukulele questions *about what you're looking at*:
it knows the selected chord, voicing, key and progression, answers with correct notes and playable shapes
(taken from the app's own engine, not guessed by the model), and its answers link back into the app
(click a chord → it opens on the fretboard and plays). LLM providers are pluggable; the first is the
Hetzner Experiments Inference API (OpenAI-compatible, free while experimental).

## Scope

**In scope:**
- Local Node server replacing `serve.py`: serves the app + an assistant API; holds the API key
- Pluggable provider layer: Hetzner (first), generic OpenAI-compatible (OpenAI, Ollama, LM Studio…), mock (tests/offline)
- Streaming chat with stop, retry, history (saved in the browser), clear
- App context sent with every question (instrument, chord, enhancement, voicing frets, view, key, progression, rhythm)
- Music tools the model can call, backed by the existing engine: chord notes, voicings, diatonic chords, progressions
- Rich answers: Markdown, clickable chord chips (open + play), inline chord diagrams for suggested shapes
- Entry points: assistant panel available in every view, "Ask about this chord/progression" buttons, context-aware suggested questions
- Provider/model picker and connection status; clear setup hint when no key is configured
- Tests, README docs, GitHub origin + twgit setup

**Out of scope (possible follow-ups):**
- Image input (photo of a chord chart or tab), voice input, audio analysis of your playing
- Accounts, hosting/deployment, multi-user use
- Anthropic/OpenAI-native providers beyond the generic OpenAI-compatible one (easy to add later)

## Approach

**Architecture change (needs your OK):** today the app is static files served by `serve.py`. The API key
must not live in the browser, and calls to Hetzner from the page may be blocked by CORS. So a small
**Node server** (`server/`, no npm dependencies, Node 24 built-ins only) replaces `serve.py`:
- serves the static app (keeps `Cache-Control: no-store`), binds to `127.0.0.1` only
- `GET /api/assistant/providers` → configured providers, models, status (never the key)
- `POST /api/assistant/chat` → streams the answer as Server-Sent Events; runs the tool loop server-side
- reads config from `.env` (git-ignored): `HETZNER_API_KEY`, `ASSISTANT_PROVIDER`, `ASSISTANT_MODEL`, …
- `npm start` = `node --env-file-if-exists=.env server/index.js`

Node (instead of Python) lets the server reuse `js/theory.js` and `js/voicings.js` directly, so the
assistant's tools use exactly the same engine as the fretboard.

**Providers:** one interface — `listModels()`, `chat({ model, messages, tools, signal })` returning an async
stream of events (`text`, `tool_call`, `done`, `error`). `OpenAICompatibleProvider` implements it once
(SSE parsing, tool-call assembly, 429/Retry-After handling); Hetzner is a preset of it (base URL, default
model `Qwen/Qwen3.6-35B-A3B-FP8`, model list from `/v1/models`). Adding a provider = one file + registry entry.

**Grounding with tools:** LLMs are unreliable with fret numbers and note spelling. The model gets tools:
`chord_notes`, `find_voicings`, `key_chords`, `build_progression`, and `show_chord` (a UI action: the
answer shows a chip/diagram that opens the chord in Explore). The server runs the tool loop (max 4 rounds
to respect the 10 requests/min limit). If a provider/model doesn't support tool calling, the assistant
falls back to prompt-only mode: the server pre-computes facts for the current context and the model marks
chords as `[[Cmaj7]]`, which the UI still turns into chips.

**Prompting:** system prompt defines scope (theory, harmony, guitar/ukulele technique, practice advice),
style (short, practical, plain language, uses chord chips), and injects the app context. Qwen3 "thinking"
output (`<think>` / `reasoning_content`) is hidden or shown collapsed.

**UI:** slide-in panel on the right (bottom sheet on phones), toggled by an "Ask" button and the `H` key.
Shows "Talking about: F♯add9 · voicing 2" with suggestions that fit the view. Markdown is rendered by a
tiny escaping renderer (no raw HTML from the model).

## Affected files/modules

- `server/index.js`, `server/static.js`, `server/assistant.js` - new server, routes, SSE, tool loop
- `server/providers/{index,openai-compatible,hetzner,mock}.js` - provider layer
- `server/tools.js`, `server/prompt.js` - music tools and system prompt
- `js/assistant.js`, `js/markdown.js` - panel UI, streaming client, renderer
- `js/app.js` - context snapshot, "Ask about this" entry points, chip → open/play
- `index.html`, `css/style.css` - panel markup and styles
- `serve.py` - removed; `package.json`, `.claude/launch.json`, `.gitignore` (`.env`), `.env.example`, `README.md`
- `tests/*.test.js` - new tests

## Subtasks

### 0. Repository & workflow
- [x] Create empty private GitHub repo `smoufa/1chord` (you, on github.com), `twgit init 0.1.0 <ssh-url>`
- [x] `twgit feature start ai-assistant`, worktree for the feature

### 1. Server & providers
- [x] Node server replacing `serve.py` (static, no-cache, localhost only, `.env` config)
- [x] Provider interface + registry, OpenAI-compatible base, Hetzner preset, mock provider
- [x] Assistant API: providers/status endpoint, streaming chat endpoint (SSE, abort, 429 handling)
- [x] Live check against Hetzner: streaming, tool calling, thinking output (decides tool vs. fallback mode)

### 2. Music grounding
- [x] Music tools over the existing engine + tool loop with round limit
- [x] System prompt with app context; prompt-only fallback with `[[chord]]` tags

### 3. UI
- [x] Assistant panel: streaming Markdown, stop, retry, clear, saved history, `H` shortcut, mobile sheet
- [x] Context awareness: context line, suggested questions per view, "Ask about this chord/progression" buttons
- [x] Rich answers: chord chips (open + play), inline chord diagrams from tool results
- [x] Provider/model picker, connection status, setup hint

### 4. Quality
- [x] Tests: providers against a fake OpenAI-compatible server (stream, tools, errors, 429), tools, markdown escaping, routes
- [x] README (setup, `.env`, adding a provider), browser verification, final live test

## Risks & open questions

- **Streaming and tool calling are not documented by Hetzner.** Checked live in step 1; if tool calling is
  missing or weak, the prompt-only fallback is used for Hetzner (answers still grounded via pre-computed context).
- **Rate limit 10 requests/min:** a tool loop uses several requests per answer → round limit, friendly 429 message with wait time.
- **Experimental service:** models may change or disappear → model list comes from `/v1/models`, configurable default.
- **API key:** you put it into `.env` yourself; it's git-ignored and never sent to the browser. I won't read that file.
- **twgit:** branch is `feature-ai-assistant`; finishing (release, merge, `twgit feature finish`) stays manual with you.
- **GitHub default branch:** should be `stable` after `twgit init` (check in repo settings).

## Test strategy

- Unit tests with `node --test`: providers against an in-process fake OpenAI-compatible server
  (streamed text, streamed tool calls, errors, 429), each tool, the tool loop, markdown escaping, server routes.
- Existing engine tests keep passing.
- Browser check with the mock provider (panel, streaming, chips, diagrams, context, mobile).
- Live check with your Hetzner key: a few real questions per view.

## Findings from the live test (26-12-02)

- Hetzner's live model list differs from the docs: no Qwen models; offers GLM-5.3, GLM-5.3-Flash,
  Aleph-Alpha Kolibri-1 (+ bge-m3 embeddings). Default is now `z-ai/glm-5.3-flash`; the provider falls
  back to the first offered model if the default disappears, and hides non-chat models.
- GLM-5.3-Flash supports streaming, tool calling and separate reasoning output → tool mode, no fallback needed.
- Reasoning used up the 1500-token budget → raised to 6000, "think briefly" in the prompt, clear error if it still happens.
- The model guessed which string carries which note → the engine now provides fingerings and the prompt
  lists the current voicing string by string.
- Follow-up questions drifted to an older chord in the history → suggestions name their subject and the
  prompt says the on-screen context wins.
- 1Password: `op run` asks for approval per process → `npm run dev:1password` keeps one session and
  reloads code changes.
