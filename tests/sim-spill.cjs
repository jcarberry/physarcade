// Nobody touches anything: no bag may roll over the divider into the chute after create(), or everyone gets free points.
const assert = require('assert'), PA = require('../crane/sim.js');
const GAME = { bagSize: 0.8, spread: 2.5 }, runs = globalThis.RUNS || [[12, GAME, [1, 2]], [24, GAME, [2, 13, 14, 38]]];      // seeds that used to spill
for (const [toys, shape, seeds] of runs) for (const seed of seeds) {
  const s = PA.CraneSim.create({ seed, toys, shape }); assert.strictEqual(s.toys.length, toys, `seed ${seed}: bags lost while settling`);
  for (let i = 0; i < 1200; i++) s.step(1 / 60, {});
  assert(!s.drainEvents().some(e => e.type === 'delivered'), `${toys} bags, seed ${seed}: one fell down the chute by itself`);
}
console.log('sim-spill ok');
