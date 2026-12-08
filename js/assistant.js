// Assistant panel: chat UI that streams answers from /api/assistant/chat and links them back into the app.

import { renderMarkdown, prettyChord } from './markdown.js';
import { parseChord } from './chords.js';
import { INTERVALS, getType, mod, parseNote } from './theory.js';
import { INSTRUMENTS, describeVoicing, instrumentName } from './voicings.js';
import { renderBox } from './fretboard.js';
import { applyTranslations, t } from './locale.js';

const HISTORY_KEY = '1chord:assistant:history';
const SETTINGS_KEY = '1chord:assistant:settings';
const WIDTH_KEY = '1chord:assistant:width';
const DEFAULT_WIDTH = 440;
const MIN_WIDTH = 320;
const MAX_HISTORY = 40;

// Pills above an answer saying which music tools the model used (assistant.tool.<name> in the locale files).
const TOOLS = ['chord_info', 'find_voicings', 'key_chords', 'build_progression'];
function toolLabel({ name, args = {} }) {
  if (!TOOLS.includes(name)) return name;
  return t(`assistant.tool.${name}`, {
    chord: typeof args.chord === 'string' ? prettyChord(args.chord) : '',
    instrument: INSTRUMENTS[args.instrument] ? args.instrument : '',
    key: keyLabel(args.key, args.quality),
  });
}

/** "C major" / "C-Dur" from a root and a quality; empty when there is no root. */
function keyLabel(root, quality) {
  if (typeof root !== 'string' || !root) return '';
  return t('key.name', { root: prettyChord(root), quality: quality === 'minor' ? 'minor' : quality === 'major' ? 'major' : '' }).trim();
}

/**
 * @param {object} app
 * @param {() => object} app.getContext          snapshot of what the user sees
 * @param {(symbol: string) => void} app.openChord
 * @param {(instId: string, symbol: string, frets: Array) => void} app.openVoicing
 * @param {(instId: string, frets: Array) => void} app.playVoicing
 */
