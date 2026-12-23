// Heaviest sensible pile: 16 bags averaging 10 beans.
const assert = require('assert'), { stress } = require('./sim-shapelib.cjs');
stress({}, 1, 4); const a = stress({ bags: 16, beans: 10 }, 1, 12), b = stress({ bags: 16 }, 1, 12);
console.log(`step(1/60): 16 bags x 10 beans ${a.ms.toFixed(2)} ms (create ${a.create.toFixed(0)} ms), 16 bags x 4 ${b.ms.toFixed(2)} ms`);
assert(a.ms < 12, 'far too slow'); console.log('sim-shape-timing ok');
