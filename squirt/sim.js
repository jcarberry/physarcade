// Squirt sim: a pumped water gun, a jet of real fluid particles, and a dartboard that hangs from a moving trolley.
// The water is a particle fluid (double density relaxation, Clavet et al. 2005): pressure keeps it from piling up, the attraction
// built into the same formula pulls the jet into a rope and later into drops, viscosity makes neighbours travel together.
// Every parcel keeps the velocity it left the nozzle with, so a sweeping gun draws a snake in the air.
// Metres, seconds, kg. x right, y UP, z away from the player. No DOM. Same seed + same inputs = same run.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const STEP = 1 / 120, MAX_STEPS = 8;
const G = 9.81;
const MAX = 2600;                               // particles; the oldest make room
const GUN = {
  x: 0.17, y: 1.13, z: 0.5,                     // the wrist: the gun turns about this point
  barrel: 0.44, lift: 0.03,                     // nozzle: this far ahead of the wrist and above it
  rate: 0.62, ease: 9, slow: 0.35, ramp: 0.45,  // aim: rad/s, response, and a new push starts at `slow` and speeds up over `ramp` s
  yaw: 0.6, down: -0.15, up: 0.85, start: 0.25,
};
const JET = {
  speed: 9.2, slug: 0.03, per: 3, radius: 0.011,        // m/s at full pressure; one ring of `per` particles every `slug` metres
  wobble: 0.012, jitter: 0.006,                         // slow and fast turbulence, as fractions of the speed
  drain: 0.13, refill: 0.75, low: 0.3,                  // pressure lost and regained per second, and the least that is left
};
const FLUID = { h: 0.06, rest: 2.2, k: 34, near: 95, visc: 0.16, push: 0.008 };   // push: most a pair may move per step
const DRAG = { rope: 0.012, drop: 0.09 };       // 1/m: a jet shelters its own middle, a lone drop does not
const MASS = 0.0016;                            // per particle
const BOARD = {
  rail: 2.45, rod: 0.85, thick: 0.03, mass: 3, damp: 0.9, twistK: 26, twistDamp: 2.2, twistI: 0.12,
  bounce: 0.1, spread: 0.22, cling: 5, drag: 7,         // bounce back, normal speed turned sideways, how water holds on and slows on the face
};
const RINGS = [0.16, 0.42, 0.74, 1];            // zone edges as fractions of the radius, bull first
const SOAK = [1, 0.55, 0.3, 0.15];              // how well each zone soaks the board
const LIFE = { air: 4, board: 1.6, floor: 0.45 };
const IN_TIME = 2, IN_FROM = 3.4;               // a new board rides in from this far, gently enough not to swing over the rail

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const num = v => Number.isFinite(v) ? v : 0;

function level(n) {                             // n from 0
  return {
    r: Math.max(0.34, 0.5 - 0.025 * n), z: Math.min(5, 3.3 + 0.3 * n),
    amp: Math.min(1.25, 0.8 + 0.09 * n), w: Math.min(1.7, 0.7 + 0.12 * n),
    twist: n < 3 ? 0 : Math.min(0.4, 0.12 * (n - 2)),   // later boards change their mind on the way
    need: 480 + 70 * n,
  };
}

