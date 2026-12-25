// Squirt played by a bot: boards ride in without swinging over the rail, water pushes them away, good shots drop several.
'use strict';
const { play } = require('./squirt-bot.js');
for (const seed of [9, 12]) play(seed);
console.log('squirt play ok');