export function createAssistant(app) {
  const el = buildDom();
  document.body.append(el.panel, el.fab);

  let messages = load(HISTORY_KEY, []).filter((m) => m && (m.role === 'user' || m.role === 'assistant'));
  let settings = load(SETTINGS_KEY, {});
  let providers = null; // from the server
  let busy = null; // { controller, reply }
  let lastQuestion = '';

  // ------------------------------------------------------------ providers & settings

  async function loadProviders() {
    try {
      const res = await fetch('/api/assistant/providers');
      if (!res.ok) throw new Error();
      providers = await res.json();
    } catch {
      providers = { error: t('assistant.unreachable') };
    }
    renderSettings();
    renderAll();
  }

  function currentProvider() {
    if (!providers?.providers) return null;
    const list = providers.providers;
    return list.find((p) => p.id === settings.provider && p.configured) || list.find((p) => p.id === providers.defaultProvider) || list[0];
  }

  async function renderSettings() {
    const p = currentProvider();
    const { providerSel, modelSel } = el;
    providerSel.replaceChildren(
      ...(providers?.providers || []).map((x) => new Option(x.configured ? x.name : t('assistant.provider.notSetUp', { name: x.name }), x.id, false, x.id === p?.id)),
    );
    modelSel.replaceChildren(new Option(settings.model || p?.defaultModel || '—', settings.model || p?.defaultModel || ''));
    if (!p?.configured) return;
    try {
      const res = await fetch(`/api/assistant/models?provider=${encodeURIComponent(p.id)}`);
      const { models = [] } = await res.json();
      const chosen = models.includes(settings.model) ? settings.model : models.includes(p.defaultModel) ? p.defaultModel : models[0];
      modelSel.replaceChildren(...models.map((m) => new Option(m, m, false, m === chosen)));
    } catch {
      /* keep the default model */
    }
  }

  el.providerSel.addEventListener('change', () => {
    settings = { provider: el.providerSel.value };
    save(SETTINGS_KEY, settings);
    renderSettings();
    renderAll();
  });
  el.modelSel.addEventListener('change', () => {
    settings = { ...settings, provider: currentProvider()?.id, model: el.modelSel.value };
    save(SETTINGS_KEY, settings);
    renderFoot();
  });

  // ------------------------------------------------------------ sending

  async function ask(text) {
    text = text.trim();
    if (!text || busy) return;
    const p = currentProvider();
    if (!p?.configured) return renderAll();
    lastQuestion = text;
    messages.push({ role: 'user', content: text });
    const reply = { role: 'assistant', content: '', reasoning: '', tools: [], attachments: [], pending: true };
    messages.push(reply);
    busy = { controller: new AbortController(), reply };
    el.input.value = '';
    autosize();
    renderAll();

    const history = messages
      .slice(0, -1)
      .filter((m) => m.content && !m.error)
      .map((m) => ({ role: m.role, content: apiContent(m) }));
    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: p.id, model: settings.model || undefined, messages: history, context: app.getContext() }),
        signal: busy.controller.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { setupHint: data.setupHint });
      }
      for await (const { event, data } of readSse(res.body)) {
        if (event === 'text') reply.content += data.text;
        else if (event === 'reasoning') reply.reasoning += data.text;
        else if (event === 'tool') {
          reply.tools.push({ name: data.name, args: data.args, ok: data.ok });
          if (data.ui) reply.attachments.push(data.ui);
        } else if (event === 'status') reply.status = data.waiting ? t('assistant.waiting', { seconds: data.waiting }) : '';
        else if (event === 'error') reply.error = data;
        scheduleReplyRender(reply);
      }
    } catch (err) {
      if (err.name !== 'AbortError') reply.error = { code: 'client', message: err.message, setupHint: err.setupHint };
      else reply.stopped = true;
    } finally {
      reply.pending = false;
      reply.status = '';
      if (!reply.content && !reply.error && !reply.stopped) reply.error = { code: 'empty', message: t('assistant.error.empty') };
      busy = null;
      persist();
      renderAll();
      if (!isNarrow()) el.input.focus();
    }
  }

  /** Text sent to the model for earlier answers: include the shapes that were shown, for follow-ups. */
  function apiContent(m) {
    if (m.role !== 'assistant' || !m.attachments?.length) return m.content;
    const shown = m.attachments
      .flatMap((a) => a.chords.map((c) => `${c.chord} ${c.frets.map((f) => (f === null ? 'x' : f)).join('-')}`))
      .join(', ');
    return `${m.content}\n\n[Diagrams shown to the user (${m.attachments[0].instrument}): ${shown}]`;
  }

  function stop() {
    busy?.controller.abort();
  }

  // ------------------------------------------------------------ rendering

  let rafPending = null;
  function scheduleReplyRender(reply) {
    if (rafPending) return;
    rafPending = requestAnimationFrame(() => {
      rafPending = null;
      const node = el.log.querySelector('.as-msg.pending');
      if (node) node.replaceWith(messageNode(reply));
      else renderLog();
      stickToBottom();
    });
  }

  function renderAll() {
    renderContext();
    renderLog();
    renderSuggestions();
    renderFoot();
    const ready = currentProvider()?.configured;
    el.input.disabled = !ready;
    el.send.textContent = busy ? '■' : '↑';
    el.send.title = busy ? t('assistant.stop') : t('assistant.send.title');
    el.send.classList.toggle('stop', !!busy);
    el.send.disabled = !ready && !busy;
    el.clear.disabled = !messages.length || !!busy;
  }

  function renderContext() {
    const ctx = app.getContext();
    const inst = INSTRUMENTS[ctx.instrument] ? instrumentName(t, INSTRUMENTS[ctx.instrument]) : '';
    let about = t('assistant.about.general');
    const p = ctx.progression;
    if (ctx.view === 'progressions' && p) {
      about = t('assistant.about.progression', { name: t(`progression.${p.id}.name`), key: keyLabel(p.root, p.quality) });
    } else if (ctx.chord) {
      about = ctx.voicing
        ? t('assistant.about.voicing', { chord: prettyChord(ctx.chord), index: ctx.voicing.index, count: ctx.voicing.count })
        : prettyChord(ctx.chord);
    }
    el.context.innerHTML = '<span></span> <b></b> <span class="as-ctx-inst"></span>';
    el.context.querySelector('span').textContent = t('assistant.about');
    el.context.querySelector('b').textContent = about;
    el.context.querySelector('.as-ctx-inst').textContent = `· ${inst}`;
  }

  function renderLog() {
    el.log.replaceChildren();
    if (providers?.error) {
      el.log.append(note('warn', providers.error));
      return;
    }
    const p = currentProvider();
    if (providers && p && !p.configured) {
      // The setup hint comes from the server and is for whoever runs the app: it stays English.
      el.log.append(note('warn', `${t('assistant.notSetUp', { name: p.name })} ${p.setupHint}`));
    }
    if (!messages.length) {
      el.log.append(note('intro', t('assistant.intro')));
    }
    for (const m of messages) el.log.append(messageNode(m));
    stickToBottom(true);
  }

  function messageNode(m) {
    const node = document.createElement('div');
    node.className = `as-msg from-${m.role}${m.pending ? ' pending' : ''}`;
    if (m.role === 'user') {
      node.textContent = m.content;
      return node;
    }
    if (m.tools?.length) {
      const tools = document.createElement('div');
      tools.className = 'as-tools';
      for (const tool of m.tools) {
        const pill = document.createElement('span');
        pill.className = 'as-tool' + (tool.ok ? '' : ' failed');
        pill.textContent = toolLabel(tool);
        tools.append(pill);
      }
      node.append(tools);
    }
    if (m.reasoning) {
      const d = document.createElement('details');
      d.className = 'as-reasoning';
      d.innerHTML = '<summary></summary><div></div>';
      d.querySelector('summary').textContent = m.pending && !m.content ? t('assistant.thinking') : t('assistant.thoughtProcess');
      d.querySelector('div').textContent = m.reasoning;
      node.append(d);
    }
    if (m.content) {
      const body = document.createElement('div');
      body.className = 'as-body';
      body.innerHTML = renderMarkdown(m.content);
      node.append(body);
    } else if (m.pending && !m.reasoning) {
      node.append(Object.assign(document.createElement('div'), { className: 'as-typing', innerHTML: '<i></i><i></i><i></i>' }));
    }
    for (const a of m.attachments || []) node.append(diagramsNode(a));
    if (m.status) node.append(Object.assign(document.createElement('div'), { className: 'as-status', textContent: m.status }));
    if (m.stopped) node.append(Object.assign(document.createElement('div'), { className: 'as-status', textContent: t('assistant.stopped') }));
    if (m.error) node.append(errorNode(m.error));
    return node;
  }

  function diagramsNode(a) {
    const row = document.createElement('div');
    row.className = 'as-diagrams';
    const I = INSTRUMENTS[a.instrument] || INSTRUMENTS.guitar;
    for (const c of a.chords) {
      const parsed = parseChord(c.chord);
      if (!parsed) continue;
      const type = getType(parsed.quality, parsed.typeId);
      const card = document.createElement('div');
      card.className = 'as-diagram';
      card.innerHTML = `${c.roman ? '<div class="roman"></div>' : ''}<div class="as-dsym"></div><svg class="box"></svg><div class="as-dlabel"></div>
        <div class="as-dactions"><button type="button" class="as-dplay">▶</button><button type="button" class="as-dopen"></button></div>`;
      if (c.roman) card.querySelector('.roman').textContent = c.roman;
      card.querySelector('.as-dsym').textContent = prettyChord(c.chord);
      // Answers saved before the server sent `position` only have the English label.
      card.querySelector('.as-dlabel').textContent = Number.isInteger(c.position) ? describeVoicing(I, c, t) : c.label;
      card.querySelector('.as-dplay').title = t('common.play');
      card.querySelector('.as-dopen').textContent = t('common.open');
      renderBox(card.querySelector('svg'), I, { frets: c.frets, tones: toneList(I, parsed, type, c.frets), barre: null }, type);
      card.querySelector('.as-dplay').addEventListener('click', () => app.playVoicing(I.id, c.frets));
      card.querySelector('.as-dopen').addEventListener('click', () => app.openVoicing(I.id, c.chord, c.frets));
      row.append(card);
    }
    if (a.kind === 'progression' && a.chords.length > 1) {
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'as-play-all';
      all.textContent = `▶ ${t('assistant.playAll')}`;
      all.addEventListener('click', () => a.chords.forEach((c, i) => setTimeout(() => app.playVoicing(I.id, c.frets), i * 1400)));
      row.append(all);
    }
    return row;
  }

  function errorNode(err) {
    const box = document.createElement('div');
    box.className = 'as-error';
    let text = errorText(err);
    box.innerHTML = renderMarkdown(text + (err.setupHint ? `\n\n${err.setupHint}` : ''));
    if (lastQuestion && messages[messages.length - 1]?.error === err) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'as-retry';
      retry.textContent = t('assistant.retry');
      retry.addEventListener('click', () => {
        messages.splice(-2, 2);
        ask(lastQuestion);
      });
      box.append(retry);
    }
    return box;
  }

  /**
   * Error message in the user's language, by error code. The server's English message is kept for
   * codes the app doesn't know, and for auth errors (it names the provider and the HTTP status).
   */
  function errorText(err) {
    switch (err.code) {
      case 'rate_limited':
        return err.retryAfter ? t('assistant.error.rateLimitedIn', { seconds: err.retryAfter }) : t('assistant.error.rateLimited');
      case 'auth':
        return `${err.message} ${t('assistant.error.checkKey')}`;
      case 'timeout':
      case 'network':
      case 'empty':
        return t(`assistant.error.${err.code}`);
      default:
        return err.message || t('assistant.error.generic');
    }
  }

  function note(kind, md) {
    const n = document.createElement('div');
    n.className = `as-note ${kind}`;
    n.innerHTML = renderMarkdown(md);
    return n;
  }

  function renderSuggestions() {
    const items = suggestions(app.getContext(), messages.length > 0);
    el.suggestions.replaceChildren(
      ...items.map((q) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'as-suggestion';
        b.textContent = q;
        b.addEventListener('click', () => ask(q));
        return b;
      }),
    );
    el.suggestions.hidden = !currentProvider()?.configured || !!busy;
  }

  function renderFoot() {
    const p = currentProvider();
    el.foot.textContent = p?.configured ? t('assistant.foot', { provider: p.name, model: settings.model || p.defaultModel }) : '';
  }

  function stickToBottom(force) {
    const nearBottom = el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 120;
    if (force || nearBottom) el.log.scrollTop = el.log.scrollHeight;
  }

  function persist() {
    messages = messages.slice(-MAX_HISTORY);
    save(
      HISTORY_KEY,
      messages.map(({ pending, status, ...m }) => m),
    );
  }

  // ------------------------------------------------------------ open / close

  function open() {
    el.panel.hidden = false;
    document.body.classList.add('assistant-open');
    el.fab.setAttribute('aria-expanded', 'true');
    if (!providers) loadProviders();
    renderAll();
    if (!isNarrow()) el.input.focus();
  }

  function close() {
    el.panel.hidden = true;
    document.body.classList.remove('assistant-open');
    el.fab.setAttribute('aria-expanded', 'false');
    el.fab.focus();
  }

  const isOpen = () => !el.panel.hidden;

  // ------------------------------------------------------------ resizing

  const maxWidth = () => Math.max(MIN_WIDTH, Math.min(1000, Math.round(window.innerWidth * 0.7)));
  let width = load(WIDTH_KEY, DEFAULT_WIDTH);

  function setWidth(w, { persist = false } = {}) {
    width = Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, Number(w) || DEFAULT_WIDTH)));
    document.documentElement.style.setProperty('--as-width', `${width}px`);
    el.resizer.setAttribute('aria-valuenow', String(width));
    el.resizer.setAttribute('aria-valuemax', String(maxWidth()));
    if (persist) save(WIDTH_KEY, width);
  }
  setWidth(width);
  window.addEventListener('resize', () => setWidth(width));

  el.resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.resizer.setPointerCapture(e.pointerId);
    document.body.classList.add('as-resizing');
    // clientWidth excludes the page scrollbar, so the edge follows the pointer exactly.
    const move = (ev) => setWidth(document.documentElement.clientWidth - ev.clientX);
    const up = () => {
      el.resizer.removeEventListener('pointermove', move);
      el.resizer.removeEventListener('pointerup', up);
      el.resizer.removeEventListener('pointercancel', up);
      document.body.classList.remove('as-resizing');
      setWidth(width, { persist: true });
    };
    el.resizer.addEventListener('pointermove', move);
    el.resizer.addEventListener('pointerup', up);
    el.resizer.addEventListener('pointercancel', up);
  });
  el.resizer.addEventListener('dblclick', () => setWidth(DEFAULT_WIDTH, { persist: true }));
  el.resizer.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === 'ArrowLeft') setWidth(width + step, { persist: true });
    else if (e.key === 'ArrowRight') setWidth(width - step, { persist: true });
    else if (e.key === 'Home') setWidth(maxWidth(), { persist: true });
    else if (e.key === 'End') setWidth(MIN_WIDTH, { persist: true });
    else return;
    e.preventDefault();
  });

  // ------------------------------------------------------------ events

  el.fab.addEventListener('click', () => (isOpen() ? close() : open()));
  el.closeBtn.addEventListener('click', close);
  el.settingsBtn.addEventListener('click', () => {
    el.settings.hidden = !el.settings.hidden;
    el.settingsBtn.setAttribute('aria-expanded', String(!el.settings.hidden));
  });
  el.clear.addEventListener('click', () => {
    messages = [];
    persist();
    renderAll();
  });
  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy ? stop() : ask(el.input.value);
  });
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      busy ? null : ask(el.input.value);
    }
  });
  el.input.addEventListener('input', autosize);
  el.panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      busy ? stop() : close();
    }
  });
  el.log.addEventListener('click', (e) => {
    const chip = e.target.closest('.chord-chip');
    if (chip) app.openChord(chip.dataset.chord);
  });

  function autosize() {
    el.input.style.height = 'auto';
    el.input.style.height = Math.min(el.input.scrollHeight, 160) + 'px';
  }

  return {
    open,
    close,
    toggle: () => (isOpen() ? close() : open()),
    isOpen,
    /** Call when the app's selection changes. */
    refresh() {
      if (isOpen()) {
        renderContext();
        if (!busy) renderSuggestions();
      }
    },
    ask: (q) => {
      open();
      ask(q);
    },
  };
}

