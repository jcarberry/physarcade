// PA.Audio: soft lo-fi arcade sounds, all synthesized with WebAudio. Every call is safe before unlock and in node.
(function () {
  const PA = globalThis.PA = globalThis.PA || {};

  // ---- tunables ----
  const KEY = 'physarcade.muted';
  const MASTER = 0.7;          // applied after the limiter
  const MAX_VOICES = 12;
  const MIN_GAP = { thud: 0.04, clink: 0.06, tick: 0.03 };   // physics contacts can fire many times a frame
  const PRIORITY = { thud: 0, clink: 0, tick: 0, grab: 1, slip: 1, start: 2, delivered: 2, over: 2, combo: 2, crumble: 1 };
  const MOTOR = {
    // wave, base Hz, Hz added at full level, lowpass Hz, peak gain
    trolley: { type: 'sawtooth', f: 48, df: 34, cut: 320, gain: 0.07 },
    winch: { type: 'square', f: 82, df: 55, cut: 520, gain: 0.045 },
    // looped noise: here f and df move a bandpass instead of a pitch
    spray: { type: 'noise', f: 1500, df: 2300, q: 0.6, gain: 0.11 },
    patter: { type: 'noise', f: 420, df: 500, q: 0.9, gain: 0.22 },
  };
  const MOTOR_TAU = 0.04;      // smoothing time constant: no clicks on start or stop

  let muted = false;
  try { muted = globalThis.localStorage.getItem(KEY) === '1'; } catch (e) { /* no storage */ }

  let ctx = null, bus, master, noise, watching = false;
  let voices = [], lastPlay = {}, motors = {};

  const clamp01 = (v, d) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d;

  function build(context) {
    ctx = context;
    voices = []; lastPlay = {}; motors = {};
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.15;
    bus = ctx.createGain();
    bus.connect(limiter); limiter.connect(master); master.connect(ctx.destination);
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  // ---- building blocks: each sound adds sources into the voice v ----
  function envelope(v, t, peak, attack, dur) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(v.out);
    return g;
  }
  function start(v, src, t, dur) {
    src.start(t);
    src.stop(t + dur + 0.02);
    v.sources.push(src);
    v.end = Math.max(v.end, t + dur + 0.02);
  }
  function filter(type, freq, q, to) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    f.connect(to);
    return f;
  }
  // pitched note, optionally gliding to f1 and softened by a lowpass
  function tone(v, { type = 'sine', f, f1, at = 0, dur, peak, attack = 0.005, cut }) {
    const t = v.t + at, o = ctx.createOscillator(), g = envelope(v, t, peak, attack, dur);
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    o.connect(cut ? filter('lowpass', cut, 0.7, g) : g);
    start(v, o, t, dur);
    return o;
  }
  function hiss(v, { type = 'lowpass', freq, q = 0.7, at = 0, dur, peak, attack = 0.003 }) {
    const t = v.t + at, s = ctx.createBufferSource();
    s.buffer = noise;
    s.connect(filter(type, freq, q, envelope(v, t, peak, attack, dur)));
    start(v, s, t, dur);
  }

  const SOUNDS = {
    thud(v, p) {
      hiss(v, { freq: 350 + 900 * p, dur: 0.09 + 0.07 * p, peak: 0.12 + 0.5 * p });
      tone(v, { f: 105 + 30 * p, f1: 45, dur: 0.14 + 0.08 * p, peak: 0.15 + 0.5 * p });
    },
    clink(v, p) {
      const j = 0.94 + Math.random() * 0.12, a = 0.06 + 0.2 * p;
      tone(v, { f: 1870 * j, dur: 0.13, peak: a, attack: 0.001 });
      tone(v, { f: 2790 * j, dur: 0.09, peak: a * 0.6, attack: 0.001 });
      tone(v, { type: 'triangle', f: 4230 * j, dur: 0.05, peak: a * 0.4, attack: 0.001 });
      hiss(v, { type: 'highpass', freq: 3500, dur: 0.015, peak: a * 0.5, attack: 0.001 });
    },
    grab(v, p) {
      hiss(v, { freq: 900, dur: 0.07, peak: 0.1 + 0.15 * p });
      tone(v, { type: 'triangle', f: 250, f1: 520, dur: 0.11, peak: 0.15 + 0.2 * p, attack: 0.012 });
    },
    slip(v, p) {
      const a = 0.14 + 0.16 * p;
      tone(v, { type: 'triangle', f: 430, f1: 400, dur: 0.16, peak: a, attack: 0.02, cut: 1400 });
      const o = tone(v, { type: 'sawtooth', f: 370, f1: 220, at: 0.15, dur: 0.42, peak: a * 0.8, attack: 0.04, cut: 800 });
      const lfo = ctx.createOscillator(), depth = ctx.createGain();   // a little wobble makes it sound sorry
      lfo.frequency.value = 7; depth.gain.value = 9;
      lfo.connect(depth); depth.connect(o.frequency);
      start(v, lfo, v.t + 0.15, 0.42);
    },
    combo(v, p) {                                // p = how high the multiplier is: each level a whole tone up
      const f = 440 * Math.pow(2, Math.round(p * 7) / 6);
      [1, 1.5, 2].forEach((m, i) => tone(v, { type: 'square', f: f * m, at: 0.28 + i * 0.05, dur: 0.09, peak: 0.05 + 0.04 * p, cut: 3200 }));
    },
    crumble(v, p) {
      [220, 174.6, 130.8].forEach((f, i) => tone(v, { type: 'square', f, at: i * 0.06, dur: 0.1, peak: 0.05 + 0.03 * p, cut: 900 }));
    },
    delivered(v, p) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone(v, { type: 'square', f, at: i * 0.075, dur: i === 3 ? 0.35 : 0.13, peak: 0.1 + 0.08 * p, cut: 2600 }));
      tone(v, { f: 2093, at: 0.3, dur: 0.3, peak: 0.05 });
    },
    tick(v, p) {
      tone(v, { type: 'square', f: 1150, dur: 0.03, peak: 0.08 + 0.1 * p, attack: 0.001, cut: 3000 });
    },
    start(v, p) {
      [392, 523.25, 783.99].forEach((f, i) =>
        tone(v, { type: 'square', f, at: i * 0.09, dur: i === 2 ? 0.22 : 0.08, peak: 0.1 + 0.08 * p, cut: 2200 }));
    },
    over(v, p) {
      [392, 329.63, 261.63, 196].forEach((f, i) =>
        tone(v, { type: 'triangle', f, f1: i === 3 ? f * 0.94 : undefined, at: i * 0.16, dur: i === 3 ? 0.55 : 0.18,
          peak: 0.18 + 0.14 * p, attack: 0.012 }));
    },
  };

  function release(v) {
    try { v.out.disconnect(); } catch (e) { /* already gone */ }
  }
  function cull(v, now) {   // fade a stolen voice out quickly rather than cutting it
    v.out.gain.setTargetAtTime(0, now, 0.008);
    for (const s of v.sources) try { s.stop(now + 0.05); } catch (e) { /* already stopped */ }
  }
  // Returns false when every voice is busy with something at least as important.
  function makeRoom(priority, now) {
    voices = voices.filter(v => v.end > now || (release(v), false));
    if (voices.length < MAX_VOICES) return true;
    const i = voices.findIndex(v => v.priority < priority);   // oldest of the lesser ones
    if (i < 0) return false;
    cull(voices[i], now);
    voices.splice(i, 1);
    return true;
  }

  function quiet() {
    for (const k in motors) motor(k, 0);
  }
  function watchPage() {   // rAF stops in hidden tabs, so nobody would turn the motors off
    if (watching || typeof document === 'undefined') return;
    watching = true;
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) { quiet(); resume('suspend'); } else resume('resume');
    });
  }
  function resume(how = 'resume') {
    try { const p = ctx[how](); if (p && p.catch) p.catch(() => {}); } catch (e) { /* closed */ }
  }

  function unlock() {
    try {
      if (!ctx) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return;
        build(new AC());
        watchPage();
      }
      if (ctx.state === 'suspended') resume();
    } catch (e) { ctx = null; }
  }

  function play(name, power = 1) {
    if (!ctx || muted || !Object.prototype.hasOwnProperty.call(SOUNDS, name)) return;
    if (ctx.state === 'closed' || (typeof document !== 'undefined' && document.hidden)) return;
    try {
      const now = ctx.currentTime, p = clamp01(power, 1);
      if (MIN_GAP[name] && now - lastPlay[name] < MIN_GAP[name]) return;
      if (!makeRoom(PRIORITY[name], now)) return;
      lastPlay[name] = now;
      const v = { out: ctx.createGain(), sources: [], t: now + 0.005, end: now, priority: PRIORITY[name] };
      v.out.connect(bus);
      voices.push(v);
      SOUNDS[name](v, p);
    } catch (e) { /* sound must never break the game */ }
  }

  function motor(kind, level) {
    const spec = Object.prototype.hasOwnProperty.call(MOTOR, kind) && MOTOR[kind];
    if (!ctx || !spec) return;
    const l = muted ? 0 : clamp01(level, 0);
    try {
      let m = motors[kind];
      if (!m) {
        if (!l) return;
        const g = ctx.createGain();
        let o, src;                                // o: whatever carries the frequency
        g.gain.value = 0;
        if (spec.type === 'noise') {
          src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
          src.connect(o = filter('bandpass', spec.f, spec.q, g));
        } else {
          src = o = ctx.createOscillator();
          o.type = spec.type; o.frequency.value = spec.f;
          o.connect(filter('lowpass', spec.cut, 0.8, g));
        }
        g.connect(bus);
        src.start();
        m = motors[kind] = { o, g, level: 0 };
      }
      // called every frame: only schedule real changes so automation events do not pile up
      if (Math.abs(l - m.level) < 0.01 && (l === 0) === (m.level === 0)) return;
      m.level = l;
      const now = ctx.currentTime;
      m.g.gain.setTargetAtTime(l ? spec.gain * (0.4 + 0.6 * l) : 0, now, MOTOR_TAU);
      m.o.frequency.setTargetAtTime(spec.f + spec.df * l, now, MOTOR_TAU * 2);
    } catch (e) { /* ignore */ }
  }

  PA.Audio = {
    unlock, play, motor,
    get muted() { return muted; },
    set muted(value) {
      muted = !!value;
      try { globalThis.localStorage.setItem(KEY, muted ? '1' : '0'); } catch (e) { /* no storage */ }
      if (!ctx) return;
      if (muted) quiet();
      try { master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, 0.015); } catch (e) { /* ignore */ }
    },
    names: Object.keys(SOUNDS),
    // test hooks: use a given (fake or offline) context, and see how many voices are live
    _attach(context) { build(context); },
    _voices: () => voices.length,
    MAX_VOICES,
  };
  if (typeof module !== 'undefined') module.exports = PA;
})();
