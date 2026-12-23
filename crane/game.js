// Crane game shell: round rules, input, loop, audio cues. Sim, renderer and audio come in through PA.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const ROUND_TIME = 60, TIME_BONUS = 5;          // seconds; bonus per delivered toy
const TICK_FROM = 10;                           // last seconds that tick
const MAX_DT = 0.05;
const SPAWN_DELAY = 1.2;                        // pause before the pile is topped up, one toy at a time
const THUD_GAP = 0.09, CLINK_GAP = 0.12, MIN_HIT = 0.08;   // rate limit so a settling pile doesn't rattle
const SHAKE_FROM = 0.5, SHAKE_MAX = 3, SHAKE_DECAY = 12;   // thud power that shakes, px, px per second
const TROLLEY_REF = 84, WINCH_REF = 60;         // px/s that count as full motor level
const MOTOR_EASE = 14;                          // how fast the hum follows the motion
const MSG_TIME = 1.2;
const BEST_KEY = 'physarcade.crane.best';
const MENU_URL = '../index.html';

const DIRS = ['left', 'right', 'up', 'down'];
const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' };

const wireOut = sim => {
  if (sim.wireLength != null) return sim.wireLength;     // paid-out length, immune to swing and stretch
  const w = sim.wire;
  let n = 0;
  for (let i = 1; i < w.length; i++) n += Math.hypot(w[i].x - w[i - 1].x, w[i].y - w[i - 1].y);
  return n;
};

// env = { makeSim(seed), seed?, kinds, audio, storage, mute, touch, quit() }. No DOM in here, so node can drive it.
function createGame(env) {
  const audio = env.audio;
  let silent = !!env.mute;                      // ?mute must not overwrite the saved mute preference
  const play = (name, power) => { if (!silent && audio) audio.play(name, power); };
  const motor = (kind, level) => { if (audio) audio.motor(kind, silent ? 0 : level); };

  const input = { left: false, right: false, up: false, down: false, closed: false };
  const view = { t: 0, dt: 0, score: 0, best: 0, time: ROUND_TIME, state: 'ready', message: '', shake: 0 };
  const held = new Map();                       // source (key code / pointer) -> direction
  const kindOf = new Map();                     // toy id -> kind, in case 'delivered' only names an id
  let sim, pending, spawnT, msgT, tickAt, startBest, prevLen, winch, trolley, lastThud, lastClink, round = 0;

  try { view.best = Math.max(0, Math.floor(Number(env.storage.getItem(BEST_KEY)) || 0)); } catch (e) {}
  const saveBest = () => { try { env.storage.setItem(BEST_KEY, String(view.best)); } catch (e) {} };

  const idleMessage = () => view.state === 'ready' ? (env.touch ? 'Press a button to start' : 'Move to start')
    : view.state === 'over' ? (view.score > startBest ? 'New best ' + view.score + '! ' : 'Time up! ') + (env.touch ? 'Tap New round' : 'Press R') : '';
  const say = text => { view.message = text; msgT = MSG_TIME; };

  function sync() {
    for (const d of DIRS) input[d] = false;
    for (const d of held.values()) input[d] = true;
  }
  function restart() {
    // a fixed ?seed replays the same pile; otherwise every round gets a new one
    const seed = env.seed != null ? env.seed : (Math.random() * 0x7fffffff | 0) + round;
    round++;
    sim = env.makeSim(seed);
    pending = 0; spawnT = 0; msgT = 0; tickAt = TICK_FROM; startBest = view.best;
    prevLen = wireOut(sim); winch = trolley = 0; lastThud = lastClink = -1;
    input.closed = false;
    Object.assign(view, { dt: 0, score: 0, time: ROUND_TIME, state: 'ready', shake: 0 });
    view.message = idleMessage();
    kindOf.clear();
    for (const t of sim.toys) kindOf.set(t.id, t.kind);
  }
  function start() {
    if (view.state !== 'ready') return;
    view.state = 'play'; view.message = ''; msgT = 0;
    play('start');
  }
  function timeUp() {
    view.time = 0; view.state = 'over'; view.message = idleMessage(); msgT = 0;
    play('over');
  }

  // ---------- input ----------
  function press(dir, source) { held.set(source, dir); sync(); start(); }
  function release(source) { held.delete(source); sync(); }
  function toggle() { input.closed = !input.closed; start(); }
  function blur() { held.clear(); sync(); motor('trolley', 0); motor('winch', 0); winch = trolley = 0; }
  function toggleMute() {
    if (!audio) return;
    if (silent) { silent = false; audio.muted = false; } else audio.muted = !audio.muted;
    say(audio.muted ? 'Sound off' : 'Sound on');
  }
  // returns true when the event was ours, so the caller can preventDefault
  function keydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const c = e.code;
    if (KEYS[c]) {
      if (e.repeat) { held.set(c, KEYS[c]); sync(); } else press(KEYS[c], c);
      return true;
    }
    if (c === 'Space') { if (!e.repeat) toggle(); return true; }
    if (c === 'KeyR') { if (!e.repeat) restart(); return true; }
    if (c === 'KeyM') { if (!e.repeat) toggleMute(); return true; }
    if (c === 'Escape') { if (!e.repeat && env.quit) env.quit(); return true; }
    return false;
  }
  function keyup(e) { if (KEYS[e.code]) release(e.code); }

  // ---------- update ----------
  function kindFor(ev) {
    const t = ev.toy;
    if (t && typeof t === 'object') return t.kind;
    return ev.kind || kindOf.get(t);
  }
  function handle(ev) {
    const power = ev.power == null ? 1 : ev.power, now = view.t;
    if (ev.type === 'thud') {
      if (power >= SHAKE_FROM) view.shake = Math.max(view.shake, SHAKE_MAX * power);
      if (power >= MIN_HIT && now - lastThud >= THUD_GAP) { lastThud = now; play('thud', power); }
    } else if (ev.type === 'clink') {
      if (power >= MIN_HIT && now - lastClink >= CLINK_GAP) { lastClink = now; play('clink', power); }
    } else if (ev.type === 'grab' || ev.type === 'slip') {
      play(ev.type, power);
    } else if (ev.type === 'delivered') {
      play('delivered', power);
      if (!pending) spawnT = SPAWN_DELAY;
      pending++;
      if (view.state !== 'play') return;
      const k = env.kinds[kindFor(ev)], value = k ? k.value : 0;
      view.score += value; view.time += TIME_BONUS;
      tickAt = Math.min(TICK_FROM, Math.ceil(view.time) - 1);   // bonus time can lift us out of the countdown
      say('+' + value + '   +' + TIME_BONUS + 's');
      if (view.score > view.best) { view.best = view.score; saveBest(); }
    }
  }
  function update(dt) {
    dt = Math.max(0, Math.min(MAX_DT, dt));
    view.t += dt; view.dt = dt;
    view.shake = Math.max(0, view.shake - SHAKE_DECAY * dt);
    // the clock runs out before this frame's events, so a late delivery never scores
    if (view.state === 'play') {
      view.time -= dt;
      if (view.time <= 1e-9) timeUp();
    }
    sim.step(dt, input);
    for (const t of sim.toys) kindOf.set(t.id, t.kind);
    for (const ev of sim.drainEvents()) handle(ev);

    if (view.state === 'play' && view.time <= tickAt && tickAt >= 1) {
      tickAt = Math.ceil(view.time) - 1;
      play('tick');
    }
    if (pending) {
      spawnT -= dt;
      if (spawnT <= 0) { sim.spawnToy(); pending--; spawnT = SPAWN_DELAY; }
    }
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) view.message = idleMessage(); }

    // motor hum follows what actually moves: pushing against an end stop is silent
    if (dt > 0) {
      const len = wireOut(sim), ease = Math.min(1, MOTOR_EASE * dt);
      const tl = Math.min(1, Math.abs(sim.trolley.vx) / TROLLEY_REF);
      const wl = input.up || input.down ? Math.min(1, Math.abs(len - prevLen) / dt / WINCH_REF) : 0;
      prevLen = len;
      trolley += (tl - trolley) * ease; winch += (wl - winch) * ease;
      motor('trolley', trolley < 0.03 ? 0 : trolley);
      motor('winch', winch < 0.03 ? 0 : winch);
    }
  }

  restart();
  return { get sim() { return sim; }, input, view, restart, update, keydown, keyup, press, release, toggle, blur };
}

