// What counts as held: lifted by the jaws first, then for as long as they stay shut round the toy, also when it is set down.
const assert = require('assert'), PA = require('../crane/sim.js'), DT = 1 / 60;
let put = 0, late = 0, short = 0, grabs = 0;
for (const kind of ['pip', 'bun', 'moss', 'blob', 'plum']) for (let seed = 1; seed <= 4; seed++) {
  const s = PA.CraneSim.create({ seed, toys: 0 }), toy = s.spawnToy(kind); let ev = [], since = 0, was = false;
  const run = (secs, inp, f) => { for (let i = 0; i < secs * 60; i++) { s.step(DT, inp); ev.push(...s.drainEvents().map(e => e.type));
    if (toy.held && !was) { grabs++; since = 0; } since += DT; if (was && !toy.held && since < 0.3) short++; was = toy.held; if (f) f(); } };
  run(2.5, {}); for (let i = 0; i < 700; i++) { const v = 2 * (toy.x - s.trolley.x) + 2 * (s.claw.x - s.trolley.x); s.step(DT, { x: Math.max(-0.6, Math.min(0.6, v / 84)) }); }
  run(3, { down: true }); run(0.8, { closed: true }); assert(!toy.held, `${kind} ${seed}: clamped but never lifted, yet held`);
  run(1.2, { closed: true, up: true }); if (!toy.held) continue;
  ev = []; run(2.5, { closed: true, down: true }); run(1, { closed: true });
  const low = Math.max(...toy.skin.map(p => p.y)); assert(low > s.bounds.floor - 3, 'should be back on the floor');
  put++; assert(toy.held && !ev.includes('slip'), `${kind} ${seed}: set down in closed jaws, held=${toy.held} ${ev}`);
  run(0.7, {}); if (toy.held) late++;
}
console.log(`${put} toys set down in closed jaws stayed held; ${short} of ${grabs} holds were shorter than 0.3 s`);
assert(put >= 15); assert.strictEqual(late, 0, 'still held after opening'); assert.strictEqual(short, 0);
console.log('sim-held ok');
