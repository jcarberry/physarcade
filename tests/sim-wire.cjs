// Wire: keeps its length, swings with the period theory gives, goes slack, never pops.
const assert = require('assert'), PA = require('../crane/sim.js'), C = PA.CraneSim.CLAW, DT = 1 / 60;
const len = w => { let L = 0; for (let i = 1; i < w.length; i++) L += Math.hypot(w[i].x - w[i - 1].x, w[i].y - w[i - 1].y); return L; };
const make = o => PA.CraneSim.create(Object.assign({ seed: 1, toys: 0 }, o));
const run = (s, secs, inp, f) => { for (let i = 0; i < Math.round(secs / DT); i++) { s.step(DT, inp); if (f) f(i); } };

{ // length, through violent swinging and winching, bare and with toys about
  const s = make({ toys: 6 }), n = s.wire.length; let worst = 0, jump = 0, k = 0;
  for (const inp of [{ right: true, down: true }, { left: true }, { right: true, up: true }, { down: true }, { left: true, up: true }, { right: true, down: true, closed: true }, { up: true, closed: true }])
    run(s, 2.5, inp, () => {
      worst = Math.max(worst, Math.abs(len(s.wire) / s.wireLength - 1)); assert.strictEqual(s.wire.length, n);
      if (s.last) jump = Math.max(jump, Math.hypot(s.claw.x - s.last.x, s.claw.y - s.last.y)); s.last = { x: s.claw.x, y: s.claw.y };
    });
  console.log(`wire length error, worst: ${(worst * 100).toFixed(3)}%; largest claw move in one frame ${jump.toFixed(2)} px`);
  assert(worst < 0.01, 'wire stretches'); assert(jump < 6, 'claw popped');
}
for (const depth of [0.4, 1.2]) { // period of the slow mode of a rod-and-body double pendulum
  const s = make({ tune: { airDrag: 0, wireDrag: 0, spinDrag: 0 } }), g = s.tune.gravity;
  run(s, 1.2, { right: true }); run(s, depth, { down: true }); run(s, 0.5, {}); run(s, 0.12, { right: true });
  run(s, 1, {});
  const L = s.wireLength, d = C.com, I = C.inertia / C.mass + d * d;
  // det([gL - w2 L^2, -w2 L d], [-w2 L d, g d - w2 I]) = 0
  const a = L * L * (I - d * d), b = -(g * L * I + g * d * L * L), c = g * g * L * d, w2 = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a), T = 2 * Math.PI / Math.sqrt(w2);
  const cross = []; let p = s.claw.x - s.trolley.x, amp = 0;
  run(s, 12, {}, i => { const q = s.claw.x - s.trolley.x; amp = Math.max(amp, Math.abs(q)); if (p < 0 && q >= 0) cross.push((i - q / (q - p)) * DT); p = q; });
  const got = (cross[cross.length - 1] - cross[0]) / (cross.length - 1);
  console.log(`pendulum L=${L.toFixed(0)} amp ${amp.toFixed(1)} px: period ${got.toFixed(3)} s, theory ${T.toFixed(3)} s`);
  assert(Math.abs(got / T - 1) < 0.05, 'pendulum period off');
}
{ // slack on the floor, tight again when lifted
  const s = make({}); run(s, 1.5, { right: true }); run(s, 2, {}); assert(Math.abs(s.tension - 1) < 0.08, 'tension at rest ' + s.tension);
  run(s, 4, { down: true }); run(s, 1, {});
  const straight = Math.hypot(s.claw.x - s.trolley.x, s.claw.y - s.trolley.y);
  console.log(`resting on floor: ${(s.wireLength - straight).toFixed(1)} px of slack, tension ${s.tension.toFixed(3)}`);
  assert(s.wireLength - straight > 10 && s.tension < 0.15);
  let peak = 0; run(s, 2, { up: true }, () => { peak = Math.max(peak, s.tension); });
  console.log(`pickup jerk peaks at tension ${peak.toFixed(2)}`); assert(s.tension > 0.7 && peak < 4);
}
{ // starts hanging free and calm
  const s = make({ toys: 8 }), x = Math.min(...s.claw.prongs[0].map(p => p.x)); s.step(DT, {});
  console.log(`start: jaw ${(x - s.bounds.left).toFixed(1)} px off the wall, claw speed ${Math.hypot(s.claw.vx, s.claw.vy).toFixed(2)}`);
  assert(x - s.bounds.left > 4 && Math.hypot(s.claw.vx, s.claw.vy) < 1);
}
console.log('sim-wire ok');
