// All ranges at once: both corners and random mixes. A ball may very rarely have to be put back here, but nothing may stay broken.
// Split over three files (PART 0..2) that run at the same time; together they cover both corners and all ten mixes.
const assert = require('assert'), { PA, RANGE, stress } = require('./sim-shapelib.cjs'), R = PA.Phys.rng(globalThis.MIX || 5), bad = [], PART = globalThis.PART || 0; let fixes = 0, n = 0;
const go = (name, p, seed) => { const r = stress(p, seed), b = r.bad.filter(x => !/^rescues/.test(x)); n++; fixes += r.reknits;
  if (b.length || r.sim.stats.rescues > 40) bad.push(`${name} seed ${seed}: ${r.bad} ${JSON.stringify(p)}`); };
const corner = e => Object.fromEntries(Object.keys(RANGE).map(k => [k, RANGE[k][e]]));
if (!globalThis.MIX) { if (PART === 1) go('all min', corner(0), 1); if (PART === 2) go('all max', corner(1), 1); }
for (let i = 0; i < 10; i++) { const p = {}; for (const k in RANGE) { const [a, b] = RANGE[k], u = R(); p[k] = R() < 0.35 ? (u < 0.5 ? a : b) : a + (b - a) * u; } p.bags = Math.round(p.bags); if (i % 3 === PART) go('mix ' + i, p, i + 1); }
console.log(`${n} runs of 24 s, ${bad.length} broken, ${fixes} skins laid out afresh`); assert(!bad.length, bad.join('\n')); console.log('sim-shape-mix ok');
