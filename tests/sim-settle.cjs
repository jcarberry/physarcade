// A resting pile is calm: no jitter, no creep, no energy gain, and small toys keep some body.
const assert = require('assert'), PA = require('../crane/sim.js'), DT = 1 / 60;
let worstV = 0, worstCreep = 0, thin = 99;
for (let seed = 1; seed <= 12; seed++) {
  const s = PA.CraneSim.create({ seed, toys: 9 }); for (let i = 0; i < 240; i++) s.step(DT, {});
  const at = s.toys.map(t => ({ x: t.x, y: t.y })); let v = 0; s.drainEvents();
  for (let i = 0; i < 300; i++) {
    const was = s.toys.map(t => t.skin.map(p => ({ x: p.x, y: p.y }))); s.step(DT, {});
    s.toys.forEach((t, k) => t.skin.forEach((p, j) => { v = Math.max(v, Math.hypot(p.x - was[k][j].x, p.y - was[k][j].y) / DT); }));
  }
  const creep = Math.max(...s.toys.map((t, k) => Math.hypot(t.x - at[k].x, t.y - at[k].y)));
  for (const t of s.toys) { const ys = t.skin.map(p => p.y); thin = Math.min(thin, (Math.max(...ys) - Math.min(...ys)) / PA.CraneSim.KINDS[t.kind].r); }
  for (const t of s.toys) {                                            // nobody hangs in the air: feet on the floor, a toy or a wall top
    const low = t.skin.reduce((a, p) => p.y > a.y ? p : a);
    const ok = low.y > s.bounds.floor - 2 || Math.abs(low.x - s.bounds.chuteRight) < 6 || s.toys.some(u => u !== t && t.skin.some(p => p.y > t.y && u.skin.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 5)));
    assert(ok, `seed ${seed}: ${t.kind} is floating`);
  }
  const ev = s.drainEvents(); assert(!ev.length, 'events while resting: ' + ev.map(e => e.type));
  console.log(`seed ${seed}: fastest skin point ${v.toFixed(2)} px/s, drift over 5 s ${creep.toFixed(2)} px`);
  worstV = Math.max(worstV, v); worstCreep = Math.max(worstCreep, creep);
}
console.log(`thinnest resting toy is ${thin.toFixed(2)} radii tall (undeformed 2)`);
assert(worstV < 6, 'pile jitters'); assert(worstCreep < 1.5, 'pile creeps'); assert(thin > 0.8, 'pancaked');
console.log('sim-settle ok');
