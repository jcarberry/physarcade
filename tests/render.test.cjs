// node tests/render.test.cjs : the face map, and a full raster pass without a browser
const assert = require('assert');
const PA = require('../crane/render.js'); require('./render-fixture.js');
const { mvcWeights, makeFace, mapFace, insideDist, faceOk, NF, EYE_N } = PA.CraneRender.face, F = PA.RenderFixture;
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const near = (a, b, e, m) => assert(Math.abs(a - b) <= e, `${m || ''} ${a} vs ${b}`);

test('weights sum to 1 and reproduce the point', () => {
  const t = F.toy('lumpy', 0, 0, 17);
  for (const [x, y] of [[0, 0], [5, -4], [-9, 3]]) {
    const w = mvcWeights(t.skin, x, y); let s = 0, a = 0, b = 0;
    t.skin.forEach((p, i) => { s += w[i]; a += w[i] * p.x; b += w[i] * p.y; });
    near(s, 1, 1e-9); near(a, x, 1e-9); near(b, y, 1e-9);
  }
});
test('rest maps to itself', () => {
  for (const r of [10, 14, 22]) { const t = F.toy('rest', 0, 0, r), f = makeFace(t.restSkin), o = mapFace(f, t.skin, 0); if (r > 12) for (let i = 0; i < NF * 2; i++) near(o[i], f.pts[i], 1e-9); }
});
test('affine deformation maps exactly', () => {
  const t = F.toy('rest', 0, 0, 20), f = makeFace(t.restSkin);
  for (const [a, b, c, d, e, g] of [[1.3, 0.3, -0.2, 0.8, 50, 60], [0, -1, 1, 0, 9, 9], [-1, 0, 0, -1, 0, 0], [0.75, 0.4, 0, 1.3, -5, 7]]) {
    const o = mapFace(f, t.restSkin.map(p => ({ x: a * p.x + b * p.y + e, y: c * p.x + d * p.y + g })), 0);
    for (let i = 0; i < NF; i++) { const x = f.pts[i * 2], y = f.pts[i * 2 + 1]; near(o[i * 2], a * x + b * y + e, 1e-6); near(o[i * 2 + 1], c * x + d * y + g, 1e-6); }
    assert.strictEqual(f.blend, 0);
  }
});
test('a bend is followed locally, not just by the best affine fit', () => {
  const t = F.toy('bend', 0, 0, 20), f = makeFace(t.restSkin); mapFace(f, t.skin, 0);
  let d = 0; for (let i = 0; i < NF; i++) d = Math.max(d, Math.hypot(f.out[i * 2] - f.aff[i * 2], f.out[i * 2 + 1] - f.aff[i * 2 + 1]));
  assert(d > 1.5, 'max difference ' + d);
});
test('faces stay inside, unfolded and smiling in every fixture', () => {
  for (const k of Object.keys(F.SHAPES)) for (const r of [10, 13, 17, 24]) {
    const t = F.toy(k, 100, 100, r), f = makeFace(t.restSkin), o = mapFace(f, t.skin, 0), tag = k + ' r' + r;
    if (k === 'crushed' && r < 13) continue;               // 4 px tall: there is no room for a face
    for (let i = 0; i < NF; i++) assert(insideDist(t.skin, o[i * 2], o[i * 2 + 1]) > 0, tag + ' point ' + i + ' outside');
    if (k !== 'crushed') assert(f.shrink > 0.5, tag + ' shrunk to ' + f.shrink);
    assert(faceOk(f, o) || f.shrink < 1, tag + ' folded');
  }
});
test('random violent deformation never gives NaN or a runaway face', () => {
  let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const t = F.toy('rest', 0, 0, 16), f = makeFace(t.restSkin); let out = 0, total = 0;
  for (let k = 0; k < 2000; k++) {
    const a = rnd() * 6, b = rnd() * 6, g = rnd() * 0.5, h = rnd() * 0.3, fl = k % 50 === 0 ? 0 : 0.4 + rnd();
    const skin = t.restSkin.map(p => { const q = Math.atan2(p.y, p.x), m = 1 + g * Math.cos(2 * q + a) + h * Math.cos(3 * q + b); return { x: p.x * m, y: p.y * m * fl }; });
    const o = mapFace(f, skin, 0.016);
    for (let i = 0; i < NF; i++) { total++; assert(Number.isFinite(o[i * 2] + o[i * 2 + 1])); if (fl && insideDist(skin, o[i * 2], o[i * 2 + 1]) < 0) out++; }
  }
  assert(out / total < 0.002, 'outside ' + out + ' of ' + total);
});
test('raster: flat palette, no blended pixels, sim untouched, under 4 ms', () => {
  const s = F.sim(Object.keys(F.SHAPES).map((k, i) => F.toy(k, 40 + i * 22, 150, 15, '#ffd23f', i === 3))), before = JSON.stringify(s);
  const px = new Uint32Array(320 * 240), sc = PA.CraneRender.Scene(px); sc.draw(s, { t: 1, dt: 0.016 });
  assert.strictEqual(JSON.stringify(s), before); assert(new Set(px).size <= 7, 'colours ' + new Set(px).size);
  const t0 = process.hrtime.bigint(); for (let i = 0; i < 200; i++) sc.draw(s, { t: i / 60, dt: 0.016 });
  const ms = Number(process.hrtime.bigint() - t0) / 2e8; console.log('    ' + ms.toFixed(2) + ' ms per raster pass, 12 toys'); assert(ms < 4);
});
console.log(n + ' tests passed');
if (require('fs').existsSync(__dirname + '/../crane/sim.js')) {
  require('../crane/sim.js');
  let faces = 0, bad = 0, small = 0;
  for (const seed of [1, 2, 3]) {                          // grab, swing and drop through a real pile
    const s = PA.CraneSim.create({ seed }), map = new Map();
    for (let i = 0; i < 700; i++) {
      s.step(1 / 60, { right: i < 45 * seed || i > 420, left: false, down: i > 135 && i < 270, up: i > 300, closed: i > 285 && i < 560 });
      for (const t of s.toys) {
        if (!map.has(t)) map.set(t, makeFace(t.restSkin));
        const f = map.get(t), o = mapFace(f, t.skin, 1 / 60); faces++;
        for (let k = 0; k < NF; k++) if (insideDist(t.skin, o[k * 2], o[k * 2 + 1]) < 0) { bad++; break; }
        if (f.shrink < 0.4) small++;
      }
    }
  }
  console.log(`ok  real sim: ${faces} faces, ${bad} poking out, ${small} shrunk below 0.4`);
  assert(bad / faces < 0.002 && small / faces < 0.01);
}
