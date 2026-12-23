// shared/stick.js against a stub DOM: curve, dead zone, axis assist, fingers, cancel, blur, rotation. Run: node tests/stick.test.cjs
'use strict';
const assert = require('assert'), path = require('path');
const Stick = require(path.join(__dirname, '../shared/stick.js')).Stick;

const bus = () => {
  const L = {};
  return { L, addEventListener: (n, f) => (L[n] = L[n] || []).push(f), fire: (n, e = {}) => (L[n] || []).forEach(f => f({ preventDefault() {}, ...e })) };
};
function setup() {
  const win = Object.assign(bus(), { innerWidth: 390, innerHeight: 780 }), doc = Object.assign(bus(), { hidden: false });
  const colours = [], ctx = { clearRect() { colours.length = 0; }, fillRect() {}, set fillStyle(v) { colours.push(v); } };
  doc.createElement = () => ({ style: {}, getContext: () => ctx });
  Object.assign(globalThis, { window: win, document: doc, getComputedStyle: () => ({ position: 'static' }) });
  const el = Object.assign(bus(), {
    style: {}, clientWidth: 195, clientHeight: 180, appendChild() {}, setPointerCapture() {}, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 560 }),
  });
  const moves = [], stick = Stick.create(el, (x, y) => moves.push([x, y]));
  const touch = (type, id, x, y) => el.fire(type, { pointerId: id, button: 0, clientX: x, clientY: y });
  return { win, doc, el, stick, moves, touch, colours };
}
const at = s => [s.x, s.y];

const tests = {
  'shape: dead zone, fine control, full speed, radial'() {
    assert.deepStrictEqual(Stick.shape(0.1, 0.05), { x: 0, y: 0 });
    assert.deepStrictEqual(Stick.shape(NaN, 0), { x: 0, y: 0 });
    assert.strictEqual(Stick.shape(1, 0).x, 1);
    assert.strictEqual(Stick.shape(0, -1).y, -1);
    assert.ok(Stick.shape(0.3, 0).x > 0 && Stick.shape(0.3, 0).x < 0.15, 'crawl');
    let prev = 0;
    for (let m = 0; m <= 1.001; m += 0.05) { const v = Stick.shape(m, 0).x; assert.ok(v >= prev); prev = v; }
    const d = Stick.shape(Math.SQRT1_2, Math.SQRT1_2);
    assert.ok(Math.abs(d.x - d.y) < 1e-9 && Math.abs(Math.hypot(d.x, d.y) - 1) < 1e-9);
  },
  'shape: a mostly-down push does not drift, with no jump at the edge of the assist'() {
    const a = deg => Stick.shape(Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180));
    assert.strictEqual(a(12).x, 0);
    assert.strictEqual(a(-12).x, 0);
    assert.ok(a(16).x > 0 && a(16).x < 0.05);
    assert.strictEqual(a(80).y, 0);
  },
  'ring re-centres under the thumb; sliding outside keeps full deflection'() {
    const { stick, touch, moves } = setup();
    touch('pointerdown', 1, 100, 650);
    assert.deepStrictEqual(at(stick), [0, 0]);
    touch('pointermove', 1, 100, 900);
    assert.deepStrictEqual(at(stick), [0, 1]);
    touch('pointermove', 1, 2000, 650);
    assert.deepStrictEqual(at(stick), [1, 0]);
    touch('pointerup', 1, 2000, 650);
    assert.deepStrictEqual(at(stick), [0, 0]);
    assert.deepStrictEqual(moves[moves.length - 1], [0, 0]);
  },
  'full speed stays reachable when the thumb lands by the screen edge'() {
    const { stick, touch } = setup();
    touch('pointerdown', 1, 30, 700); touch('pointermove', 1, 1, 700);
    assert.strictEqual(stick.x, -1);
  },
  'extra fingers are ignored'() {
    const { stick, touch } = setup();
    touch('pointerdown', 1, 100, 650); touch('pointermove', 1, 200, 650);
    touch('pointerdown', 2, 40, 600); touch('pointermove', 2, 0, 600); touch('pointerup', 2, 0, 600); touch('pointercancel', 2, 0, 600);
    assert.strictEqual(stick.x, 1);
  },
  'cancel, lost capture, blur, hidden tab, rotation and release() all let go'() {
    for (const letGo of [
      s => s.touch('pointercancel', 1, 0, 0), s => s.touch('lostpointercapture', 1, 0, 0), s => s.win.fire('blur'),
      s => { s.doc.hidden = true; s.doc.fire('visibilitychange'); },
      s => { s.win.innerWidth = 780; s.win.innerHeight = 390; s.win.fire('resize'); }, s => s.stick.release(),
    ]) {
      const s = setup();
      s.touch('pointerdown', 1, 100, 650); s.touch('pointermove', 1, 200, 650);
      letGo(s);
      assert.deepStrictEqual(at(s.stick), [0, 0]);
      s.touch('pointermove', 1, 200, 650);
      assert.deepStrictEqual(at(s.stick), [0, 0], 'the old finger is dead');
      s.touch('pointerdown', 3, 100, 650); s.touch('pointermove', 3, 0, 650);
      assert.strictEqual(s.stick.x, -1, 'and a new one works');
    }
  },
  'a resize that is not a rotation keeps the stick'() {
    const s = setup();
    s.touch('pointerdown', 1, 100, 650); s.touch('pointermove', 1, 200, 650);
    s.win.innerHeight = 720; s.win.fire('resize');
    assert.strictEqual(s.stick.x, 1);
  },
  'disabled: released, grey, deaf; enabled again it works'() {
    const s = setup();
    s.touch('pointerdown', 1, 100, 650); s.touch('pointermove', 1, 200, 650);
    s.stick.enabled = false;
    assert.strictEqual(s.stick.enabled, false);
    assert.deepStrictEqual(s.moves[s.moves.length - 1], [0, 0]);
    assert.deepStrictEqual([...new Set(s.colours)].sort(), ['#000', '#4a4a4a']);
    s.touch('pointerdown', 2, 100, 650); s.touch('pointermove', 2, 200, 650);
    assert.deepStrictEqual(at(s.stick), [0, 0]);
    s.stick.enabled = true;
    s.touch('pointerdown', 3, 100, 650); s.touch('pointermove', 3, 200, 650);
    assert.strictEqual(s.stick.x, 1);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.stack); }
}
console.log(failed ? failed + ' failed' : 'all ' + Object.keys(tests).length + ' passed');
process.exitCode = failed ? 1 : 0;
