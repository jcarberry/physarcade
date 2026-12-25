// Squirt: the water, the board and the round rules, without a browser. Run: node tests/squirt.test.cjs
'use strict';
const assert = require('assert'), path = require('path');
require(path.join(__dirname, '../squirt/sim.js')); require(path.join(__dirname, '../squirt/render.js'));
const PA = require(path.join(__dirname, '../squirt/game.js')), S = PA.SquirtSim, G = PA.SquirtGame;

const run = (sim, secs, input, each) => { for (let i = 0; i < Math.round(secs * 60); i++) { sim.step(1 / 60, typeof input === 'function' ? input(sim) : input); if (each) each(sim); } return sim; };
const finite = sim => { for (let i = 0; i < sim.count; i++) assert.ok(Number.isFinite(sim.x[i] + sim.y[i] + sim.z[i] + sim.vx[i] + sim.vy[i] + sim.vz[i]) && sim.y[i] >= 0); };
const stub = () => {
  const events = [], sim = { gun: { firing: false, pressure: 1 }, step() {}, drainEvents: () => events.splice(0) };
  return { events, sim };
};
function game(extra) {
  const s = stub(), store = {}, played = [];
  const env = { makeSim: () => s.sim, audio: { muted: false, play: n => played.push(n), motor() {} }, storage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, ...extra };
  return { ...s, store, played, g: G.create(env), env };
}

