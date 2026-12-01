// Plucked-string synth: an extended Karplus–Strong string model with
// two polarizations, pick-position filtering, a resonant body and a small room.

let ctx = null;
let bus = null; // per-instrument input nodes
const cache = new Map();
const CACHE_LIMIT = 160;
let voices = []; // { src, gain, string, start }

// Rough acoustic character of each instrument.
const PROFILES = {
  guitar: {
    t60: 7.5, // sustain (seconds) of the low E; higher notes die faster
    t60Exp: 0.6,
    pickPos: 0.13, // where along the string it is plucked (fraction from the bridge)
    detune: 1.0011, // second polarization, ≈2 cents sharp → gentle beating
    noise: 0.35, // how much noise vs. smooth pluck shape in the excitation
    // Body modes: [frequency, boost, decay seconds]
    body: [[100, 2.2, 0.09], [204, 1.6, 0.06], [280, 1.0, 0.05], [390, 0.8, 0.035], [520, 0.5, 0.03], [770, 0.35, 0.02]],
    tone: 5200,
    level: 0.8,
  },
  ukulele: {
    t60: 3.2,
    t60Exp: 0.5,
    pickPos: 0.22, // plucked over the sound hole with a finger: softer, rounder
    detune: 1.0008,
    noise: 0.2,
    body: [[250, 2.0, 0.05], [420, 1.4, 0.04], [610, 0.9, 0.03], [920, 0.5, 0.02]],
    tone: 4200,
    level: 0.9,
  },
};

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    comp.connect(ctx.destination);

    const mix = ctx.createGain();
    mix.connect(comp);

    // Small room: dry + a little convolution reverb.
    const room = ctx.createConvolver();
    room.buffer = roomImpulse(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    const roomIn = ctx.createGain();
    roomIn.connect(room).connect(wet).connect(comp);
    mix.connect(roomIn);

    bus = {};
    for (const [id, p] of Object.entries(PROFILES)) {
      const body = ctx.createConvolver();
      body.normalize = false;
      body.buffer = bodyImpulse(ctx, p.body);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = p.tone;
      tone.Q.value = 0.5;
      const level = ctx.createGain();
      level.gain.value = p.level;
      body.connect(tone).connect(level).connect(mix);
      bus[id] = body;
    }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Body resonance: a direct impulse plus a few decaying sine modes. */
function bodyImpulse(c, modes) {
  const sr = c.sampleRate;
  const len = Math.floor(sr * 0.35);
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  d[0] = 1;
  for (const [f, boost, decay] of modes) {
    // Peak gain of a damped sinusoid ≈ amp * decay * sr / 2, so scale to the desired boost.
    const amp = boost / ((decay * sr) / 2);
    const w = (2 * Math.PI * f) / sr;
    for (let i = 1; i < len; i++) d[i] += amp * Math.sin(w * i) * Math.exp(-i / (decay * sr));
  }
  return buf;
}

/** A short, dark stereo room tail. */
function roomImpulse(c) {
  const sr = c.sampleRate;
  const len = Math.floor(sr * 1.6);
  const buf = c.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = t < 0.012 ? 0 : Math.exp(-(t - 0.012) / 0.32);
      lp += 0.35 * (Math.random() * 2 - 1 - lp); // darker tail
      d[i] = lp * env * 0.6;
    }
  }
  return buf;
}

/** Run one Karplus–Strong string into `out` (adds to it). */
function ksString(out, sr, freq, exc, t60) {
  const len = out.length;
  const period = sr / freq;
  // Loop delay = N + 0.5 (averaging filter) + frac (allpass tuning) = period
  let N = Math.floor(period - 0.5);
  let frac = period - 0.5 - N;
  if (frac < 0.1) {
    N -= 1;
    frac += 1;
  }
  const C = (1 - frac) / (1 + frac);
  const g = Math.pow(10, -3 / (t60 * freq)); // loop gain per period for the wanted sustain

  const y = new Float32Array(len);
  for (let i = 0; i <= N && i < len; i++) y[i] = exc[Math.floor((i / (N + 1)) * exc.length)];
  let apX = 0;
  let apY = 0;
  for (let i = N + 1; i < len; i++) {
    const lp = g * 0.5 * (y[i - N] + y[i - N - 1]);
    const ap = C * lp + apX - C * apY;
    apX = lp;
    apY = ap;
    y[i] = ap;
  }
  for (let i = 0; i < len; i++) out[i] += y[i];
}

