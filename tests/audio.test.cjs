// PA.Audio safety, mute persistence, voice cap and motor smoothing against a fake AudioContext.
const assert = require('node:assert');
const path = require.resolve('../shared/audio.js');

function load(storage) {
  delete require.cache[path];
  delete globalThis.PA;
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return require(path).Audio;
}
const memory = (init = {}) => ({ data: { ...init }, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });

// Fake context that rejects what the real one rejects: non-finite values and exponential ramps to <= 0.
let log;
function param(value = 0) {
  const check = (v, t) => { assert(Number.isFinite(v) && Number.isFinite(t) && t >= 0, `bad automation ${v} at ${t}`); };
  return {
    value, events: 0, last: value,
    setValueAtTime(v, t) { check(v, t); this.events++; this.last = v; },
    linearRampToValueAtTime(v, t) { check(v, t); this.events++; this.last = v; },
    exponentialRampToValueAtTime(v, t) { check(v, t); assert(v > 0); this.events++; this.last = v; },
    setTargetAtTime(v, t, tau) { check(v, t); assert(tau > 0); this.events++; this.last = v; },
  };
}
function node(kind, extra = {}) {
  const n = { kind, connect() {}, disconnect() {}, start() { log.started.push(n); }, stop() {}, ...extra };
  log.nodes.push(n);
  return n;
}
class FakeContext {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = {}; log = { nodes: [], started: [] }; }
  createGain() { return node('gain', { gain: param(1) }); }
  createOscillator() { return node('osc', { frequency: param(440), type: 'sine' }); }
  createBiquadFilter() { return node('filter', { frequency: param(350), Q: param(1), type: 'lowpass' }); }
  createDynamicsCompressor() {
    return node('comp', { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
  }
  createBufferSource() { return node('noise'); }
  createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
}

// 1) node: no AudioContext, no usable storage, nothing throws
{
  const A = load({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  A.unlock(); A.play('thud'); A.play('nope'); A.motor('winch', 1); A.muted = true; A.muted = false;
  assert.strictEqual(A.muted, false);
}
// 2) mute persists under the prefixed key
{
  const store = memory();
  load(store).muted = true;
  assert.strictEqual(store.data['physarcade.muted'], '1');
  assert.strictEqual(load(store).muted, true);
}
// 3) a context that fails to construct is harmless
{
  globalThis.AudioContext = class { constructor() { throw new Error('no device'); } };
  const A = load(memory());
  A.unlock(); A.play('start'); A.motor('trolley', 1);
}
globalThis.AudioContext = FakeContext;
// 4) every sound builds valid automation, also with junk power and names
{
  const A = load(memory());
  A.play('thud'); A.motor('winch', 1);   // before unlock
  const ctx = new FakeContext();
  A._attach(ctx);
  for (const name of A.names) for (const p of [0, 0.5, 1, 7, -3, NaN, undefined]) { ctx.currentTime += 2; A.play(name, p); }
  assert.deepStrictEqual(A.names.sort(), ['clink', 'combo', 'crumble', 'delivered', 'grab', 'over', 'slip', 'start', 'thud', 'tick']);
  const before = log.nodes.length;
  for (const name of ['nope', 'toString', '__proto__']) { A.play(name); A.motor(name, 1); }
  assert.strictEqual(log.nodes.length, before);
}
// 5) voice cap, priority stealing, rate limiting, pruning
{
  const A = load(memory());
  A.unlock();
  A.play('thud'); A.play('thud'); A.play('thud');
  assert.strictEqual(A._voices(), 1, 'same-instant thuds are collapsed');
  for (let i = 0; i < 100; i++) A.play('grab');
  assert.strictEqual(A._voices(), A.MAX_VOICES);
  let n = log.started.length;
  A.play('grab');
  assert.strictEqual(log.started.length, n, 'equal priority is dropped when full');
  A.play('delivered');
  assert(log.started.length > n, 'important sound steals a voice');
  assert.strictEqual(A._voices(), A.MAX_VOICES);
}
{
  const A = load(memory());
  const ctx = new FakeContext();
  A._attach(ctx);
  for (let i = 0; i < 500; i++) { ctx.currentTime += 0.016; A.play('thud', 1); assert(A._voices() <= A.MAX_VOICES); }
  ctx.currentTime += 10;
  A.play('tick');
  assert.strictEqual(A._voices(), 1, 'finished voices are released');
}
// 6) motors: created once, ramped (never stepped), no event pile-up, silenced by mute
{
  const A = load(memory());
  const ctx = new FakeContext();
  A._attach(ctx);
  A.motor('trolley', 0);
  assert.strictEqual(log.started.length, 0, 'idle motor makes nothing');
  for (let i = 0; i < 300; i++) A.motor('trolley', 0.8);
  const osc = log.started[0];
  assert.strictEqual(log.started.length, 1);
  assert.strictEqual(osc.frequency.events, 1);
  const gains = log.nodes.filter(x => x.kind === 'gain'), g = gains[gains.length - 1];
  assert(g.gain.value === 0 && g.gain.last > 0 && g.gain.last < 0.2);
  A.muted = true;
  assert.strictEqual(g.gain.last, 0);
  A.motor('trolley', 1); A.play('start');
  assert.strictEqual(g.gain.last, 0);
  assert.strictEqual(log.started.length, 1, 'muted plays nothing');
  A.muted = false;
  A.motor('trolley', NaN);
  assert.strictEqual(g.gain.last, 0);
}
console.log('audio ok');
