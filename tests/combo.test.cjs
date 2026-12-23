// Combo rules, and its debris on a real board. Run: node tests/combo.test.cjs
'use strict';
const assert = require('assert');
require('../crane/sim.js'); require('../crane/combo.js');
const PA = require('../crane/game.js'), { Combo } = PA;
const sim = PA.CraneSim.create({ seed: 3, toys: 6 }), toy = sim.toys[0], DT = 1 / 60;

for (let m = 3; m <= Combo.MAX; m++) assert.ok(Combo.lasts(m) < Combo.lasts(m - 1));
{ // each delivery pays the multiplier it met, then raises it, up to the top
  const c = Combo.create(), paid = []; for (let i = 0; i < 10; i++) paid.push(c.hit(toy, sim));
  assert.deepStrictEqual(paid, [1, 2, 3, 4, 5, 6, 7, 8, 8, 8]);
  // and drains level by level, quicker at the top
  const at = []; let t = 0, last = 0; while (c.mult > 1) { t += DT; if (c.update(DT, true, sim)) { at.push(t - last); last = t; } assert.ok(t < 200); }
  assert.strictEqual(at.length, 7); at.forEach((s, i) => assert.ok(Math.abs(s - Combo.lasts(8 - i)) < 0.05, `level ${8 - i} lasted ${s}`));
}
{ // the clock stopped: nothing drains, but the debris keeps falling and goes away
  const c = Combo.create(); c.hit(toy, sim); const n = c.fx.count; assert.ok(n > 10);
  for (let i = 0; i < 600; i++) c.update(DT, false, sim);
  assert.deepStrictEqual([c.mult, c.fill, c.fx.count], [2, 1, 0]);
  c.end(); assert.ok(c.fx.count > 50, 'the bar falls apart'); assert.strictEqual(c.mult, 1);
  c.reset(); assert.strictEqual(c.fx.count, 0);
}
{ // stays finite and bounded in a storm, and draws only finite numbers
  const c = Combo.create(), R = { rect(...a) { for (const v of a) assert.ok(Number.isFinite(v)); } };
  for (let i = 0; i < 900; i++) { if (i % 5 === 0) c.hit(i % 2 ? toy : null, sim); c.update(i % 7 ? DT : 0.25, true, sim); c.fx.back(R); c.fx.front(R); assert.ok(c.fx.count <= 420); }
}
{ // in the game: score, max score and restart
  const env = { makeSim: () => ({ ...sim, step() {}, drainEvents() { return this.q ? this.q.splice(0) : []; }, spawnToy() {} }), seed: 1, kinds: { a: { value: 10 } }, combo: Combo.create() };
  const g = PA.CraneGame.create(env), drop = n => { g.sim.q = Array.from({ length: n }, () => ({ type: 'delivered', toy: { kind: 'a', color: '#ffffff' } })); g.update(DT); };
  g.press('left', 'k'); drop(1); assert.strictEqual(g.view.score, 10); drop(2); assert.strictEqual(g.view.score, 10 + 20 + 30);
  assert.match(g.view.message, /x3/); g.restart(); assert.strictEqual(env.combo.mult, 1);
}
console.log('combo ok');
{ const c = Combo.create({ looks: false }); assert.strictEqual(c.fx, null); assert.deepStrictEqual([c.hit(toy, sim), c.hit(toy, sim)], [1, 2]); c.update(30, true, sim); c.end(); c.reset(); console.log('rules only ok'); }
