// Analog stick: speed follows deflection, full deflection equals the buttons, bad values are ignored. Also: with no stick and no
// shape the game is, number for number, the one first published (hashes recorded from commit f5939ab).
const assert = require('assert'), crypto = require('crypto'), PA = require('../crane/sim.js'), DT = 1 / 60;
const make = o => PA.CraneSim.create(Object.assign({ seed: 1, toys: 0 }, o));
const run = (s, secs, inp) => { for (let i = 0; i < Math.round(secs / DT); i++) s.step(DT, inp); return s; };
const state = s => JSON.stringify([s.toys.map(t => [t.skin, t.lumps, t.angle]), s.claw, s.wire, s.trolley, s.tension]);

const v = x => run(make(), 1.2, { x }).trolley.vx, T = PA.CraneSim.TUNE;
for (const x of [0.25, 0.5, 1]) assert(Math.abs(v(x) - x * T.trolleySpeed) < 1e-6, `trolley at ${x}`);
const len = (secs, inp, first) => { const s = make(); if (first) { run(s, 1.2, first); run(s, 0.5, {}); } const a = s.wireLength; run(s, secs, inp); return s.wireLength - a; };
console.log(`1 s of winch: full down ${len(1, { y: 1 }).toFixed(1)} px, half down ${len(1, { y: 0.5 }).toFixed(1)}, half up ${len(1, { y: -0.5 }, { down: true }).toFixed(1)}`);
assert(Math.abs(len(1, { y: 0.5 }) / len(1, { y: 1 }) - 0.5) < 0.08); assert(len(1, { y: -0.5 }, { down: true }) < -20);
assert.strictEqual(state(run(run(make({ toys: 4 }), 2, { x: 1 }), 2, { y: 1 })), state(run(run(make({ toys: 4 }), 2, { right: true }), 2, { down: true })), 'full stick = button');
assert.strictEqual(state(run(make({ toys: 3 }), 2, { x: NaN, y: undefined, right: true })), state(run(make({ toys: 3 }), 2, { right: true })), 'bad stick values = 0');
assert.strictEqual(state(run(make(), 2, { x: 0, y: 0, right: true, down: true })), state(run(make(), 2, { right: true, down: true })), 'resting stick leaves the keys alone');
assert.strictEqual(state(run(make(), 2, { x: -7, left: false, right: true })), state(run(make(), 2, { left: true })), 'stick wins over keys and is clamped');
{ const s = run(make(), 1, { x: 'a', y: Infinity }); assert(Number.isFinite(s.claw.x + s.claw.y)); }

assert.strictEqual(state(run(make(), 2, { up: true, down: true })), state(run(make(), 2, {})), 'up + down cancel');

const WANT = { 1: '8c0d110dc3bbd0ba', 2: '50ca59f0b8bcb1ff', 3: 'd1a761cd8183edeb' };
function record(sim) { // a scripted game, hashed as it goes
  const h = crypto.createHash('sha1'), R = PA.Phys.rng(sim * 13), s = PA.CraneSim.create({ seed: sim, toys: 8 }); let inp = {};
  h.update(state(s));
  for (let i = 0; i < 1800; i++) {
    if (i % 25 === 0) inp = { left: R() < 0.35, right: R() < 0.45, down: R() < 0.6, up: R() < 0.35, closed: R() < 0.5 }; if (inp.down) inp.up = false;
    if (i % 400 === 399) s.spawnToy(); s.step(DT, inp); if (i % 60 === 0) h.update(state(s));                   // motion only
  }
  return h.digest('hex').slice(0, 16);
}
if (process.argv[2] === 'record') { for (const k in WANT) console.log(k, record(+k)); process.exit(); }
for (const k in WANT) assert.strictEqual(record(+k), WANT[k], `seed ${k}: the default game changed`);
assert.strictEqual(state(PA.CraneSim.create({ seed: 5, shape: { beans: 4, beanSize: 1, beanMass: 1, bagSize: 1 } })), state(PA.CraneSim.create({ seed: 5 })), 'an all-default shape is no shape');
console.log('default game unchanged, 3 seeds x 30 s\nsim-analog ok');
