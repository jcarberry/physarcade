// The real game: a pile of 8, topped up. Each try picks one of the better placed toys and must put that toy down the chute.
const assert = require('assert'), { pile, table, rate } = require('./sim-botlib.cjs');
const from = +(process.argv[2] || globalThis.FROM || 1), n = +(process.argv[3] || 8), rows = [];
for (let s = from; s < from + n; s++) rows.push(...pile(s, 'careful', 4));
console.log(`careful, pile: ${(rate(rows) * 100).toFixed(0)}% of ${rows.length} delivered`); table(rows);
assert(rate(rows, ['pip', 'bun', 'moss', 'blob']) >= 0.6, 'light/medium toys should usually come out');
console.log('sim-bot-pile ok');
