// A player for the crane that only uses the public interface: reads sim.trolley/claw/toys/bounds, presses buttons.
const PA = require('../crane/sim.js');
const DT = 1 / 60;

// Plays one grab. style 'careful' damps swing before every step; 'reckless' holds the stick at full speed throughout.
// Returns {kind, ok, held}: ok = the aimed-at toy (or, if missed, nothing else counts) went down the chute.
function grab(sim, toy, style, o = {}) {
  const b = sim.bounds, chute = (b.chuteLeft + b.chuteRight) / 2, inp = { left: false, right: false, up: false, down: false, closed: false };
  const careful = style === 'careful', log = o.onFrame; let ok = false, held = false, t = 0, phase = '';
  const step = () => {
    sim.step(DT, inp); t += DT;
    for (const e of sim.drainEvents()) { if (e.type === 'delivered' && e.toy === toy) ok = true; if (e.type === 'grab' && e.toy === toy) held = true; }
    if (log) log(phase, sim, inp, t);
  };
  // go to x; a careful player leans the trolley toward the claw to soak up the swing
  const steer = x => {
    let v = careful ? 2.6 * (x - sim.trolley.x) + 2.2 * (sim.claw.x - sim.trolley.x) : 30 * (x - sim.trolley.x);
    const cap = careful ? (o.speed || 60) : 200; v = Math.max(-cap, Math.min(cap, v));
    inp.right = sim.trolley.vx < v - 4 && v > -2; inp.left = sim.trolley.vx > v + 4 && v < 2;
  };
  const still = x => Math.abs(sim.claw.x - x) < 2.5 && Math.abs(sim.claw.vx) < 7;
  const upTo = (secs, f) => { for (let k = 0; k < secs / DT; k++) { if (f() === true) return; step(); } };
  phase = 'aim'; upTo(9, () => { steer(toy.x + (o.offset || 0)); return careful ? still(toy.x + (o.offset || 0)) : Math.abs(sim.trolley.x - toy.x) < 4; });
  phase = 'lower'; inp.down = true;
  let slackFor = 0;
  upTo(5, () => {
    steer(toy.x + (o.offset || 0)); slackFor = sim.tension < 0.35 ? slackFor + DT : 0;
    return slackFor > 0.12 || sim.claw.y > b.floor - 46;
  });
  inp.down = inp.left = inp.right = false;
  phase = 'close'; inp.closed = true; upTo(0.7, () => {});
  phase = 'lift'; inp.up = true; upTo(4, () => sim.claw.y < b.railY + 34 || (toy.y < b.chuteTop - 45 && sim.claw.y < 105));
  inp.up = false;
  phase = 'carry'; upTo(careful ? 9 : 3.5, () => { steer(chute); return careful ? still(chute) : Math.abs(sim.trolley.x - chute) < 4; });
  inp.left = inp.right = false;
  phase = 'open'; inp.closed = false; upTo(2.2, () => ok);
  return { kind: toy.kind, ok, held };
}

// A toy with nothing lying on it.
function exposed(sim, toy) { return !sim.toys.some(u => u !== toy && u.y < toy.y - 6 && Math.abs(u.x - toy.x) < 20); }

// How freely the two tips can come down beside a toy: the nearest neighbour poking up where a tip has to go.
function room(sim, toy) {
  let r = 99;
  for (const u of sim.toys) if (u !== toy) for (const p of u.skin) {
    const dx = Math.abs(Math.abs(p.x - toy.x) - 25); if (dx < 5) r = Math.min(r, p.y - toy.y + 8);
  }
  if (toy.x < sim.bounds.chuteRight + 26 || toy.x > sim.bounds.right - 26) r = Math.min(r, 0);
  return r;
}

function table(rows) {
  const by = {}; for (const r of rows) { const k = by[r.kind] = by[r.kind] || { n: 0, held: 0, ok: 0 }; k.n++; k.held += r.held; k.ok += r.ok; }
  for (const k in PA.CraneSim.KINDS) if (by[k]) console.log('  ' + k.padEnd(9), `n=${by[k].n}`.padEnd(6), `lifted ${Math.round(100 * by[k].held / by[k].n)}%`.padEnd(12), `delivered ${Math.round(100 * by[k].ok / by[k].n)}%`);
  return by;
}
const rate = (rows, kinds) => { const r = rows.filter(q => !kinds || kinds.includes(q.kind)); return r.length ? r.filter(q => q.ok).length / r.length : NaN; };

// One toy alone on the floor at a random place.
function solo(kind, seed, style, opts) {
  const sim = PA.CraneSim.create(Object.assign({ seed, toys: 0 }, opts)); const toy = sim.spawnToy(kind);
  for (let i = 0; i < 150; i++) sim.step(DT, {});
  sim.drainEvents(); return grab(sim, toy, style, opts);
}
// The real thing: a pile, one try at each of several exposed toys, topping up as the game would.
function pile(seed, style, tries, opts) {
  const sim = PA.CraneSim.create(Object.assign({ seed, toys: 8 }, opts)), out = [];
  for (let i = 0; i < tries; i++) {
    const c = sim.toys.filter(t => exposed(sim, t) && t.x > 95 && t.x < 285); if (!c.length) break;
    c.sort((p, q) => room(sim, q) - room(sim, p));                     // a person picks from the easier half
    const toy = c[(seed + i) % Math.ceil(c.length / 2)]; out.push(grab(sim, toy, style, opts));
    while (sim.toys.length < 8) sim.spawnToy(); for (let k = 0; k < 90; k++) sim.step(DT, {}); sim.drainEvents();
  }
  return out;
}
module.exports = { PA, DT, grab, solo, pile, table, rate, exposed };