function create({ seed = 1 } = {}) {
  let s = (seed >>> 0) || 1;
  const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const sym = () => rnd() * 2 - 1;

  const arr = () => new Float64Array(MAX);
  const x = arr(), y = arr(), z = arr(), vx = arr(), vy = arr(), vz = arr(), ox = arr(), oy = arr(), oz = arr();
  const life = arr(), dens = arr(), near = arr(), where = new Uint8Array(MAX);      // where: 0 air, 1 has hit the board, 2 floor
  let n = 0;

  const gun = { yaw: 0, pitch: GUN.start, vyaw: 0, vpitch: 0, pressure: 1, firing: false, muzzle: [0, 0, 0], dir: [0, 0, 1], pivot: [GUN.x, GUN.y, GUN.z], R: null };
  const board = { level: -1 };
  const ripples = [];                           // {x, z, t}: where drops hit the floor, newest last
  let events = [], time = 0, acc = 0, slugs = 0, swirl = 0, held = 0, wob = [0, 0], lastRipple = -1;

  // ---------- gun ----------
  function pose() {
    const cy = Math.cos(gun.yaw), sy = Math.sin(gun.yaw), cp = Math.cos(gun.pitch), sp = Math.sin(gun.pitch);
    // columns: right, up, forward
    gun.R = [[cy, 0, -sy], [-sy * sp, cp, -cy * sp], [sy * cp, sp, cy * cp]];
    gun.dir = gun.R[2];
    gun.muzzle = [0, 1, 2].map(i => gun.pivot[i] + gun.R[2][i] * GUN.barrel + gun.R[1][i] * GUN.lift);
  }
  function drop(i) {                            // last one takes the place
    n--;
    if (i === n) return;
    for (const a of [x, y, z, vx, vy, vz, ox, oy, oz, life, dens, near]) a[i] = a[n];
    where[i] = where[n];
  }
  function aim(input, dt) {
    const ix = clamp(num(input.x) || (input.right ? 1 : 0) - (input.left ? 1 : 0), -1, 1);
    const iy = clamp(num(input.y) || (input.down ? 1 : 0) - (input.up ? 1 : 0), -1, 1);
    held = ix || iy ? held + dt : 0;            // a tap nudges, a long push sweeps
    const rate = GUN.rate * (GUN.slow + (1 - GUN.slow) * Math.min(1, held / GUN.ramp)), e = 1 - Math.exp(-GUN.ease * dt);
    gun.vyaw += (ix * rate - gun.vyaw) * e; gun.vpitch += (-iy * rate - gun.vpitch) * e;
    const yaw = clamp(gun.yaw + gun.vyaw * dt, -GUN.yaw, GUN.yaw), pitch = clamp(gun.pitch + gun.vpitch * dt, GUN.down, GUN.up);
    if (yaw === gun.yaw) gun.vyaw = 0;
    if (pitch === gun.pitch) gun.vpitch = 0;
    gun.yaw = yaw; gun.pitch = pitch;
  }
  function shoot(input, dt) {
    const from = gun.muzzle, d0 = gun.dir;
    pose();
    gun.firing = !!input.fire;
    if (!gun.firing) { gun.pressure = Math.min(1, gun.pressure + JET.refill * dt); slugs = 0; return; }
    gun.pressure = Math.max(JET.low, gun.pressure - JET.drain * dt);
    const v = JET.speed * Math.sqrt(gun.pressure);
    for (let k = 0; k < 2; k++) wob[k] += (sym() * 5 - wob[k]) * Math.min(1, 14 * dt);
    slugs += v * dt / JET.slug;
    const count = Math.floor(slugs);
    slugs -= count;
    const [R, U] = gun.R;
    for (let c = 0; c < count; c++) {
      const late = (slugs + c) * JET.slug / v, f = 1 - late / dt;               // left the nozzle this long before the step's end
      swirl += 2.4;
      for (let j = 0; j < JET.per; j++) {
        if (n >= MAX) { let old = 0; for (let i = 1; i < n; i++) if (life[i] < life[old]) old = i; drop(old); }
        const a = swirl + j * 2 * Math.PI / JET.per, ca = Math.cos(a) * JET.radius, sa = Math.sin(a) * JET.radius, i = n++;
        const w0 = wob[0] * JET.wobble + sym() * JET.jitter, w1 = wob[1] * JET.wobble + sym() * JET.jitter, sp = v * (1 + sym() * JET.jitter);
        const vel = k => sp * (d0[k] + (gun.dir[k] - d0[k]) * f + R[k] * w0 + U[k] * w1);
        vx[i] = vel(0); vy[i] = vel(1); vz[i] = vel(2);
        const pos = k => from[k] + (gun.muzzle[k] - from[k]) * f + R[k] * ca + U[k] * sa;
        // stored where it would have been at the start of the step, since the step will move it
        x[i] = pos(0) + vx[i] * (late - dt); y[i] = pos(1) + vy[i] * (late - dt); z[i] = pos(2) + vz[i] * (late - dt);
        life[i] = LIFE.air; dens[i] = FLUID.rest; where[i] = 0;
      }
    }
  }

  // ---------- board ----------
  function nextBoard() {
    const L = level(board.level + 1), side = rnd() < 0.5 ? -1 : 1;
    Object.assign(board, L, { level: board.level + 1, state: 'in', t: 0, side, phase: rnd() * 6.28, soak: 0, roll: 0, tilt: 0, turn: 0, vroll: 0, vtilt: 0, vturn: 0, x: 0, vx: 0, flash: 0, fallV: 0, fall: 0 });
    board.x = track(0); board.vx = (track(STEP) - track(0)) / STEP;
    placeBoard();
  }
  function track(t) {
    const e = clamp(t / IN_TIME, 0, 1), k = 1 - e * e * (3 - 2 * e), p = board.phase + board.w * t;
    return board.amp * Math.sin(p + board.twist * 2 * Math.sin(2.3 * p)) + board.side * IN_FROM * k;
  }
  // roll about z, tilt (away from the player) about x, then turn about the rod
  function placeBoard() {
    const b = board, cr = Math.cos(b.roll), sr = Math.sin(b.roll), ct = Math.cos(b.tilt), st = Math.sin(b.tilt), cu = Math.cos(b.turn), su = Math.sin(b.turn);
    const X = [cr, sr, 0], Y = [-sr * ct, cr * ct, -st], Z = [-sr * st, cr * st, ct];
    b.R = [[0, 1, 2].map(i => X[i] * cu - Z[i] * su), Y, [0, 1, 2].map(i => X[i] * su + Z[i] * cu)];   // columns: right, up, away
    b.pivot = [b.x, BOARD.rail - b.fall, b.z];
    b.c = b.pivot.map((v, i) => v - Y[i] * BOARD.rod);
  }
  function moveBoard(dt) {
    const b = board;
    b.t += dt; b.flash = Math.max(0, b.flash - 3 * dt);
    if (b.state === 'fall') {
      b.fallV += G * dt; b.fall += b.fallV * dt; b.tilt += b.vtilt * dt; b.roll += b.vroll * dt; b.x += b.vx * dt;
      placeBoard();
      if (b.c[1] < -0.8) nextBoard();
      return;
    }
    if (b.state === 'in' && b.t > IN_TIME) b.state = 'play';
    const nx = track(b.t), v = (nx - b.x) / dt, a = (v - b.vx) / dt;
    b.x = nx; b.vx = v;
    const L = BOARD.rod;
    b.vroll += (-(G / L) * Math.sin(b.roll) - a / L * Math.cos(b.roll) - BOARD.damp * b.vroll) * dt;
    b.vtilt += (-(G / L) * Math.sin(b.tilt) - BOARD.damp * b.vtilt) * dt;
    b.vturn += (-BOARD.twistK * b.turn - BOARD.twistDamp * b.vturn) * dt;
    b.roll += b.vroll * dt; b.tilt = clamp(b.tilt + b.vtilt * dt, -1.2, 1.2); b.turn = clamp(b.turn + b.vturn * dt, -1.2, 1.2);
    placeBoard();
  }
  function hitBoard(i, qx, qy, vn) {            // one parcel arrives at qx, qy on the face with normal speed vn
    const b = board, J = MASS * vn, I = BOARD.mass * BOARD.rod * BOARD.rod;
    b.vtilt += J * (BOARD.rod - qy) / I;
    b.vturn -= J * qx / BOARD.twistI;
    if (where[i] !== 0) return;
    where[i] = 1; life[i] = LIFE.board * (0.6 + 0.6 * rnd());
    if (b.state === 'fall') return;
    const r = Math.hypot(qx, qy) / b.r, ring = RINGS.findIndex(e => r <= e);
    if (ring < 0) return;
    b.soak = Math.min(1, b.soak + SOAK[ring] / b.need);
    if (ring === 0) b.flash = 1;
    events.push({ type: 'hit', ring, x: x[i], y: y[i], z: z[i] });
    if (b.soak >= 1) {
      b.state = 'fall'; b.vtilt = Math.max(b.vtilt, 1.5) + 1; b.vroll += sym();
      events.push({ type: 'down', level: b.level });
    }
  }

  // ---------- fluid ----------
  const HB = 8192, first = new Int32Array(HB + 1), order = new Int32Array(MAX), cell = new Int32Array(MAX);
  const cx = new Int32Array(MAX), cyy = new Int32Array(MAX), cz = new Int32Array(MAX);
  const hash = (a, b, c) => (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (HB - 1);
  const HALF = [];                              // the 13 neighbours that come after a cell, so every pair is met once
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a * 9 + b * 3 + c > 0) HALF.push([a, b, c]);
  let pi = new Int32Array(60000), pj = new Int32Array(60000), pq = new Float64Array(60000), pairs = 0;

  function addPair(i, j) {
    const h = FLUID.h, dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i], d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= h * h || pairs >= pi.length) return;
    pi[pairs] = i; pj[pairs] = j; pq[pairs++] = 1 - Math.sqrt(d2) / h;
  }
  function findPairs() {
    first.fill(0); pairs = 0;
    for (let i = 0; i < n; i++) {
      cx[i] = Math.floor(x[i] / FLUID.h); cyy[i] = Math.floor(y[i] / FLUID.h); cz[i] = Math.floor(z[i] / FLUID.h);
      first[(cell[i] = hash(cx[i], cyy[i], cz[i])) + 1]++;
    }
    for (let k = 0; k < HB; k++) first[k + 1] += first[k];
    for (let i = n - 1; i >= 0; i--) order[--first[cell[i] + 1]] = i;           // first[c + 1] now starts cell c
    for (let i = 0; i < n; i++) {
      const at = (h, a, b, c, same) => {
        const end = h + 2 <= HB ? first[h + 2] : n;
        for (let k = first[h + 1]; k < end; k++) {
          const j = order[k];
          if ((!same || j > i) && cx[j] === a && cyy[j] === b && cz[j] === c) addPair(i, j);
        }
      };
      at(cell[i], cx[i], cyy[i], cz[i], true);
      for (let m = 0; m < 13; m++) { const o = HALF[m], a = cx[i] + o[0], b = cyy[i] + o[1], c = cz[i] + o[2]; at(hash(a, b, c), a, b, c, false); }
    }
  }
  function flow(dt) {
    findPairs();
    for (let p = 0; p < pairs; p++) {           // viscosity
      const i = pi[p], j = pj[p], w = FLUID.visc * pq[p] * 0.5, a = (vx[j] - vx[i]) * w, b = (vy[j] - vy[i]) * w, c = (vz[j] - vz[i]) * w;
      vx[i] += a; vy[i] += b; vz[i] += c; vx[j] -= a; vy[j] -= b; vz[j] -= c;
    }
    for (let i = 0; i < n; i++) {
      const lone = clamp(1 - dens[i] / FLUID.rest, 0, 1), sp = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
      const d = 1 / (1 + (DRAG.rope + (DRAG.drop - DRAG.rope) * lone) * sp * dt);
      vx[i] *= d; vy[i] = (vy[i] - G * dt) * d; vz[i] *= d;
      ox[i] = x[i]; oy[i] = y[i]; oz[i] = z[i];
      x[i] += vx[i] * dt; y[i] += vy[i] * dt; z[i] += vz[i] * dt;
      dens[i] = near[i] = 0;
    }
    // everything in a jet moves alike, so pairs found before the move still hold; only their distances are measured again
    const h = FLUID.h;
    for (let p = 0; p < pairs; p++) {
      const i = pi[p], j = pj[p], dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
      const q = pq[p] = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy + dz * dz) / h), q2 = q * q;
      dens[i] += q2; dens[j] += q2; near[i] += q2 * q; near[j] += q2 * q;
    }
    for (let p = 0; p < pairs; p++) {
      const q = pq[p];
      if (!q) continue;
      const i = pi[p], j = pj[p], dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const P = FLUID.k * (dens[i] + dens[j] - 2 * FLUID.rest) * q + FLUID.near * (near[i] + near[j]) * q * q;
      const m = clamp(P * dt * dt * 0.5, -FLUID.push, FLUID.push) / d;
      x[i] -= dx * m; y[i] -= dy * m; z[i] -= dz * m; x[j] += dx * m; y[j] += dy * m; z[j] += dz * m;
    }
    for (let i = 0; i < n; i++) { vx[i] = (x[i] - ox[i]) / dt; vy[i] = (y[i] - oy[i]) / dt; vz[i] = (z[i] - oz[i]) / dt; }
  }

  // ---------- water against board and floor ----------
  function collide(dt) {
    const b = board, [X, Y, Z] = b.R, c = b.c, face = -BOARD.thick / 2, R2 = b.r * b.r, reach = b.r + 0.6;
    for (let i = n - 1; i >= 0; i--) {
      const dx = x[i] - c[0], dy = y[i] - c[1], dz = z[i] - c[2];
      if (Math.abs(dx) < reach && Math.abs(dy) < reach && Math.abs(dz) < reach) {
        let qx = dx * X[0] + dy * X[1] + dz * X[2], qy = dx * Y[0] + dy * Y[1] + dz * Y[2], qz = dx * Z[0] + dy * Z[1] + dz * Z[2];
        const ex = ox[i] - c[0], ey = oy[i] - c[1], ez = oz[i] - c[2], pz = ex * Z[0] + ey * Z[1] + ez * Z[2];
        const cross = pz <= face + 0.012 && qz > face, sticky = where[i] === 1 && qz > face - 0.035 && qz <= face;
        if (cross || sticky) {
          const f = cross && qz - pz > 1e-9 ? clamp((face - pz) / (qz - pz), 0, 1) : 1;
          if (cross) {                          // back to where it met the face
            const px = ex * X[0] + ey * X[1] + ez * X[2], py = ex * Y[0] + ey * Y[1] + ez * Y[2];
            qx = px + (qx - px) * f; qy = py + (qy - py) * f;
          }
          if (qx * qx + qy * qy <= R2) {
            // velocity of the board under the water: the trolley, plus the swing about the rail
            const arm = BOARD.rod - qy, bvx = (b.state === 'fall' ? 0 : b.vx) + b.vroll * arm, bvn = b.vtilt * arm - b.vturn * qx;
            const rx = vx[i] - bvx, ry = vy[i], rz = vz[i];
            let u = rx * X[0] + ry * X[1] + rz * X[2], v = rx * Y[0] + ry * Y[1] + rz * Y[2], w = rx * Z[0] + ry * Z[1] + rz * Z[2] - bvn;
            if (cross) {
              if (w > 0) {
                const fresh = where[i] === 0;
                hitBoard(i, qx, qy, w);
                if (fresh) { const a = rnd() * 6.283, k = w * BOARD.spread * (0.4 + rnd()); u += Math.cos(a) * k; v += Math.sin(a) * k; }
                w *= -BOARD.bounce * (fresh ? 0.3 + 2 * rnd() * rnd() : 0);
              }
              qz = face - 0.004;
            } else if (w < 0) w += BOARD.cling * dt;
            const slow = Math.exp(-BOARD.drag * dt);
            u *= slow; v *= slow;
            x[i] = c[0] + X[0] * qx + Y[0] * qy + Z[0] * qz; y[i] = c[1] + X[1] * qx + Y[1] * qy + Z[1] * qz; z[i] = c[2] + X[2] * qx + Y[2] * qy + Z[2] * qz;
            w += bvn;
            vx[i] = X[0] * u + Y[0] * v + Z[0] * w + bvx; vy[i] = X[1] * u + Y[1] * v + Z[1] * w; vz[i] = X[2] * u + Y[2] * v + Z[2] * w;
          }
        }
      }
      if (y[i] < 0.008) {
        const v = -vy[i];
        y[i] = 0.008;
        if (where[i] !== 2) {
          where[i] = 2; life[i] = LIFE.floor * (0.5 + rnd());
          if (time - lastRipple > 0.09) { lastRipple = time; ripples.push({ x: x[i], z: z[i], t: time }); if (ripples.length > 8) ripples.shift(); }
        }
        vy[i] = Math.max(0, v) * 0.22 * rnd();
        vx[i] = vx[i] * 0.35 + sym() * v * 0.14; vz[i] = vz[i] * 0.35 + sym() * v * 0.14;
      }
      life[i] -= dt;
      if (life[i] <= 0 || z[i] > 10 || Math.abs(x[i]) > 7) drop(i);
    }
  }

  function sub(input) {
    time += STEP;
    aim(input, STEP); shoot(input, STEP); moveBoard(STEP); flow(STEP); collide(STEP);
  }
  function step(dt, input) {
    acc = Math.min(acc + num(dt), STEP * MAX_STEPS);
    while (acc >= STEP - 1e-9) { acc -= STEP; sub(input || {}); }
  }

  pose(); nextBoard();
  return {
    step, gun, board, ripples, x, y, z, vx, vy, vz, life, dens, where,
    get count() { return n; }, get time() { return time; },
    drainEvents() { const e = events; events = []; return e; },
  };
}

PA.SquirtSim = { create, level, RINGS, GUN, JET, BOARD, FLUID, MAX, G };
if (typeof module !== 'undefined') module.exports = PA;
})();