// ------------------------------------------------------------ helpers

/** Interval of each played string, for diagram colours. */
function toneList(inst, parsed, type, frets) {
  const rootPc = parseNote(parsed.root).pc;
  const byPc = new Map(type.tones.map((t) => [mod(rootPc + INTERVALS[t].semi, 12), t]));
  return frets.map((f, i) => (f === null ? null : byPc.get(mod(inst.tuning[i] + f, 12)) ?? null));
}

/**
 * Questions that fit what the user is looking at, in the user's language (they are sent as the question,
 * so the model answers in that language too). They name the subject: earlier messages may be about another chord.
 */
export function suggestions(ctx, hasHistory) {
  const chord = ctx.chord ? prettyChord(ctx.chord) : null;
  const p = ctx.progression;
  if (ctx.view === 'progressions' && p) {
    const key = keyLabel(p.root, p.quality);
    return [
      t('assistant.suggest.whyProgression', { key }),
      t('assistant.suggest.scale', { key }),
      t('assistant.suggest.moreInteresting', { key }),
      t('assistant.suggest.strumming'),
    ];
  }
  if (chord) {
    const list = [
      t('assistant.suggest.whySound', { chord }),
      t('assistant.suggest.goesWith', { chord }),
      t('assistant.suggest.playCleanly'),
      t('assistant.suggest.easier', { chord }),
    ];
    return hasHistory ? list.slice(1, 3) : list;
  }
  return [t('assistant.suggest.circle'), t('assistant.suggest.practise'), t('assistant.suggest.richer')];
}

