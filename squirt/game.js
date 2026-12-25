// Squirt game shell: round rules, input, loop, audio cues. Sim, renderer and audio come in through PA.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const ROUND_TIME = 60, TIME_BONUS = 6;          // seconds; bonus per board knocked down
const POINTS = [0.1, 0.05, 0.02, 0.01];         // per parcel of water, bull first: a steady stream on the bull is about 90 a second
const DOWN_POINTS = 100;                        // times the number of the board
const TICK_FROM = 10, MSG_TIME = 1.4, MAX_DT = 0.05;
const SPLASH_REF = 12, SPLASH_EASE = 10;        // parcels per frame at 60 Hz that count as the full patter
const BEST_KEY = 'physarcade.squirt.best';
const MENU_URL = '../index.html';

const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', Space: 'fire' };

// env = { makeSim(seed), seed?, audio, storage, mute, touch, releasePad?(), quit() }. No DOM in here, so node can drive it.
function createGame(env) {
  const audio = env.audio;
  let silent = !!env.mute;                      // ?mute must not overwrite the saved mute preference
  const play = (name, power) => { if (!silent && audio) audio.play(name, power); };
  const motor = (kind, level) => { if (audio) audio.motor(kind, silent ? 0 : level); };

  const input = { left: false, right: false, up: false, down: false, fire: false, x: 0, y: 0 };
  const view = { t: 0, score: 0, best: 0, time: ROUND_TIME, state: 'ready', over: false, message: '' };
  const held = new Map();                       // source (key code / pointer) -> action
  let sim, points, msgT, tickAt, startBest, splash = 0, round = 0;

  try { view.best = Math.max(0, Math.floor(Number(env.storage.getItem(BEST_KEY)) || 0)); } catch (e) {}

  const off = () => view.state === 'over';
  const idleMessage = () => view.state === 'ready' ? (env.touch ? 'Hold Fire, aim with the pad' : 'Hold Space, aim with W A S D')
    : off() ? (view.score > startBest ? 'New best ' + view.score + '! ' : 'Time up! ') + (env.touch ? 'Tap New round' : 'Press R') : '';
  const say = text => { view.message = text; msgT = MSG_TIME; };

  function sync() {
    for (const k of ['left', 'right', 'up', 'down', 'fire']) input[k] = false;
    for (const k of held.values()) input[k] = true;
  }
  function letGo() {
    held.clear(); sync(); input.x = input.y = 0;
    if (env.releasePad) env.releasePad();
  }
  function restart() {
    // a fixed ?seed replays the same boards; otherwise every round gets new ones
    sim = env.makeSim(env.seed != null ? env.seed : (Math.random() * 0x7fffffff | 0) + round);
    round++;
    points = 0; msgT = 0; tickAt = TICK_FROM; startBest = view.best;
    letGo();
    Object.assign(view, { score: 0, time: ROUND_TIME, state: 'ready', over: false });
    view.message = idleMessage();
  }
  function start() {
    if (view.state !== 'ready') return;
    view.state = 'play'; view.message = ''; msgT = 0;
    play('start');
  }
  function finish() {
    view.state = 'over'; view.over = true; msgT = 0;
    letGo();
    if (view.score > startBest) { try { env.storage.setItem(BEST_KEY, String(view.score)); } catch (e) {} }
    view.message = idleMessage();
    play('over');
  }

  // ---------- input ----------
  function press(what, source) { if (off()) return; held.set(source, what); sync(); start(); }
  function release(source) { held.delete(source); sync(); }
  function pad(x, y) {
    if (off()) return;
    input.x = x || 0; input.y = y || 0;
    if (input.x || input.y) start();
  }
  function blur() { letGo(); motor('spray', 0); motor('patter', 0); splash = 0; }
  function toggleMute() {
    if (!audio) return;
    if (silent) { silent = false; audio.muted = false; } else audio.muted = !audio.muted;
    say(audio.muted ? 'Sound off' : 'Sound on');
  }
  // returns true when the event was ours, so the caller can preventDefault
  function keydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const c = e.code;
    if (KEYS[c]) { press(KEYS[c], c); return true; }     // repeats too: a key held through a restart must start the clock
    if (c === 'KeyR') { if (!e.repeat) restart(); return true; }
    if (c === 'KeyM') { if (!e.repeat) toggleMute(); return true; }
    if (c === 'Escape') { if (!e.repeat && env.quit) env.quit(); return true; }
    return false;
  }
  function keyup(e) { if (KEYS[e.code]) release(e.code); }

  // ---------- update ----------
  function update(dt) {
    dt = Math.max(0, Math.min(MAX_DT, dt));
    view.t += dt;
    // the clock runs out before this frame's hits, so late water never scores
    if (view.state === 'play') {
      view.time -= dt;
      if (view.time <= 1e-9) { view.time = 0; finish(); }
    }
    sim.step(dt, input);
    let hits = 0;
    for (const ev of sim.drainEvents()) {
      if (ev.type === 'hit') { hits++; if (view.state === 'play') points += POINTS[ev.ring]; }
      else if (ev.type === 'down') {
        play('thud', 1);
        if (view.state !== 'play') continue;
        const bonus = DOWN_POINTS * (ev.level + 1);
        points += bonus; view.time += TIME_BONUS;
        tickAt = Math.min(TICK_FROM, Math.ceil(view.time) - 1);   // bonus time can lift us out of the countdown
        play('delivered');
        say('Board ' + (ev.level + 1) + ' down   +' + bonus + '   +' + TIME_BONUS + 's');
      }
    }
    view.score = Math.floor(points + 1e-6);
    if (view.score > view.best) view.best = view.score;
    if (view.state === 'play' && view.time <= tickAt && tickAt >= 1) { tickAt = Math.ceil(view.time) - 1; play('tick'); }
    if (msgT > 0) { msgT -= dt; if (msgT <= 0) view.message = idleMessage(); }
    if (dt > 0) {
      splash += (Math.min(1, hits / dt / 60 / SPLASH_REF) - splash) * Math.min(1, SPLASH_EASE * dt);
      motor('spray', sim.gun.firing ? sim.gun.pressure : 0);
      motor('patter', splash < 0.03 ? 0 : splash);
    }
  }

  restart();
  return { get sim() { return sim; }, input, view, restart, update, keydown, keyup, press, release, pad, blur };
}

