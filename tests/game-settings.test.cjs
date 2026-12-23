// Settings: storage, mapping to the sim, round time, max score, and which rounds may set the saved best. Run: node tests/game-settings.test.cjs
'use strict';
const assert = require('assert');
require('../crane/sim.js'); require('../crane/settings.js');
const PA = require('../crane/game.js'), { CraneSettings: C, CraneGame: G } = PA;

const memory = (data = {}) => ({ data, getItem: k => k in data ? data[k] : null, setItem(k, v) { data[k] = String(v); }, removeItem(k) { delete data[k]; } });
function setup(data) {
  const storage = memory(data), settings = C.create(storage), made = [];
  const makeSim = seed => { const o = settings.simOptions(seed); made.push(o);
    return { tune: { ...o.tune }, trolley: { vx: 0 }, wireLength: 1, toys: [{ id: 1, kind: 'a' }], queue: [], step() {}, drainEvents() { return this.queue.splice(0); }, spawnToy() {} }; };
  const env = { makeSim, settings, seed: 5, kinds: { a: { value: 30 } }, storage, paused: false }, game = G.create(env);
  settings.onChange(late => game.applySettings(late));
  const deliver = () => { game.sim.queue.push({ type: 'delivered', toy: game.sim.toys[0], power: 1 }); game.update(0.01); };
  return { storage, settings, made, env, game, deliver, go: () => game.press('left', 'k') };
}

// every slider position maps to a value in range and back, and the default is where the slider rests
for (const [k, p] of Object.entries(C.PARAMS)) {
  const [lo, hi] = C.span(p); assert.strictEqual(C.toValue(p, 0), p.def); assert.strictEqual(C.toValue(p, lo), p.min, k); assert.strictEqual(C.toValue(p, hi), p.max, k);
  for (let i = lo; i <= hi; i++) assert.strictEqual(C.toValue(p, C.toPos(p, C.toValue(p, i))), C.toValue(p, i), k);
  for (const key of p.tune || []) assert.ok(Number.isFinite(PA.CraneSim.TUNE[key]), key);
}
// damaged storage is ignored piece by piece
for (const bad of ['nonsense', '[]', 'null', '7', '{"gravity":"x","__proto__":{"bags":3},"zzz":1}']) assert.strictEqual(C.create(memory({ [C.KEY]: bad })).count, 0, bad);
assert.strictEqual(C.create(memory({ [C.KEY]: '{"gravity":99,"bags":3.4}' })).get('gravity'), 2.5);
assert.strictEqual(C.create({ getItem() { throw 1; } }).get('bags'), C.PARAMS.bags.def); assert.strictEqual(C.create(null).count, 0);

{ // before the round starts everything shows at once
  const { settings, game, made, storage } = setup();
  assert.strictEqual(made[0].toys, C.PARAMS.bags.def); assert.deepStrictEqual(made[0].shape, { bagSize: 0.8, spread: 2.5 });
  settings.set('time', 120); assert.strictEqual(game.view.time, 120);
  settings.set('bags', 3); settings.set('beans', 7); assert.deepStrictEqual([made.at(-1).toys, made.at(-1).shape, made.at(-1).seed], [3, { bagSize: 0.8, spread: 2.5, beans: 7 }, 5]);
  assert.strictEqual(JSON.parse(storage.data[C.KEY]).bags, 3);
  settings.reset(); assert.strictEqual(game.view.time, G.ROUND_TIME); assert.ok(!(C.KEY in storage.data));
}
{ // during a round: physics at once, the rest with the next one
  const { settings, game, made, go } = setup(); go();
  const n = made.length, g = game.sim.tune.gravity;
  settings.set('gravity', 0.5); assert.strictEqual(game.sim.tune.gravity, g * 0.5);
  settings.set('time', 300); settings.set('goal', 50); assert.strictEqual(made.length, n); assert.ok(game.view.time <= 60);
  game.restart(); assert.strictEqual(game.view.time, 300);
}
{ // max score ends the round with the time it took
  const { settings, game, deliver, go } = setup(); settings.set('goal', 50); go();
  for (let i = 0; i < 100; i++) game.update(0.05);
  deliver(); assert.strictEqual(game.view.state, 'play');
  deliver(); assert.strictEqual(game.view.state, 'over'); assert.match(game.view.message, /^Reached 50 in 0:05! /); assert.ok(game.view.time > 0);
  game.update(0.05); assert.match(game.view.message, /^Reached 50/);
}
{ // only rounds played on the defaults throughout touch the saved best
  const { settings, game, storage, deliver, go } = setup({ [G.BEST_KEY]: '20' });
  assert.strictEqual(game.view.best, 20);
  go(); deliver(); assert.strictEqual(storage.data[G.BEST_KEY], '30');
  settings.set('gravity', 0.5); deliver(); deliver(); assert.strictEqual(game.view.best, 90); assert.strictEqual(storage.data[G.BEST_KEY], '30');
  game.restart(); assert.strictEqual(game.view.best, 90);
  settings.set('gravity', 0.6); assert.strictEqual(game.view.best, 0, 'other settings, other best');
  settings.reset(); assert.strictEqual(game.view.best, 30);
  go(); settings.set('bags', 4); deliver(); deliver(); assert.strictEqual(storage.data[G.BEST_KEY], '60', 'a change for the next round leaves this one honest');
  game.restart(); assert.strictEqual(game.view.best, 0);
}
{ // the clock waits while the panel covers the controls
  const { env, game, go } = setup(); go(); game.update(0.05); const t = game.view.time;
  env.paused = true; game.update(0.05); assert.strictEqual(game.view.time, t); env.paused = false; game.update(0.05); assert.ok(game.view.time < t);
}
console.log('game settings ok');