/** Read Server-Sent Events from a fetch body. */
async function* readSse(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1] || 'message';
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (data) {
        try {
          yield { event, data: JSON.parse(data) };
        } catch {
          /* ignore malformed event */
        }
      }
    }
  }
}

function buildDom() {
  const panel = document.createElement('aside');
  panel.id = 'assistant';
  panel.className = 'assistant';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="as-resize" role="separator" aria-orientation="vertical" data-i18n-aria-label="assistant.resize.label"
      data-i18n-title="assistant.resize.title" tabindex="0" aria-valuemin="${MIN_WIDTH}"></div>
    <header class="as-head">
      <div class="as-title"><span class="as-spark">✦</span> <span data-i18n="assistant.title"></span></div>
      <div class="as-head-actions">
        <button type="button" class="as-icon as-settings-btn" data-i18n-title="assistant.settings" data-i18n-aria-label="assistant.settings" aria-expanded="false">⚙</button>
        <button type="button" class="as-icon as-clear" data-i18n-title="assistant.newConversation" data-i18n-aria-label="assistant.newConversation">⟲</button>
        <button type="button" class="as-icon as-close" data-i18n-title="assistant.close.title" data-i18n-aria-label="assistant.close">×</button>
      </div>
    </header>
    <div class="as-settings" hidden>
      <label><span data-i18n="assistant.provider"></span> <select class="as-provider"></select></label>
      <label><span data-i18n="assistant.model"></span> <select class="as-model"></select></label>
    </div>
    <div class="as-context"></div>
    <div class="as-log" role="log" aria-live="polite"></div>
    <div class="as-suggestions"></div>
    <form class="as-form">
      <textarea rows="1" data-i18n-placeholder="assistant.placeholder" data-i18n-aria-label="assistant.question"></textarea>
      <button type="submit" class="as-send" data-i18n-aria-label="assistant.send">↑</button>
    </form>
    <div class="as-foot"></div>`;
  applyTranslations(panel);
  panel.setAttribute('aria-label', t('assistant.label'));
  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'assistant-fab';
  fab.setAttribute('aria-controls', 'assistant');
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = '<span class="as-spark">✦</span> <span></span> <kbd>H</kbd>';
  fab.querySelector('span:not(.as-spark)').textContent = t('explore.ask');
  const q = (s) => panel.querySelector(s);
  return {
    panel,
    fab,
    log: q('.as-log'),
    context: q('.as-context'),
    suggestions: q('.as-suggestions'),
    form: q('.as-form'),
    input: q('textarea'),
    send: q('.as-send'),
    foot: q('.as-foot'),
    settings: q('.as-settings'),
    settingsBtn: q('.as-settings-btn'),
    providerSel: q('.as-provider'),
    modelSel: q('.as-model'),
    clear: q('.as-clear'),
    closeBtn: q('.as-close'),
    resizer: q('.as-resize'),
  };
}

const isNarrow = () => window.matchMedia('(max-width: 600px)').matches;

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: history just isn't kept */
  }
}
