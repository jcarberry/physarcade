// The physics panel's ranges (physarcade-versus/PROTOCOL.md) and a stress run that looks for anything breaking.
const PA = require('../crane/sim.js'), T = PA.CraneSim.TUNE;
const RANGE = { // key: [min, max], default 1 except bags 8, beans 4
  bags: [1, 16], bagsize: [0.6, 1.5], bagfric: [0, 3], soft: [0.3, 4], stretch: [0.2, 5], beans: [0, 10], beansize: [0.5, 1.6], beanmass: [0.2, 4],
  beanfric: [0, 3], trolley: [0.4, 3], winch: [0.4, 3], jaw: [0.3, 3], strength: [0.2, 4], grip: [0, 3], gravity: [0.2, 2.5], swing: [0, 5], wire: [0, 6],
};
const TUNES = { bagfric: ['muBag', 'muFloor'], soft: ['squish'], stretch: ['stretch'], beanfric: ['muIn'], trolley: ['trolleySpeed', 'trolleyAccel', 'trolleyBrake'], winch: ['winchDown', 'winchUp', 'winchAccel'],
  jaw: ['jawSpeed'], strength: ['jawTorque'], grip: ['muGrip'], gravity: ['gravity'], swing: ['airDrag'], wire: ['wireBend'] };
function options(p) {
  const tune = {}; for (const k in TUNES) if (p[k] !== undefined) for (const t of TUNES[k]) tune[t] = T[t] * p[k];
  return { tune, toys: p.bags === undefined ? 8 : p.bags, shape: { beans: p.beans, beanSize: p.beansize, beanMass: p.beanmass, bagSize: p.bagsize } };
}
const inside = (P, x, y) => { let c = false; for (let i = P.length - 1, j = 0; j < P.length; i = j++) if ((P[i].y > y) !== (P[j].y > y) && x < P[i].x + (P[j].x - P[i].x) * (y - P[i].y) / (P[j].y - P[i].y)) c = !c; return c; };
const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const crossed = P => { const n = P.length; for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue;
  const a = P[i], b = P[i + 1], c = P[j], d = P[(j + 1) % n]; if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) return true; } return false; };

// Returns {bad: [...], ms, ...}. Random analog input for `secs`, then hands off for 4 s to see whether tangles undo themselves.
function stress(p, seed, secs = 20, live) {
  const o = options(p), t0 = performance.now(), s = PA.CraneSim.create(Object.assign({ seed }, live ? { toys: o.toys, shape: o.shape } : o)), create = performance.now() - t0;
  if (live) Object.assign(s.tune, o.tune);
  const R = PA.Phys.rng(seed * 31 + 7), want = o.toys, bad = new Set(), age = {}; let inp = {}, tangle = 0, long = 0, ms = 0, delivered = 0, wire = 0, vmax = 0; const n0 = s.toys.length;
  const frames = Math.round((secs + 4) * 60);
  for (let i = 0; i < frames; i++) {
    if (i % 20 === 0) inp = i > secs * 60 ? {} : { x: R() < 0.3 ? 0 : R() * 2 - 1, y: R() * 2 - 0.9, closed: R() < 0.5 };
    const t = performance.now(); s.step(1 / 60, inp); ms += performance.now() - t;
    for (const e of s.drainEvents()) if (e.type === 'delivered') delivered++;
    if (i % 60 === 0 && s.toys.length < want && i < secs * 60) s.spawnToy();
    if (!Number.isFinite(s.claw.x + s.claw.y + s.claw.angle + s.tension)) { bad.add('NaN claw'); break; }
    let L = 0; for (let k = 1; k < s.wire.length; k++) L += Math.hypot(s.wire[k].x - s.wire[k - 1].x, s.wire[k].y - s.wire[k - 1].y);
    wire = Math.max(wire, Math.abs(L / s.wireLength - 1));
    for (const y of s.toys) {
      if (!Number.isFinite(y.x + y.y + y.angle + y.squash)) { bad.add('NaN toy'); break; }
      if (y.x < s.bounds.left - 2 || y.x > s.bounds.right + 2 || (y.x > s.bounds.chuteRight + 4 && y.y > s.bounds.floor + 2) || y.y > 330 || y.y < -900) bad.add('toy escaped');
      if (i % 3 === 0) { for (const l of y.lumps) if (!inside(y.skin, l.x, l.y)) bad.add('ball out');
        if (crossed(y.skin)) { tangle++; age[y.id] = (age[y.id] || 0) + 3; long = Math.max(long, age[y.id]); if (i > frames - 4) bad.add('tangled at the end'); } else age[y.id] = 0; }
    }
  }
  const rescues = s.stats.rescues + s._.bags.reduce((a, b) => a + b.rescues, 0); if (rescues) bad.add('rescues ' + rescues);
  const rest = s._.bags.reduce((m, b) => Math.max(m, Math.hypot(b.cvx, b.cvy)), 0);
  return { bad: [...bad], ms: ms / frames, create, reknits: s._.bags.reduce((a, b) => a + b.reknits, 0), tangle, long, delivered, wire, rest, start: n0, end: s.toys.length, sim: s };
}
module.exports = { PA, RANGE, options, stress };
