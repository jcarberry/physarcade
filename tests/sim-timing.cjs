// Speed of step(1/60) with 9 toys while the claw works the pile. Run it alone: other load on the machine shows up here.
const assert = require('assert'), PA = require('../crane/sim.js'), DT = 1 / 60;
const s = PA.CraneSim.create({ seed: 4, toys: 9 }), R = PA.Phys.rng(3), ms = []; let inp = {};
for (let i = 0; i < 2400; i++) {
  if (i % 30 === 0) inp = { left: R() < 0.4, right: R() < 0.4, down: R() < 0.7, up: R() < 0.3, closed: R() < 0.5 };
  while (s.toys.length < 9) s.spawnToy();
  const t = process.hrtime.bigint(); s.step(DT, inp); if (i >= 300) ms.push(Number(process.hrtime.bigint() - t) / 1e6);
}
ms.sort((a, b) => a - b); const mean = ms.reduce((a, b) => a + b) / ms.length;
console.log(`step(1/60), 9 toys: mean ${mean.toFixed(2)} ms, median ${ms[ms.length >> 1].toFixed(2)}, 99% ${ms[Math.floor(ms.length * 0.99)].toFixed(2)}`);
let t = process.hrtime.bigint(); PA.CraneSim.create({ seed: 9, toys: 8 }); console.log(`create with a settled pile: ${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(0)} ms`);
assert(mean < 3, 'too slow'); console.log('sim-timing ok');