/** Render one plucked note. `hard` = a firmer, brighter pluck. */
function pluck(instId, midi, hard) {
  const key = `${instId}:${midi}:${hard ? 1 : 0}`;
  if (cache.has(key)) {
    const b = cache.get(key);
    cache.delete(key);
    cache.set(key, b); // LRU refresh
    return b;
  }
  const c = audio();
  const p = PROFILES[instId];
  const sr = c.sampleRate;
  const freq = midiToFreq(midi);
  const t60 = Math.max(0.9, p.t60 * Math.pow(82.4 / freq, p.t60Exp));
  const len = Math.floor(sr * Math.min(5, t60 * 0.75 + 0.4));

  // Excitation: a triangular pluck shape (string pulled at pickPos) blended with filtered noise,
  // then a comb filter that removes the harmonics with a node at the pluck point.
  const L = Math.max(4, Math.round(sr / freq));
  const exc = new Float32Array(L);
  const pp = p.pickPos;
  const cutoff = hard ? 0.55 : 0.3;
  let lp = 0;
  for (let i = 0; i < L; i++) {
    const x = i / L;
    const tri = x < pp ? x / pp : (1 - x) / (1 - pp);
    lp += cutoff * (Math.random() * 2 - 1 - lp);
    exc[i] = (1 - p.noise) * tri + p.noise * lp * 2;
  }
  const M = Math.max(1, Math.round(pp * L));
  const combed = new Float32Array(L);
  for (let i = 0; i < L; i++) combed[i] = exc[i] - 0.9 * exc[(i - M + L) % L];
  let mean = 0;
  for (let i = 0; i < L; i++) mean += combed[i];
  mean /= L;
  for (let i = 0; i < L; i++) combed[i] -= mean;
  // Soften the excitation further for gentle plucks.
  if (!hard) for (let i = 1; i < L; i++) combed[i] = 0.6 * combed[i] + 0.4 * combed[i - 1];

  // Two polarizations of the same string: slightly detuned, the second dies faster.
  const out = new Float32Array(len);
  ksString(out, sr, freq, combed, t60);
  const second = new Float32Array(len);
  ksString(second, sr, freq * p.detune, combed, t60 * 0.55);
  for (let i = 0; i < len; i++) out[i] = 0.62 * out[i] + 0.38 * second[i];

  // Tiny attack ramp (finger/pick contact) and tail fade, then normalize.
  const attack = Math.floor(sr * 0.0015);
  const fade = Math.floor(sr * 0.4);
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  const norm = peak ? 0.32 / peak : 0;
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const a = i < attack ? i / attack : 1;
    const f = i > len - fade ? (len - i) / fade : 1;
    d[i] = out[i] * norm * a * f;
  }

  cache.set(key, buf);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return buf;
}

let pickNoise = null;
/** The faint "tick" of a pick or nail on the string. */
function pickClick(c) {
  if (pickNoise) return pickNoise;
  const sr = c.sampleRate;
  const len = Math.floor(sr * 0.012);
  pickNoise = c.createBuffer(1, len, sr);
  const d = pickNoise.getChannelData(0);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const r = Math.random() * 2 - 1;
    d[i] = (r - prev) * Math.exp(-i / (sr * 0.002)); // high-passed, very short
    prev = r;
  }
  return pickNoise;
}

/** Current audio clock, for scheduling ahead. */
export function audioNow() {
  return audio().currentTime;
}

/** Stop everything (quick fade), including notes scheduled for later. */
export function stopAll() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const v of voices) {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, 0.02);
    try {
      v.src.stop(t + 0.15);
    } catch {
      /* already stopped */
    }
  }
  voices = [];
}

/** Fade out ringing strings at time t (a hand or the next pluck stopping them). */
function damp(t, strings) {
  for (const v of voices) {
    if (v.start >= t || v.damped) continue;
    if (strings && !strings.has(v.string)) continue;
    v.gain.gain.setTargetAtTime(0, t, strings ? 0.012 : 0.04);
    v.damped = true;
  }
}

/**
 * Play notes given in string order (low → high, null = not played).
 * options:
 *   inst       'guitar' | 'ukulele'
 *   mode       'strum' | 'arpeggio'
 *   direction  'down' | 'up' (up strokes catch only the higher strings)
 *   velocity   0..1
 *   at         seconds from now
 *   dampAll    true: silence every ringing string first (a chord change); false: only re-plucked strings
 * Returns roughly how long the chord rings, in seconds.
 */
export function playChord(notes, { inst = 'guitar', mode = 'strum', direction = 'down', velocity = 0.9, at = 0, dampAll = true } = {}) {
  const c = audio();
  const p = PROFILES[inst];
  const n = notes.length;
  let order = notes.map((m, i) => (m === null || m === undefined ? null : i)).filter((i) => i !== null);
  if (direction === 'up') order = order.reverse().slice(0, Math.max(3, Math.ceil(order.length * 0.6)));

  const start = c.currentTime + 0.03 + at;
  damp(start, dampAll ? null : new Set(order));

  // A real strum isn't evenly spaced: vary the speed and add a little jitter.
  const speed = mode === 'arpeggio' ? 0.2 : (inst === 'ukulele' ? 0.016 : 0.013) * (0.8 + Math.random() * 0.5);
  order.forEach((s, k) => {
    const t = start + k * speed + (Math.random() - 0.5) * (mode === 'arpeggio' ? 0.02 : 0.005);
    // Downstrokes lose a little energy as they cross the strings; upstrokes are lighter.
    let vel = velocity * (0.85 + Math.random() * 0.15);
    vel *= direction === 'down' ? 1 - k * 0.025 : 0.7;
    const hard = vel > 0.62 || direction === 'up';

    const src = c.createBufferSource();
    src.buffer = pluck(inst, notes[s], hard);
    src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.0012; // ±1 cent of human imperfection

    const gain = c.createGain();
    gain.gain.value = Math.pow(vel, 1.4);
    const pan = c.createStereoPanner();
    pan.pan.value = n > 1 ? ((s / (n - 1)) - 0.5) * 0.5 : 0;
    src.connect(gain).connect(pan).connect(bus[inst]);
    src.start(t);
    const voice = { src, gain, string: s, start: t };
    voices.push(voice);
    src.onended = () => {
      voices = voices.filter((v) => v !== voice);
    };

    // Pick / nail noise
    const click = c.createBufferSource();
    click.buffer = pickClick(c);
    const cg = c.createGain();
    cg.gain.value = (inst === 'ukulele' ? 0.03 : 0.06) * vel;
    click.connect(cg).connect(pan);
    click.start(t);
  });

  return 0.03 + order.length * speed + (mode === 'arpeggio' ? 1.4 : 1.6);
}