// ---------- page wiring ----------
function boot() {
  const $ = id => document.getElementById(id);
  const cv = $('cv'), q = new URLSearchParams(location.search), root = document.documentElement;
  let storage = null;
  try { storage = window.localStorage; } catch (e) {}
  const audio = PA.Audio;
  const env = {
    makeSim: seed => PA.SquirtSim.create({ seed }), seed: q.has('seed') ? Number(q.get('seed')) || 0 : null, audio, storage,
    mute: q.has('mute'), touch: false, quit: () => { location.href = MENU_URL; }
  };
  // touch layout: from the start on phones, or at the first touch on a hybrid laptop
  const useTouch = () => { env.touch = true; root.classList.add('touch'); };
  if (window.matchMedia && matchMedia('(pointer: coarse)').matches) useTouch();
  const game = createGame(env), view = game.view;
  const renderer = PA.SquirtRender.create(cv);
  if (!renderer.ok) { $('msg').textContent = 'This game needs WebGL, which is off in this browser'; return; }
  const unlock = () => { if (audio) audio.unlock(); };

  window.addEventListener('keydown', e => {
    unlock();
    const a = document.activeElement;
    if (a && (a.tagName === 'BUTTON' || a.tagName === 'A') && (e.code === 'Space' || e.code === 'Enter')) return;    // belongs to the focused button
    if (game.keydown(e)) e.preventDefault();
  });
  window.addEventListener('keyup', e => game.keyup(e));
  for (const n of ['pointerdown', 'pointerup', 'click']) window.addEventListener(n, unlock);   // iOS only allows sound once a touch ends
  window.addEventListener('blur', () => game.blur());
  // a clicked button must not keep the focus, or Space would press it again instead of firing
  document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });

  const dpad = PA.Dpad.create($('dpad'), game.pad, { fg: '#ff1a10', rest: '#a80000', off: '#540000' });
  env.releasePad = dpad.release;
  const fire = $('t-fire');
  PA.Dpad.disc($('t-art'));
  // hold the Fire button, or the picture itself, with mouse or finger
  for (const el of [fire, cv]) {
    el.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      e.preventDefault();
      if (e.pointerType === 'touch' && !env.touch) { useTouch(); renderer.resize(); if (view.state === 'ready') game.restart(); return; }   // this tap only brings up the buttons
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      game.press('fire', 'p' + e.pointerId);
    });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, e => game.release('p' + e.pointerId));
  }
  for (const el of [cv, $('padL'), $('padR')]) el.addEventListener('contextmenu', e => e.preventDefault());   // long press must not open a menu
  $('t-new').addEventListener('click', () => game.restart());
  $('t-new').addEventListener('pointerdown', e => { if (e.isPrimary === false) game.restart(); });   // only the first finger ever gets a click

  window.addEventListener('resize', renderer.resize);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(renderer.resize).observe($('stage'));

  window.__squirt = { get sim() { return game.sim; }, input: game.input, view, restart: game.restart, update: game.update };

  const put = (id, text) => { const e = $(id); if (e.textContent !== text) e.textContent = text; };
  let last = performance.now();
  document.addEventListener('visibilitychange', () => { last = performance.now(); if (document.hidden) game.blur(); });
  function frame(now) {
    const dt = Math.max(0, (now - last) / 1000); last = now;
    if (!document.hidden) {
      game.update(dt);
      put('score', String(view.score)); put('best', 'Best ' + view.best); put('time', String(Math.ceil(view.time))); put('msg', view.message);
      $('press').style.width = Math.round(game.sim.gun.pressure * 100) + '%';
      root.classList.toggle('over', view.over); fire.disabled = view.over; dpad.enabled = !view.over;      // time up: show that the controls are dead
      fire.classList.toggle('on', game.input.fire);
      renderer.draw(game.sim, view);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

PA.SquirtGame = { create: createGame, boot, BEST_KEY, ROUND_TIME, TIME_BONUS, POINTS, DOWN_POINTS };
if (typeof document !== 'undefined' && document.getElementById('cv')) boot();
if (typeof module !== 'undefined') module.exports = PA;
})();
