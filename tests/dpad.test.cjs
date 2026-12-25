// shared/dpad.js against a stub DOM: directions, sliding, fingers, letting go, greying out. Run: node tests/dpad.test.cjs
'use strict';
const assert = require('assert'), path = require('path');
const Dpad = require(path.join(__dirname, '../shared/dpad.js')).Dpad;

const bus = () => {
  const L = {};
  return { addEventListener: (n, f) => (L[n] = L[n] || []).push(f), fire: (n, e = {}) => (L[n] || []).forEach(f => f({ preventDefault() {}, ...e })) };
};
function setup() {
  const win = Object.assign(bus(), { innerWidth: 390, innerHeight: 780 }), doc = Object.assign(bus(), { hidden: false });
  const colours = [], ctx = { clearRect() { colours.length = 0; }, fillRect() {}, set fillStyle(v) { colours.push(v); } };
  doc.createElement = () => ({ style: {}, getContext: () => ctx });
  Object.assign(globalThis, { window: win, document: doc, getComputedStyle: () => ({ position: 'static' }) });
  const el = Object.assign(bus(), {                          // middle at 100, 650
    style: {}, clientWidth: 200, clientHeight: 180, appendChild() {}, setPointerCapture() {}, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 560 }),
  });
  const moves = [], pad = Dpad.create(el, (x, y) => moves.push([x, y]), { off: 'grey' });
  const touch = (type, id, x, y) => el.fire(type, { pointerId: id, button: 0, clientX: x, clientY: y });
  return { win, doc, pad, moves, touch, colours };
}
const at = p => [p.x, p.y];

const tests = {
  'shape: dead middle, four wide arms, narrow diagonals'() {
    const a = deg => Object.values(Dpad.shape(Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180))).map(v => v + 0);
    assert.deepStrictEqual(Dpad.shape(0.1, 0.05), { x: 0, y: 0 });
    assert.deepStrictEqual(Dpad.shape(NaN, 0), { x: 0, y: 0 });
    for (const [deg, want] of [[0, [1, 0]], [28, [1, 0]], [45, [1, 1]], [62, [0, 1]], [90, [0, 1]], [135, [-1, 1]], [180, [-1, 0]], [208, [-1, 0]], [270, [0, -1]], [315, [1, -1]]])
      assert.deepStrictEqual(a(deg), want, deg + ' degrees');
  },
  'press, slide to another arm, slide off the pad, lift'() {
    const { pad, touch, moves } = setup();
    touch('pointerdown', 1, 160, 650); assert.deepStrictEqual(at(pad), [1, 0]);
    touch('pointermove', 1, 170, 652); assert.strictEqual(moves.length, 1, 'no news, no call');
    touch('pointermove', 1, 100, 600); assert.deepStrictEqual(at(pad), [0, -1]);
    touch('pointermove', 1, 100, 100); assert.deepStrictEqual(at(pad), [0, -1]);
    touch('pointerup', 1, 100, 100); assert.deepStrictEqual(at(pad), [0, 0]);
    assert.deepStrictEqual(moves[moves.length - 1], [0, 0]);
  },
  'extra fingers are ignored'() {
    const { pad, touch } = setup();
    touch('pointerdown', 1, 160, 650); touch('pointerdown', 2, 40, 650); touch('pointermove', 2, 30, 650); touch('pointerup', 2, 30, 650);
    assert.deepStrictEqual(at(pad), [1, 0]);
  },
  'cancel, lost capture, blur, hidden tab, rotation and release() all let go; a resize does not'() {
    for (const letGo of [
      s => s.touch('pointercancel', 1, 0, 0), s => s.touch('lostpointercapture', 1, 0, 0), s => s.win.fire('blur'),
      s => { s.doc.hidden = true; s.doc.fire('visibilitychange'); },
      s => { s.win.innerWidth = 780; s.win.innerHeight = 390; s.win.fire('resize'); }, s => s.pad.release(),
    ]) {
      const s = setup();
      s.touch('pointerdown', 1, 160, 650);
      s.win.innerHeight = 720; s.win.fire('resize');
      assert.strictEqual(s.pad.x, 1);
      letGo(s);
      assert.deepStrictEqual(at(s.pad), [0, 0]);
      s.touch('pointermove', 1, 160, 650);
      assert.deepStrictEqual(at(s.pad), [0, 0], 'the old finger is dead');
      s.touch('pointerdown', 3, 40, 650);
      assert.strictEqual(s.pad.x, -1, 'and a new one works');
    }
  },
  'disabled: released, grey, deaf; enabled again it works'() {
    const s = setup();
    s.touch('pointerdown', 1, 160, 650);
    s.pad.enabled = false;
    assert.deepStrictEqual(s.moves[s.moves.length - 1], [0, 0]);
    assert.deepStrictEqual([...new Set(s.colours)].sort(), ['#000', 'grey']);
    s.touch('pointerdown', 2, 160, 650); assert.deepStrictEqual(at(s.pad), [0, 0]);
    s.pad.enabled = true;
    s.touch('pointerdown', 3, 160, 650); assert.strictEqual(s.pad.x, 1);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.stack); }
}
console.log(failed ? failed + ' failed' : 'all ' + Object.keys(tests).length + ' passed');
process.exitCode = failed ? 1 : 0;
