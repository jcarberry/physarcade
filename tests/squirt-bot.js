// Shared by tests/squirt-play-*.cjs: a bot that plays Squirt for a while and checks what happened. Not a test by itself.
'use strict';
const assert = require('assert'), path = require('path');
const S = require(path.join(__dirname, '../squirt/sim.js')).SquirtSim;

// aims like a good player: solves the arc, leads the board, rests when the pressure gets low
function bot() {
  let fire = true;
  return sim => {
    const g = sim.gun, b = sim.board, v = S.JET.speed * Math.sqrt(g.pressure), c = t => Math.max(-1, Math.min(1, t * 20));
    let T = 0.45, pitch, yaw;
    for (let k = 0; k < 4; k++) {
      const X = b.c[0] + b.vx * T - g.muzzle[0], Z = b.c[2] - g.muzzle[2], D = Math.hypot(X, Z), A = S.G * D * D / (2 * v * v), q = D * D - 4 * A * (A + b.c[1] - g.muzzle[1]);
      pitch = Math.atan(q < 0 ? 1 : (D - Math.sqrt(q)) / (2 * A)); yaw = Math.atan2(X, Z); T = D / (v * Math.cos(pitch));
    }
    if (g.pressure < 0.55) fire = false; else if (g.pressure > 0.95) fire = true;
    return { x: c(yaw - g.yaw), y: -c(pitch - g.pitch), fire };
  };
}
function play(seed, secs = 25) {
  const sim = S.create({ seed }), input = bot(), rings = [0, 0, 0, 0];
  let downs = 0, roll = 0, tilt = 0;
  for (let f = 0; f < secs * 60; f++) {
    sim.step(1 / 60, input(sim));
    if (sim.board.state !== 'fall') { roll = Math.max(roll, Math.abs(sim.board.roll)); tilt = Math.max(tilt, sim.board.tilt); }
    for (const e of sim.drainEvents()) if (e.type === 'hit') rings[e.ring]++; else downs++;
  }
  const said = 'seed ' + seed + ' downs ' + downs + ' roll ' + roll + ' tilt ' + tilt + ' rings ' + rings;
  for (let i = 0; i < sim.count; i++) assert.ok(Number.isFinite(sim.x[i] + sim.y[i] + sim.z[i] + sim.vx[i] + sim.vy[i] + sim.vz[i]), said);
  assert.ok(roll < 1.1 && tilt > 0.1 && downs >= 2 && downs <= 8 && rings.every(n => n > 20), said);
  console.log(said);
}
module.exports = { play };
