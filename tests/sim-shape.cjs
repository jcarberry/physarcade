// Bag recipes (shape), the template function, live tuning, and the low end of every panel range under stress.
const assert = require('assert'), { PA, RANGE, stress } = require('./sim-shapelib.cjs'), C = PA.CraneSim, DT = 1 / 60;
const kinds = Object.keys(C.KINDS), sum = a => a.reduce((x, y) => x + y, 0);
for (const k of kinds) {
  const t = C.template(k); assert.deepStrictEqual(t.lumps, C.KINDS[k].lumps); assert.strictEqual(t.r, C.KINDS[k].r);
  for (const beans of [0, 0.5, 4, 10]) for (const beanSize of [0.5, 1, 1.6]) for (const bagSize of [0.6, 1, 1.5]) for (let n = 0; n <= 14; n++) {
    const q = C.template(k, { beans, beanSize, bagSize, beanMass: 1 }, n); assert.strictEqual(q.lumps.length, n);
    for (const l of q.lumps) assert(l.r > 1.2 && l.r < q.r * 0.8 && l.m > 0, `${k} ${n}: ball ${l.r}`);
    assert(sum(q.lumps.map(l => l.r * l.r)) <= 0.7 * q.r * q.r, 'balls do not fit'); assert(q.restSkin.length >= 12 && q.restSkin.length <= 28);
  }
}
{ // a client can rebuild a real toy from kind + count + shape, and counts average what was asked
  for (const beans of [0, 2, 7]) { const shape = { beans, beanSize: 1.2, bagSize: 0.9, beanMass: 2 }; let n = 0, m = 0;
    for (let seed = 1; seed <= 25; seed++) { const s = C.create({ seed, toys: 0, shape }); for (let i = 0; i < 9; i++) { const y = s.spawnToy(), t = C.template(y.kind, shape, y.lumps.length);
      assert.deepStrictEqual(y.lumps.map(l => [l.r, l.m]), t.lumps.map(l => [l.r, l.m])); y.restSkin.forEach((p, j) => assert(Math.hypot(p.x - t.restSkin[j].x, p.y - t.restSkin[j].y) < 1e-9)); n += y.lumps.length; m++; } }
    console.log(`beans ${beans}: average ${(n / m).toFixed(2)}`); assert(Math.abs(n / m - beans) < 0.4); }
}
{ // sim.tune changed mid-game takes effect at once
  const s = C.create({ seed: 2, toys: 6 }), h = () => Math.max(...s.toys.map(t => t.y)), high = s.toys.map(t => Math.min(...t.skin.map(p => p.y)));
  const a = C.create({ seed: 2, toys: 6 }); a.tune.squish *= 8; a.tune.gravity *= 2; a.tune.muBag = a.tune.muFloor = 0;
  for (let i = 0; i < 180; i++) { a.step(DT, {}); s.step(DT, {}); }
  const drop = sum(a.toys.map((t, i) => Math.min(...t.skin.map(p => p.y)) - high[i])) / 6; console.log(`softer, slippery and heavy: tops sank ${drop.toFixed(1)} px`); assert(drop > 1);
}
const bad = []; for (const k in RANGE) for (const seed of [1]) { const r = stress({ [k]: RANGE[k][0] }, seed); if (r.bad.length) bad.push(`${k} min seed ${seed}: ${r.bad}`); }
assert(!bad.length, bad.join('\n')); console.log('every range at its minimum: fine\nsim-shape ok');
