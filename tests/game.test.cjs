// Round rules and page wiring against stub sim/audio/storage/DOM. Run: node tests/game.test.cjs
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const G = require(path.join(root, 'crane/game.js')).CraneGame;

const KINDS = { small: { value: 10 }, big: { value: 40 } };
function stubSim(seed) {
  const sim = {
    seed, steps: 0, spawned: 0, queue: [], lastInput: null,
    trolley: { x: 160, y: 30, vx: 0 }, wire: [{ x: 160, y: 30 }, { x: 160, y: 90 }],
    toys: [{ id: 1, kind: 'small' }, { id: 2, kind: 'big' }],
    step(dt, input) { this.steps++; this.lastInput = { ...input }; },
    drainEvents() { return this.queue.splice(0); },
    spawnToy() { this.spawned++; const t = { id: 10 + this.spawned, kind: 'small' }; this.toys.push(t); return t; },
  };
  return sim;
}
function setup(extra = {}, store = {}) {
  const log = [], motors = {};
  const audio = { muted: false, play: n => log.push(n), motor: (k, l) => { motors[k] = l; }, unlock() {} };
  const storage = { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = String(v); } };
  const game = G.create({ makeSim: stubSim, seed: 7, kinds: KINDS, audio, storage, ...extra });
  return { game, log, motors, audio, store };
}
const run = (game, seconds) => { for (let i = 0, n = Math.round(seconds / 0.05); i < n; i++) game.update(0.05); };
const key = (code, more) => ({ code, ...more });
const deliver = (game, toy = game.sim.toys[0]) => { game.sim.queue.push({ type: 'delivered', toy, power: 1 }); game.update(0.05); };
const count = (log, n) => log.filter(x => x === n).length;

