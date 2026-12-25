// The taller cabinet for upright phones: same pile, only lower; the claw reaches it; a careful player can still deliver.
const assert = require('assert'), { PA, solo, table, rate } = require('./sim-botlib.cjs'), C = PA.CraneSim;
assert.deepStrictEqual([-5, NaN, 999].map(extra => C.create({ toys: 0, extra }).bounds.height), [240, 240, 240 + C.EXTRA_MAX]);
for (const seed of [1, 5, 9]) {
  const a = C.create({ seed, toys: 12 }), b = C.create({ seed, toys: 12, extra: 160 });
  assert.strictEqual(b.bounds.floor, a.bounds.floor + 160);
  assert.strictEqual(b.toys.length, 12, 'none spilled');
  for (const t of b.toys) assert(t.y > b.bounds.floor - 150 && t.y < b.bounds.floor, 'settled');
}
const s = C.create({ toys: 0, extra: C.EXTRA_MAX }); let t = 0;
for (; t < 6 && s.claw.y < s.bounds.floor - 50; t += 1 / 60) s.step(1 / 60, { right: t < 1.5, down: true });
console.log('down in ' + t.toFixed(1) + ' s'); assert(t < 4, 'reaches the floor in good time');
const rows = [104, 200].flatMap(extra => ['pip', 'bun', 'moss', 'blob'].flatMap(k => [1, 2, 3, 4].map(seed => solo(k, seed, 'careful', { extra }))));
table(rows); assert(rate(rows) >= 0.6, 'careful play should work: ' + rate(rows));
console.log('sim-tall ok');