const tests = {
  'same seed, same inputs, same run; frame rate does not matter'() {
    const sum = sim => { let a = sim.board.soak + sim.gun.yaw; for (let i = 0; i < sim.count; i++) a += sim.x[i] + sim.vy[i]; return a; };
    const input = { x: 0.4, y: -0.2, fire: true }, a = S.create({ seed: 5 }), b = S.create({ seed: 5 });
    for (let i = 0; i < 60; i++) a.step(1 / 60, input);
    for (let i = 0; i < 30; i++) b.step(1 / 30, input);
    assert.ok(a.count > 200); assert.strictEqual(sum(a), sum(b));
  },
  'the jet flies a parabola, close to the textbook one'() {
    const sim = run(S.create({ seed: 2 }), 0.42, { fire: true }), g = sim.gun, v = S.JET.speed;
    let worst = 0, seen = 0;
    for (let i = 0; i < sim.count; i++) {
      if (sim.where[i]) continue;
      const D = Math.hypot(sim.x[i] - g.muzzle[0], sim.z[i] - g.muzzle[2]), t = D / (v * Math.cos(g.pitch));
      worst = Math.max(worst, Math.abs(sim.y[i] - (g.muzzle[1] + D * Math.tan(g.pitch) - S.G * t * t / 2))); seen++;
    }
    assert.ok(seen > 200 && worst < 0.2, seen + ' ' + worst);
  },
  'it holds together near the gun, and pressure sags and comes back'() {
    const sim = run(S.create({ seed: 2 }), 0.4, { fire: true }), g = sim.gun;
    let n = 0, d = 0;
    for (let i = 0; i < sim.count; i++) if (!sim.where[i] && sim.z[i] < 2 && sim.z[i] > 1.2) { n++; d += sim.dens[i]; }
    assert.ok(d / n > 0.8, 'mean density ' + d / n);
    run(sim, 3, { fire: true }); const low = g.pressure;
    assert.ok(low < 0.65 && low >= S.JET.low); run(sim, 1, {}); assert.ok(g.pressure > low + 0.3);
  },
  'aim: a tap nudges, a push sweeps, limits hold, junk input is ignored'() {
    const a = run(run(S.create(), 0.07, { right: true }), 0.6, {}), b = run(S.create(), 0.6, { right: true });
    assert.ok(a.gun.yaw > 0.002 && a.gun.yaw < 0.04, 'tap ' + a.gun.yaw); assert.ok(b.gun.yaw > 0.15);
    const c = run(S.create(), 6, { x: 9, y: -9 }); assert.deepStrictEqual([c.gun.yaw, c.gun.pitch], [S.GUN.yaw, S.GUN.up]);
    const d = run(S.create(), 0.5, { x: NaN, y: undefined }); assert.strictEqual(d.gun.yaw, 0);
  },
  'particles stay bounded and finite under wild input'() {
    const sim = S.create({ seed: 8 }); let i = 0;
    run(sim, 12, () => ({ x: Math.sin(i * 0.3), y: Math.cos(i++ * 0.17), fire: i % 50 < 45 }), s => assert.ok(s.count <= S.MAX));
    finite(sim); run(sim, 5, {}); assert.strictEqual(sim.count, 0, 'all water goes away');
  },
  'surface: drops appear at their depth, mirrored ones in the second half'() {
    const L = PA.SquirtRender.lens(384, 224), sim = run(S.create({ seed: 2 }), 1.3, { fire: true });   // long enough to reach the floor
    const px = PA.SquirtRender.makeSurface(L).build(sim, PA.SquirtRender.camera(sim)), N = 384 * 224;
    let a = 0, b = 0;
    for (let o = 0; o < 2 * N; o++) {
      const z = (px[o * 4] * 256 + px[o * 4 + 1]) / 65535 * PA.SquirtRender.FAR;
      if (z) { assert.ok(z > 0.5 && z <= PA.SquirtRender.FAR, 'depth ' + z); if (o < N) a++; else b++; }
    }
    assert.ok(a > 300 && b > 50, a + ' ' + b);
    for (const [w, h] of [[384, 224], [200, 430]]) { const l = PA.SquirtRender.lens(w, h); assert.ok(w / 2 / l.f >= 0.5 - 1e-9 && l.cy < h); }
  },
  'round: starts on input, scores by ring, a dropped board pays and adds time, late water does not count'() {
    const { g, events, store, played } = game();
    g.update(0.05); assert.deepStrictEqual([g.view.state, g.view.time], ['ready', G.ROUND_TIME]);
    g.keydown({ code: 'Space' }); assert.strictEqual(g.view.state, 'play'); assert.ok(g.input.fire);
    for (let i = 0; i < 20; i++) events.push({ type: 'hit', ring: 0 });
    g.update(0.01); assert.strictEqual(g.view.score, 2);
    events.push({ type: 'down', level: 1 }); const t = g.view.time;
    g.update(0.01); assert.strictEqual(g.view.score, 202); assert.ok(Math.abs(g.view.time - (t - 0.01 + G.TIME_BONUS)) < 1e-9);
    g.view.time = 0.005; events.push({ type: 'down', level: 5 }); g.update(0.01);
    assert.deepStrictEqual([g.view.state, g.view.score, store[G.BEST_KEY], g.input.fire], ['over', 202, '202', false]);
    g.keydown({ code: 'Space' }); g.pad(1, 0); assert.deepStrictEqual([g.input.fire, g.input.x], [false, 0], 'controls are off');
    assert.ok(played.includes('delivered') && played.includes('over'));
    g.keydown({ code: 'KeyR' }); assert.deepStrictEqual([g.view.state, g.view.score, g.view.best], ['ready', 0, 202]);
  },
  'pad, blur and release'() {
    let released = 0;
    const { g } = game({ releasePad: () => released++ }), n = released;
    g.pad(0, 0); g.pad(NaN, undefined); assert.strictEqual(g.view.state, 'ready');
    g.pad(1, -1); assert.deepStrictEqual([g.view.state, g.input.x, g.input.y], ['play', 1, -1]);
    g.press('fire', 'a'); g.press('fire', 'b'); g.release('a'); assert.ok(g.input.fire, 'the other finger still holds it');
    g.blur(); assert.deepStrictEqual([g.input.fire, g.input.x, released], [false, 0, n + 1]);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.stack); }
}
console.log(failed ? failed + ' failed' : 'all ' + Object.keys(tests).length + ' passed');
process.exitCode = failed ? 1 : 0;
