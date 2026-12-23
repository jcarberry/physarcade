// Every toy falls through the chute, wherever it is let go, even half over the divider; same seed + inputs = same game.
const assert = require('assert'), PA = require('../crane/sim.js'), DT = 1 / 60;
const B = PA.CraneSim.create({ toys: 0 }).bounds; let worst = 0;
for (const kind in PA.CraneSim.KINDS) for (let k = 0; k < 9; k++) {
  const s = PA.CraneSim.create({ seed: k + 1, toys: 0 }), r = PA.CraneSim.KINDS[kind].r;
  for (let i = 0; i < 90; i++) s.step(DT, { right: true });            // claw out of the way
  s._.place(kind, B.left + r + 1 + (B.chuteRight - 4 - B.left - r) * k / 8, 90, k); let t = 0;
  while (s.toys.length && t < 12) { s.step(DT, {}); t += DT; }
  const toy = s.toys[0]; if (toy) { assert(toy.x > B.chuteRight, `${kind} jammed in the chute at ${toy.x.toFixed(0)},${toy.y.toFixed(0)}`); } else worst = Math.max(worst, t);
}
console.log(`no jams; slowest fall ${worst.toFixed(2)} s`);
{ // two at once
  for (let k = 0; k < 6; k++) { const s = PA.CraneSim.create({ seed: k + 1, toys: 0 }); for (let i = 0; i < 90; i++) s.step(DT, { right: true });
    s._.place('boulder', 32 + k, 120, 0); s._.place('plum', 45 - k, 70, 1); for (let i = 0; i < 600; i++) s.step(DT, {}); assert(!s.toys.some(t => t.x < B.chuteRight), 'pair jammed'); }
  console.log('pairs fall through');
}
{
  const play = () => { const s = PA.CraneSim.create({ seed: 11, toys: 8 }), R = PA.Phys.rng(4); let h = '', inp = {};
    for (let i = 0; i < 1500; i++) { if (i % 20 === 0) inp = { left: R() < 0.4, right: R() < 0.5, down: R() < 0.6, up: R() < 0.4, closed: R() < 0.5 }; s.step(DT, inp); if (i % 300 === 299) h += JSON.stringify([s.toys, s.claw, s.wire]); } return h; };
  const a = play(); assert.strictEqual(a, play()); assert.notStrictEqual(PA.CraneSim.create({ seed: 1 }).toys[0].x, PA.CraneSim.create({ seed: 2 }).toys[0].x); console.log('deterministic');
}
{ // contract shape
  const s = PA.CraneSim.create({ seed: 1 }); s.step(DT, {});
  for (const t of s.toys) { assert.strictEqual(t.skin.length, t.restSkin.length); assert(t.skin.length >= 16 && t.skin.length <= 28 && t.lumps.length >= 3 && t.lumps.length <= 5 && t.squash >= 0 && t.squash <= 1); }
  assert(s.spawnToy('pip').kind === 'pip' && s.spawnToy().id > 0);
}
console.log('sim-chute ok');
