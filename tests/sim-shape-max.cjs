// The high end of every panel range, one at a time.
const assert = require('assert'), { RANGE, stress } = require('./sim-shapelib.cjs'), bad = [];
for (const k in RANGE) for (const seed of [globalThis.SEED || 1]) { const r = stress({ [k]: RANGE[k][1] }, seed); if (r.bad.length) bad.push(`${k} max seed ${seed}: ${r.bad}`); }
assert(!bad.length, bad.join('\n')); console.log('every range at its maximum: fine\nsim-shape-max ok');