// ---------- page wiring ----------
function boot() {
  const $ = id => document.getElementById(id);
  const cv = $('cv'), q = new URLSearchParams(location.search);
  const coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  let storage = null;
  try { storage = window.localStorage; } catch (e) {}
  const seed = q.has('seed') ? Number(q.get('seed')) || 0 : null;
  const audio = PA.Audio;
  const env = {
    makeSim: s => PA.CraneSim.create({ seed: s }), seed, kinds: PA.CraneSim.KINDS, audio, storage,
    mute: q.has('mute'), touch: coarse, quit: () => { location.href = MENU_URL; }
  };
  const game = createGame(env);
  // touch layout: from the start on phones, or at the first touch on a hybrid laptop
  const useTouch = () => { env.touch = true; document.documentElement.classList.add('touch'); };
  if (coarse) useTouch();
  const renderer = PA.CraneRender.create(cv);
  const unlock = () => { if (audio) audio.unlock(); };

  window.addEventListener('keydown', e => { unlock(); if (game.keydown(e)) e.preventDefault(); });
  window.addEventListener('keyup', e => game.keyup(e));
  for (const n of ['pointerdown', 'pointerup', 'click']) window.addEventListener(n, unlock);   // iOS only allows sound once a touch ends
  window.addEventListener('blur', () => game.blur());
  cv.addEventListener('pointerdown', e => { 
    if (e.pointerType === 'touch' && !env.touch) { useTouch(); renderer.resize(); return; }   // this tap only brings up the buttons
    if (e.button === 0 && e.isPrimary) game.toggle();                      // click or tap the game itself: open / close
  });
  for (const el of [cv, $('padL'), $('padR')]) el.addEventListener('contextmenu', e => e.preventDefault());   // long press must not open a menu

  for (const dir of DIRS) {
    const b = $('t-' + dir);
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('on'); game.press(dir, 'p' + e.pointerId); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, e => { b.classList.remove('on'); game.release('p' + e.pointerId); });
  }
  $('t-grab').addEventListener('pointerdown', e => { e.preventDefault(); game.toggle(); });
  $('t-new').addEventListener('click', () => game.restart());

  window.addEventListener('resize', () => renderer.resize());
  renderer.resize();

  window.__crane = { get sim() { return game.sim; }, input: game.input, view: game.view, restart: game.restart };

  let last = performance.now();
  document.addEventListener('visibilitychange', () => { last = performance.now(); if (document.hidden) game.blur(); });
  function frame(now) {
    const dt = Math.max(0, (now - last) / 1000); last = now;
    if (!document.hidden) {
      game.update(dt);
      const label = game.input.closed ? 'Drop' : 'Grab';
      if ($('t-grab').textContent !== label) $('t-grab').textContent = label;
      renderer.draw(game.sim, game.view);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

PA.CraneGame = { create: createGame, boot, BEST_KEY, ROUND_TIME, TIME_BONUS, SPAWN_DELAY };
if (typeof document !== 'undefined' && document.getElementById('cv')) boot();
if (typeof module !== 'undefined') module.exports = PA;
})();
