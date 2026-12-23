// node tests/render-timing.test.cjs : raster cost. Best of several rounds, so a busy machine does not fail it.
const assert = require('assert');
const PA = require('../crane/render.js'); require('./render-fixture.js'); require('../crane/sim.js');
const F = PA.RenderFixture;
function best(boards, per) {
  let ms = Infinity;
  for (let round = 0; round < 12; round++) {
    const t0 = performance.now();
    for (let i = 0; i < 25; i++) for (const [s, sc] of boards) sc.draw(s, { t: i / 60, dt: 1 / 60 });
    ms = Math.min(ms, (performance.now() - t0) / 25 / per);
  }
  return ms;
}
const scene = () => PA.CraneRender.Scene(new Uint32Array(320 * 240));
const pile = (seed, toys, shape) => { const s = PA.CraneSim.create({ seed, toys, shape }); for (let i = 0; i < 150; i++) s.step(1 / 60, {}); return [s, scene()]; };
const check = (name, ms, limit) => { console.log(`ok  ${name}: ${ms.toFixed(2)} ms (limit ${limit})`); assert(ms < limit, name + ' took ' + ms); };
check('12 fixture toys', best([[F.sim(F.BASIC.map((k, i) => F.toy(k, 40 + i * 22, 150, 15))), scene()]], 1), 4);
const eight = n => Array.from({ length: 8 }, (_, i) => pile(i + 1, n));
// versus frame: the large board plus half of the 7 small ones = 4.5 of the 8 boards
check('versus frame, 9 toys a board', best(eight(9), 8) * 4.5, 8);
check('versus frame, 16 toys a board', best(eight(16), 8) * 4.5, 12);
check('16 bags of 10 beans', best([pile(1, 16, { beans: 10 })], 1), 4);
