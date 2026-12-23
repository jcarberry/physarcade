// Random input and odd time steps: balls stay in their bags, skins stay simple loops the right way out, nothing goes NaN.
const assert = require('assert'), PA = require('../crane/sim.js'), DT = 1 / 60;
const inside = (P, x, y) => { let c = false; for (let i = P.length - 1, j = 0; j < P.length; i = j++) if ((P[i].y > y) !== (P[j].y > y) && x < P[i].x + (P[j].x - P[i].x) * (y - P[i].y) / (P[j].y - P[i].y)) c = !c; return c; };
const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const crosses = P => { const n = P.length; let k = 0; for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue;
  const a = P[i], b = P[i + 1], c = P[j], d = P[(j + 1) % n]; if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) k++; } return k; };
const area = P => { let A = 0; for (let i = P.length - 1, j = 0; j < P.length; i = j++) A += P[i].x * P[j].y - P[j].x * P[i].y; return A / 2; };
const seeds = (process.argv[2] || '1,2,3,4,5,6').split(',').map(Number); let delivered = 0, stab = 0, crossed = 0, longest = 0, frames = 0, minA = 9;
for (const seed of seeds) {
  const s = PA.CraneSim.create({ seed, toys: 9 }), R = PA.Phys.rng(seed * 77); let inp = {}, streak = {};
  for (let i = 0; i < 3600; i++) {
    if (i % 12 === 0 && R() < 0.5) inp = { left: R() < 0.4, right: R() < 0.4, up: R() < 0.35, down: R() < 0.5, closed: R() < 0.5 };
    if (seed % 2 === 0 && i % 5 === 0) inp = { left: R() < 0.5, right: R() < 0.5, up: R() < 0.5, down: R() < 0.5, closed: R() < 0.5 };   // mashing
    s.step(DT, inp); frames++;
    while (s.toys.length < 9) s.spawnToy();
    for (const e of s.drainEvents()) if (e.type === 'delivered') delivered++;
    assert(Number.isFinite(s.claw.x + s.claw.y + s.claw.angle + s.tension + s.claw.squeeze), 'NaN');
    for (const t of s.toys) {
      for (const l of t.lumps) assert(inside(t.skin, l.x, l.y), `seed ${seed} frame ${i}: ball outside ${t.kind}`);
      const A = area(t.skin) / area(t.restSkin); minA = Math.min(minA, A); assert(A > 0.3, `skin collapsed or inverted: ${A}`);
      const c = crosses(t.skin); if (c) { crossed++; streak[t.id] = (streak[t.id] || 0) + 1; longest = Math.max(longest, streak[t.id]); } else streak[t.id] = 0;
      for (const j of s.claw.prongs) for (const p of j) if (inside(t.skin, p.x, p.y)) { stab++; break; }
    }
  }
  assert.strictEqual(s.stats.rescues + s._.bags.reduce((a, b) => a + b.rescues, 0), 0, 'a ball had to be put back');
}
console.log(`${seeds.length} seeds x 60 s: ${delivered} delivered by luck, smallest area ${minA.toFixed(2)} of rest`);
console.log(`toy-frames with a self-crossing skin: ${crossed} of ${frames * 9}, longest ${longest} frames; toy-frames with a jaw joint inside a skin: ${stab}`);
assert(longest < 30, 'a skin stayed tangled'); assert(stab < frames * 9 * 0.001, 'jaws tunnel into skins');
{
  const s = PA.CraneSim.create({ seed: 5, toys: 6 }), R = PA.Phys.rng(9), dts = [0, 0.001, 0.25, 1 / 60, 1 / 144, NaN, -1, 3];
  for (let i = 0; i < 900; i++) s.step(dts[Math.floor(R() * dts.length)], { left: R() < 0.5, right: R() < 0.5, down: R() < 0.6, up: R() < 0.3, closed: R() < 0.5 });
  assert(s.toys.every(t => Number.isFinite(t.x + t.y + t.angle + t.squash)) && Number.isFinite(s.claw.x)); s.step(DT); console.log('odd dt ok');
}
console.log('sim-fuzz ok');
