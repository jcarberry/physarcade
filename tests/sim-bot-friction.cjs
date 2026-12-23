// The grip is friction and nothing else: same careful player, jaws made of ice.
const assert = require('assert'), { PA, solo, table, rate } = require('./sim-botlib.cjs');
const K = Object.keys(PA.CraneSim.KINDS), all = tune => K.flatMap(k => Array.from({ length: 5 }, (_, s) => solo(k, s + 1, 'careful', { tune })));
const grip = all({}), ice = all({ muGrip: 0, muBack: 0 });
console.log('normal jaws:'); table(grip); console.log('frictionless jaws:'); table(ice);
console.log(`delivered: ${(rate(grip) * 100).toFixed(0)}% with friction, ${(rate(ice) * 100).toFixed(0)}% without`);
assert(rate(ice) < 0.25 && rate(ice) < rate(grip) / 3, 'something other than friction is holding toys');
console.log('sim-bot-friction ok');
