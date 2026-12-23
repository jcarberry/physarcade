// Can a sensible player pick up each kind of toy, and does carelessness cost them? One toy on the floor at a time.
const assert = require('assert'), { PA, solo, table, rate } = require('./sim-botlib.cjs');
const K = Object.keys(PA.CraneSim.KINDS), all = style => K.flatMap(k => Array.from({ length: 6 }, (_, s) => solo(k, s + 1, style)));
const good = all('careful'); console.log('careful:'); table(good);
const bad = all('reckless'); console.log('reckless (full speed, never waits for the swing):'); table(bad);
const light = ['pip', 'bun', 'moss', 'blob'];
console.log(`light/medium: careful ${(rate(good, light) * 100).toFixed(0)}%, reckless ${(rate(bad, light) * 100).toFixed(0)}%`);
assert(rate(good, light) >= 0.6, 'careful play should work'); assert(rate(bad) < rate(good) * 0.6, 'recklessness should cost');
console.log('sim-bot-solo ok');