const tests = {
  'waits for first input, world stays live'() {
    const { game, log } = setup();
    run(game, 3);
    assert.strictEqual(game.view.state, 'ready');
    assert.strictEqual(game.view.time, G.ROUND_TIME);
    assert.strictEqual(game.sim.steps, 60);
    assert.strictEqual(game.keydown(key('KeyM')), true);
    assert.strictEqual(game.view.state, 'ready', 'mute is not a first input');
    assert.strictEqual(game.keydown(key('ArrowLeft')), true);
    assert.strictEqual(game.view.state, 'play');
    assert.strictEqual(count(log, 'start'), 1);
    run(game, 1);
    assert.ok(Math.abs(game.view.time - (G.ROUND_TIME - 1)) < 1e-6);
    assert.strictEqual(game.sim.lastInput.left, true);
  },
  'dt is clamped'() {
    const { game } = setup();
    game.toggle(); game.update(5);
    assert.ok(Math.abs(game.view.time - (G.ROUND_TIME - 0.05)) < 1e-9);
  },
  'toggle ignores repeat; space and arrows are claimed'() {
    const { game } = setup();
    assert.strictEqual(game.keydown(key('Space')), true);
    assert.strictEqual(game.input.closed, true);
    assert.strictEqual(game.keydown(key('Space', { repeat: true })), true, 'still preventDefault');
    assert.strictEqual(game.input.closed, true);
    game.keyup(key('Space'));
    assert.strictEqual(game.input.closed, true, 'a toggle, not a hold');
    game.keydown(key('Space'));
    assert.strictEqual(game.input.closed, false);
    assert.strictEqual(game.keydown(key('KeyR', { ctrlKey: true })), false, 'browser reload is left alone');
  },
  'two sources for one direction, and blur clears held keys only'() {
    const { game } = setup();
    game.keydown(key('KeyA')); game.keydown(key('ArrowLeft')); game.keyup(key('KeyA'));
    assert.strictEqual(game.input.left, true);
    game.keyup(key('ArrowLeft'));
    assert.strictEqual(game.input.left, false);
    game.keydown(key('KeyS')); game.press('right', 'p1'); game.toggle();
    game.blur();
    assert.deepStrictEqual(game.input, { left: false, right: false, up: false, down: false, closed: true, x: 0, y: 0 });
  },
  'score by kind, time bonus, toy by object or id'() {
    const { game, log } = setup();
    game.toggle(); run(game, 5);
    const before = game.view.time;
    deliver(game, game.sim.toys[1]);
    assert.strictEqual(game.view.score, 40);
    assert.ok(Math.abs(game.view.time - (before - 0.05 + G.TIME_BONUS)) < 1e-9);
    deliver(game, 1);
    assert.strictEqual(game.view.score, 50);
    assert.strictEqual(count(log, 'delivered'), 2);
  },
  'top-up is delayed and one at a time'() {
    const { game } = setup();
    game.sim.queue.push({ type: 'delivered', toy: game.sim.toys[0] }, { type: 'delivered', toy: game.sim.toys[1] });
    game.update(0.05);
    assert.strictEqual(game.sim.spawned, 0);
    run(game, G.SPAWN_DELAY);
    assert.strictEqual(game.sim.spawned, 1);
    run(game, G.SPAWN_DELAY + 0.1);
    assert.strictEqual(game.sim.spawned, 2);
    run(game, 5);
    assert.strictEqual(game.sim.spawned, 2);
  },
  'time up, last-ten ticks, late deliveries do not score'() {
    const { game, log } = setup();
    game.toggle(); run(game, G.ROUND_TIME + 1);
    assert.strictEqual(game.view.state, 'over');
    assert.strictEqual(game.view.time, 0);
    assert.strictEqual(count(log, 'tick'), 10);
    assert.strictEqual(count(log, 'over'), 1);
    assert.ok(game.view.message.length > 0);
    deliver(game);
    assert.strictEqual(game.view.score, 0);
    assert.strictEqual(game.view.time, 0);
    const steps = game.sim.steps;
    game.toggle(); game.press('left', 'p'); run(game, 2);
    assert.strictEqual(game.view.state, 'over', 'only R starts again');
    assert.strictEqual(game.input.left, false);
    assert.strictEqual(game.sim.steps, steps + 40);
    assert.strictEqual(game.sim.spawned, 1, 'pile still topped up');
  },
  'delivery in the frame the clock hits zero does not score'() {
    const { game } = setup();
    game.toggle(); run(game, G.ROUND_TIME - 0.05);
    assert.strictEqual(game.view.state, 'play');
    deliver(game);
    assert.strictEqual(game.view.score, 0);
    assert.strictEqual(game.view.state, 'over');
  },
  'the pad starts the round, restart and blur release it'() {
    let released = 0;
    const { game } = setup({ releasePad: () => released++ });
    game.pad(0, 0); game.pad(NaN, undefined);
    assert.strictEqual(game.view.state, 'ready', 'a centred pad is not a first input');
    game.pad(0.2, 0);
    assert.strictEqual(game.view.state, 'play');
    game.update(0.05);
    assert.deepStrictEqual([game.sim.lastInput.x, game.sim.lastInput.y], [0.2, 0]);
    const n = released;
    game.blur();
    assert.deepStrictEqual([game.input.x, game.input.y, released], [0, 0, n + 1]);
    game.pad(0, 1); game.restart();
    assert.deepStrictEqual([game.input.x, game.input.y, released], [0, 0, n + 2]);
  },
  'time up: controls are dead, the claw keeps its grip, restart revives them'() {
    let quit = 0;
    const { game, motors, audio } = setup({ quit: () => quit++ });
    game.toggle(); game.press('left', 'p'); game.pad(1, 1); game.keydown(key('KeyS'));
    run(game, G.ROUND_TIME + 1);
    const dead = { left: false, right: false, up: false, down: false, closed: true, x: 0, y: 0 };
    assert.deepStrictEqual(game.input, dead, 'held things are released, the claw stays shut');
    for (const code of ['ArrowLeft', 'KeyD', 'ArrowUp', 'KeyS', 'Space']) {
      assert.strictEqual(game.keydown(key(code)), true, 'the page must still not scroll');
      game.keydown(key(code, { repeat: true }));
    }
    game.toggle(); game.press('right', 'q'); game.pad(-1, 1); run(game, 1);
    assert.deepStrictEqual(game.input, dead);
    assert.deepStrictEqual(game.sim.lastInput, dead);
    assert.strictEqual(motors.winch, 0);
    game.keydown(key('KeyM'));
    assert.strictEqual(audio.muted, true);
    game.keydown(key('Escape'));
    assert.strictEqual(quit, 1);
    game.keydown(key('KeyR'));
    assert.strictEqual(game.view.state, 'ready');
    game.pad(1, 0);
    assert.deepStrictEqual([game.view.state, game.input.x], ['play', 1]);
  },
  'best score persists and survives broken storage'() {
    const store = {};
    const a = setup({}, store);
    a.game.toggle(); deliver(a.game, a.game.sim.toys[1]);
    assert.strictEqual(store['physarcade.crane.best'], '40');
    assert.strictEqual(G.BEST_KEY, 'physarcade.crane.best');
    assert.strictEqual(setup({}, store).game.view.best, 40);
    a.game.restart(); a.game.toggle(); deliver(a.game, a.game.sim.toys[0]);
    assert.strictEqual(store['physarcade.crane.best'], '40', 'a worse round keeps the best');
    const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    for (const storage of [bad, null]) {
      const b = setup({ storage });
      b.game.toggle(); deliver(b.game);
      assert.strictEqual(b.game.view.best, 10);
    }
  },
  'restart with R gives a fresh round and sim'() {
    const { game } = setup();
    game.toggle(); deliver(game); run(game, 3);
    const old = game.sim, view = game.view;
    game.keydown(key('KeyR'));
    assert.notStrictEqual(game.sim, old);
    assert.strictEqual(game.sim.seed, 7, '?seed replays');
    assert.strictEqual(game.view, view, 'debug hook keeps the same object');
    assert.deepStrictEqual([view.state, view.score, view.time, view.best, game.input.closed], ['ready', 0, G.ROUND_TIME, 10, false]);
    run(game, G.SPAWN_DELAY + 0.1);
    assert.strictEqual(game.sim.spawned, 0, 'pending spawns are dropped');
  },
  'thuds are rate limited and heavy ones shake'() {
    const { game, log } = setup();
    for (let i = 0; i < 20; i++) { game.sim.queue.push({ type: 'thud', power: 0.3 }, { type: 'thud', power: 0.3 }); game.update(0.02); }
    assert.ok(count(log, 'thud') <= 5 && count(log, 'thud') >= 3, 'got ' + count(log, 'thud'));
    assert.strictEqual(game.view.shake, 0);
    game.sim.queue.push({ type: 'thud', power: 1 }); game.update(0.02);
    assert.ok(game.view.shake > 1);
    run(game, 1);
    assert.strictEqual(game.view.shake, 0);
  },
  'motor hum follows real motion'() {
    const { game, motors } = setup();
    game.press('down', 'k'); run(game, 0.5);
    assert.strictEqual(motors.winch, 0, 'wire at its stop is silent');
    for (let i = 0; i < 10; i++) { game.sim.wire[1].y += 3; game.sim.trolley.vx = 90; game.update(0.05); }
    assert.ok(motors.winch > 0.8 && motors.trolley > 0.8);
    game.blur();
    assert.strictEqual(motors.winch, 0);
    game.sim.wire[1].y += 3; game.sim.trolley.vx = 0; run(game, 1);
    assert.strictEqual(motors.winch, 0, 'swing and stretch with no key held are silent');
    assert.strictEqual(motors.trolley, 0);
  },
  '?mute is silent without saving the preference'() {
    const { game, log, audio } = setup({ mute: true });
    game.toggle(); run(game, 1);
    assert.strictEqual(log.length, 0);
    assert.strictEqual(audio.muted, false);
    game.keydown(key('KeyM'));
    assert.strictEqual(audio.muted, false);
    game.toggle(); game.sim.queue.push({ type: 'grab' }); game.update(0.02);
    assert.strictEqual(count(log, 'grab'), 1);
    game.keydown(key('KeyM'));
    assert.strictEqual(audio.muted, true);
  },
  'page wiring: listeners, preventDefault, click, touch, hidden tab, debug hook'() {
    const els = {}, winL = {}, docL = {};
    const target = L => ({ addEventListener: (n, f) => (L[n] = L[n] || []).push(f) });
    const fire = (L, n, e = {}) => (L[n] || []).forEach(f => f(e));
    const classes = () => { const s = new Set(); return { s, add: c => s.add(c), remove: c => s.delete(c), contains: c => s.has(c), toggle: (c, on) => on ? s.add(c) : s.delete(c) }; };
    const el = () => { const L = {}; return { L, textContent: '', classList: classes(), setAttribute() {}, ...target(L) }; };
    for (const id of ['cv', 'padL', 'padR', 'dpad', 't-grab', 't-art', 't-label', 't-new', 'settings', 'panel']) els[id] = el();
    let move, releases = 0;
    const dpad = { enabled: true, release: () => { releases++; move(0, 0); } };
    const page = classes();
    let raf, now = 0, draws = 0, sim, unlocked = 0;
    const location = { search: '?seed=5&mute', href: '' };
    const ctx = {
      console, setTimeout, clearTimeout, location, URLSearchParams, performance: { now: () => now }, requestAnimationFrame: f => { raf = f; },
      document: { getElementById: id => els[id] || null, hidden: false, documentElement: { classList: page }, ...target(docL) },
      PA: {
        CraneSim: { KINDS, TUNE: {}, create: o => (sim = stubSim(o.seed)) },
        CraneRender: { create: () => ({ draw: () => draws++, resize() {} }) },
        Dpad: { disc() {}, create: (where, f) => { assert.strictEqual(where, els.dpad); move = f; return dpad; } },
        Audio: { muted: false, play() {}, motor() {}, unlock: () => unlocked++ },
      },
    };
    ctx.window = ctx; ctx.localStorage = { getItem: () => null, setItem() {} };
    Object.assign(ctx, target(winL));
    vm.createContext(ctx);
    for (const file of ['crane/combo.js', 'crane/settings.js', 'crane/game.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx);
    const hook = ctx.__crane, frame = () => { now += 1000; raf(now); };
    assert.strictEqual(hook.sim.seed, 5);
    let prevented = 0;
    const ev = code => ({ code, preventDefault: () => prevented++ });
    fire(winL, 'keydown', ev('ArrowDown')); fire(winL, 'keydown', ev('Space')); fire(winL, 'keydown', ev('Tab'));
    assert.deepStrictEqual([prevented, unlocked, hook.input.down, hook.input.closed], [2, 3, true, true]);
    fire(els.cv.L, 'pointerdown', { pointerType: 'mouse', button: 0, isPrimary: true });
    assert.strictEqual(hook.input.closed, false);
    const tap = isPrimary => fire(els.cv.L, 'pointerdown', { pointerType: 'touch', button: 0, isPrimary });
    tap(true); assert.deepStrictEqual([hook.input.closed, page.s.has('touch')], [false, true], 'first touch only brings up the buttons');
    tap(true); assert.strictEqual(hook.input.closed, true, 'then a tap on the game works the claw');
    tap(false); assert.strictEqual(hook.input.closed, false, 'also with a thumb already on the pad'); tap(false);
    fire(winL, 'blur');
    assert.strictEqual(hook.input.down, false);
    move(0.5, -1);
    assert.deepStrictEqual([hook.input.x, hook.input.y], [0.5, -1]);
    fire(els['t-grab'].L, 'pointerdown', { preventDefault() {} });
    assert.deepStrictEqual([hook.input.closed, els['t-grab'].classList.s.has('on')], [false, true]);
    fire(els['t-grab'].L, 'pointerup');
    assert.strictEqual(els['t-grab'].classList.s.has('on'), false);
    fire(els['t-grab'].L, 'pointerdown', { preventDefault() {} });
    const n = releases;
    fire(winL, 'blur');
    assert.deepStrictEqual([releases, hook.input.x, hook.input.y], [n + 1, 0, 0]);
    frame();
    const t = hook.view.time, steps = hook.sim.steps;
    assert.ok(Math.abs(t - (G.ROUND_TIME - 0.05)) < 1e-9);
    ctx.document.hidden = true; fire(docL, 'visibilitychange'); frame(); frame();
    assert.deepStrictEqual([hook.view.time, hook.sim.steps], [t, steps], 'hidden tab loses no time');
    ctx.document.hidden = false; fire(docL, 'visibilitychange'); frame();
    assert.ok(Math.abs(hook.view.time - (t - 0.05)) < 1e-9);
    assert.strictEqual(draws, 2);
    assert.strictEqual(els['t-label'].textContent, 'Drop');
    hook.view.time = 0.01; frame();
    assert.deepStrictEqual([page.s.has('over'), dpad.enabled, els['t-grab'].disabled], [true, false, true]);
    fire(els['t-new'].L, 'click');
    assert.strictEqual(hook.view.state, 'ready');
    assert.strictEqual(hook.sim, sim);
    frame();
    assert.deepStrictEqual([page.s.has('over'), dpad.enabled, els['t-grab'].disabled], [false, true, false]);
    fire(winL, 'keydown', ev('Escape'));
    assert.strictEqual(location.href, '../index.html');
  },
  'hosting: relative urls, files exist with exact case, one entry per game'() {
    for (const page of ['index.html', 'crane/index.html', 'squirt/index.html']) {
      const html = fs.readFileSync(path.join(root, page), 'utf8');
      const urls = [...html.matchAll(/(?:src|href)\s*[=:]\s*["']([^"']+)["']/g)].map(m => m[1]);
      assert.ok(urls.length);
      for (const u of urls) {
        assert.ok(!u.startsWith('/') && !/^[a-z]+:/i.test(u), u + ' must be relative');
        let dir = path.dirname(path.join(root, page));
        for (const part of u.split('/')) {
          if (part !== '..') assert.ok(fs.readdirSync(dir).includes(part), page + ' -> ' + u + ' missing');
          dir = path.join(dir, part);
        }
      }
    }
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.stack); }
}
console.log(failed ? failed + ' failed' : 'all ' + Object.keys(tests).length + ' passed');
process.exitCode = failed ? 1 : 0;
