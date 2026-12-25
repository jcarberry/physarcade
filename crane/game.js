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

// env = { makeSim(seed), seed?, settings?, combo?, paused?, kinds, audio, storage, mute, touch, quit() }. No DOM in here, so node can drive it.
function createGame(env) {
  const audio = env.audio, combo = env.combo;
  let silent = !!env.mute;                      // ?mute must not overwrite the saved mute preference
  const play = (name, power) => { if (!silent && audio) audio.play(name, power); };
  const motor = (kind, level) => { if (audio) audio.motor(kind, silent ? 0 : level); };

  const input = { left: false, right: false, up: false, down: false, closed: false, x: 0, y: 0 };
  const view = { t: 0, dt: 0, score: 0, best: 0, time: ROUND_TIME, state: 'ready', message: '', shake: 0, fx: combo && combo.fx };
  const held = new Map();                       // source (key code / pointer) -> direction
  const kindOf = new Map();                     // toy id -> kind, in case 'delivered' only names an id
  const setting = (k, def) => env.settings ? env.settings.get(k) : def;
  let seed, custom, savedBest = 0, customBest = 0, goal, elapsed, reached, stale = false;    // custom: this round had changed settings, so it can't set the saved best
  let sim, pending, spawnT, msgT, tickAt, startBest, prevLen, winch, trolley, lastThud, lastClink, round = 0;

  try { savedBest = Math.max(0, Math.floor(Number(env.storage.getItem(BEST_KEY)) || 0)); } catch (e) {}
  const saveBest = () => { try { env.storage.setItem(BEST_KEY, String(savedBest)); } catch (e) {} };

  const idleMessage = () => view.state === 'ready' ? (env.touch ? 'Use the pad to start' : 'Move to start')
    : view.state === 'over' ? (reached ? 'Reached ' + goal + ' in ' + reached + '! ' : view.score > startBest ? 'New best ' + view.score + '! ' : 'Time up! ') + (env.touch ? 'Tap New round' : 'Press R') : '';
  const say = text => { view.message = text; msgT = MSG_TIME; };

  function sync() {
    for (const d of DIRS) input[d] = false;
    for (const d of held.values()) input[d] = true;
  }
  // nothing held, pad centred; the claw stays as it is
  function letGo() {
    held.clear(); sync(); input.x = input.y = 0;
    if (env.releasePad) env.releasePad();
  }
  function restart() {
    // a fixed ?seed replays the same pile; otherwise every round gets a new one
    seed = env.seed != null ? env.seed : (Math.random() * 0x7fffffff | 0) + round;
    round++;
    setUp();
  }
  function setUp() {
    if (stale) { stale = false; customBest = 0; }
    custom = !!env.settings && env.settings.count > 0;
    goal = setting('goal', 0); elapsed = 0; reached = '';
    view.best = custom ? customBest : savedBest;
    sim = env.makeSim(seed);
    pending = 0; spawnT = 0; msgT = 0; tickAt = TICK_FROM; startBest = view.best;
    prevLen = wireOut(sim); winch = trolley = 0; lastThud = lastClink = -1;
    letGo(); input.closed = false;
    Object.assign(view, { dt: 0, score: 0, time: setting('time', ROUND_TIME), state: 'ready', shake: 0 });
    view.message = idleMessage();
    kindOf.clear(); if (combo) combo.reset();
    for (const t of sim.toys) kindOf.set(t.id, t.kind);
  }
  function start() {
    if (view.state !== 'ready') return;
    view.state = 'play'; view.message = ''; msgT = 0;
    play('start');
  }
  function finish() {
    if (combo) combo.end();
    view.state = 'over'; view.message = idleMessage(); msgT = 0;
    letGo();                                      // a carried toy just hangs
    play('over');
  }

  // The player changed a setting. Tunables act at once; a pile that nobody has touched yet is simply rebuilt.
  // The room for the picture changed. An untouched pile is rebuilt to fit; a running round keeps its cabinet.
  function refit() { if (view.state === 'ready') setUp(); }
  function applySettings(late) {
    const playing = view.state === 'play';
    Object.assign(sim.tune, env.settings.tune());
    if (playing && late) { stale = true; return; }                                // shows from the next round
    customBest = playing ? view.score : 0;                                        // bests from other settings don't compare
    if (playing) { custom = true; view.best = customBest; startBest = 0; }
    else if (view.state === 'ready') setUp();
  }

  // ---------- input ----------
  // once time is up the crane takes no orders until the next round
  const off = () => view.state === 'over';
  function press(dir, source) { if (off()) return; held.set(source, dir); sync(); start(); }
  function pad(x, y) {
    if (off()) return;
    input.x = x || 0; input.y = y || 0;           // NaN counts as centred
    if (input.x || input.y) start();
  }
  function release(source) { held.delete(source); sync(); }
  function toggle() { if (off()) return; input.closed = !input.closed; start(); }
  function blur() { letGo(); motor('trolley', 0); motor('winch', 0); winch = trolley = 0; }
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
      press(KEYS[c], c);                          // repeats too: a key held through a restart moves the crane, so it must start the clock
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
      const k = env.kinds[kindFor(ev)], times = combo ? combo.hit(ev.toy, sim) : 1, value = (k ? k.value : 0) * times;
      if (combo) { view.shake = Math.max(view.shake, 0.4 * combo.mult); play('combo', (combo.mult - 2) / (PA.Combo.MAX - 2)); }
      view.score += value; view.time += TIME_BONUS;
      tickAt = Math.min(TICK_FROM, Math.ceil(view.time) - 1);   // bonus time can lift us out of the countdown
      say('+' + value + (times > 1 ? '  x' + times : '') + '   +' + TIME_BONUS + 's');
      if (view.score > view.best) {
        view.best = view.score;
        if (custom) customBest = view.best; else { savedBest = view.best; saveBest(); }
      }
      if (goal && view.score >= goal) { reached = PA.CraneSettings.clock(elapsed); finish(); }
    }
  }
  function update(dt) {
    dt = Math.max(0, Math.min(MAX_DT, dt));
    view.t += dt; view.dt = dt;
    view.shake = Math.max(0, view.shake - SHAKE_DECAY * dt);
    // the clock runs out before this frame's events, so a late delivery never scores
    if (view.state === 'play' && !env.paused) {
      view.time -= dt; elapsed += dt;
      if (view.time <= 1e-9) { view.time = 0; finish(); }
    }
    sim.step(dt, input);
    for (const t of sim.toys) kindOf.set(t.id, t.kind);
    for (const ev of sim.drainEvents()) handle(ev);

    if (combo && combo.update(dt, view.state === 'play' && !env.paused, sim)) play('crumble', 0.5);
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
      const wl = input.up || input.down || input.y ? Math.min(1, Math.abs(len - prevLen) / dt / WINCH_REF) : 0;
      prevLen = len;
      trolley += (tl - trolley) * ease; winch += (wl - winch) * ease;
      motor('trolley', trolley < 0.03 ? 0 : trolley);
      motor('winch', winch < 0.03 ? 0 : winch);
    }
  }

  restart();
  return { get sim() { return sim; }, input, view, restart, refit, applySettings, update, keydown, keyup, press, release, pad, toggle, blur };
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
  const settings = PA.CraneSettings.create(storage);
  // How much taller than 4:3 the cabinet must be to fill the stage, in steps so that a sliding address bar does not rebuild it.
  // The open settings panel only borrows its room, so the last answer stands meanwhile.
  let extra = 0;
  function measure() {
    const box = cv.parentElement, w = box ? box.clientWidth : 0;
    if (w && !document.documentElement.classList.contains('panel')) extra = Math.max(0, Math.min(PA.CraneSim.EXTRA_MAX, Math.floor((box.clientHeight / w * PA.CraneRender.W - PA.CraneRender.H) / 8) * 8));
    return extra;
  }
  let built = 0, fitTimer = 0;
  const env = {
    makeSim: s => PA.CraneSim.create(Object.assign(settings.simOptions(s), { extra: built = measure() })), settings, combo: PA.Combo.create(), paused: false, seed, kinds: PA.CraneSim.KINDS, audio, storage,
    mute: q.has('mute'), touch: coarse, quit: () => { location.href = MENU_URL; }
  };
  // touch layout: from the start on phones, or at the first touch on a hybrid laptop
  const useTouch = () => { env.touch = true; document.documentElement.classList.add('touch'); };
  if (coarse) useTouch();
  const game = createGame(env);                  // after the layout is known: the cabinet is built to fit it
  const renderer = PA.CraneRender.create(cv);
  const unlock = () => { if (audio) audio.unlock(); };

  // ---------- settings ----------
  const root = document.documentElement, openBtn = $('settings');
  let sheet = null, lateTimer = 0;
  function openSettings(on) {
    if (on && !sheet) sheet = PA.CraneSettings.panel($('panel'), settings, () => openSettings(false));
    root.classList.toggle('panel', on); openBtn.classList.toggle('on', on);
    env.paused = on && env.touch;                // the panel covers the pad there, so the clock waits
    game.blur(); fit();
  }
  const count = () => { openBtn.textContent = settings.count ? 'Settings (' + settings.count + ')' : 'Settings'; };
  settings.onChange(late => {
    count(); if (sheet) sheet.refresh();
    if (!late) { game.applySettings(false); return; }
    clearTimeout(lateTimer); lateTimer = setTimeout(() => game.applySettings(true), 150);   // building a pile is too slow for every step of a drag
  });
  openBtn.addEventListener('click', () => openSettings(!root.classList.contains('panel')));
  count();
  // a clicked button must not keep the focus, or Space would press it again instead of working the claw
  document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
  // true when the key belongs to the panel, not to the crane
  function panelKey(e) {
    const a = document.activeElement, open = root.classList.contains('panel');
    if (open && e.code === 'Escape') { e.preventDefault(); if (a) a.blur(); openSettings(false); return true; }
    if (a && a.type === 'range') { if (sheet.dragging) { e.preventDefault(); return false; } return true; }
    return !!a && (a.tagName === 'BUTTON' || a.tagName === 'A') && (e.code === 'Space' || e.code === 'Enter');
  }

  window.addEventListener('keydown', e => { unlock(); if (panelKey(e)) return; if (game.keydown(e)) e.preventDefault(); });
  window.addEventListener('keyup', e => game.keyup(e));
  for (const n of ['pointerdown', 'pointerup', 'click']) window.addEventListener(n, unlock);   // iOS only allows sound once a touch ends
  window.addEventListener('blur', () => game.blur());
  cv.addEventListener('pointerdown', e => { 
    if (e.pointerType === 'touch' && !env.touch) { useTouch(); env.paused = root.classList.contains('panel'); fit(); return; }   // this tap only brings up the buttons
    if (e.button === 0) game.toggle();           // click or tap the game itself, with any finger: a thumb is usually on the pad
  });
  for (const el of [cv, $('padL'), $('padR')]) el.addEventListener('contextmenu', e => e.preventDefault());   // long press must not open a menu

  const dpad = PA.Dpad.create($('dpad'), game.pad);
  env.releasePad = dpad.release;
  const grab = $('t-grab'), label = $('t-label');
  PA.Dpad.disc($('t-art'));
  grab.addEventListener('pointerdown', e => { e.preventDefault(); if (!grab.disabled) grab.classList.add('on'); game.toggle(); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) grab.addEventListener(n, () => grab.classList.remove('on'));
  $('t-new').addEventListener('click', () => game.restart());
  $('t-new').addEventListener('pointerdown', e => { if (e.isPrimary === false) game.restart(); });   // only the first finger ever gets a click

  const fit = () => {
    renderer.resize();
    clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (measure() !== built) game.refit(); }, 150);
  };
  window.addEventListener('resize', fit);
  renderer.resize();

  window.__crane = { get sim() { return game.sim; }, input: game.input, view: game.view, restart: game.restart, settings, combo: env.combo };

  let off = false;
  function greyOut() {                                                       // time up: show that the controls are dead
    off = game.view.state === 'over';
    document.documentElement.classList.toggle('over', off);
    dpad.enabled = !off; grab.disabled = off;
    if (off) grab.classList.remove('on');
  }

  let last = performance.now();
  document.addEventListener('visibilitychange', () => { last = performance.now(); if (document.hidden) game.blur(); });
  function frame(now) {
    const dt = Math.max(0, (now - last) / 1000); last = now;
    if (!document.hidden) {
      game.update(dt);
      const text = game.input.closed ? 'Drop' : 'Grab';
      if (label.textContent !== text) label.textContent = text;
      if (off !== (game.view.state === 'over')) greyOut();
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
