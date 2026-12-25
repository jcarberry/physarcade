// Crane game simulation. No DOM, deterministic for a seed + inputs. Built from shared/physics.js.
// Toys are held by nothing except contact and friction with the jaws: search for "hitParticle" and "hitLoop", that is all of it.
(function () {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};
if (!PA.Phys && typeof require !== 'undefined') require('../shared/physics.js');
const { clamp, rng, pushStatic, pushLoop, bagVsBag, Rope, Bag, Gripper } = PA.Phys;

// ---- tunables (px, s, toy mass ~1..7) ----
const TUNE = {
  gravity: 500,
  trolleySpeed: 84, trolleyAccel: 140, trolleyBrake: 170,
  winchDown: 78, winchUp: 62, winchAccel: 260, winchMaxPull: 3.6,      // max pull in bare-claw weights before the winch stalls
  slackMax: 16,                                                        // slack switch: stop paying out once this much is loose
  airDrag: 0.16, spinDrag: 9, wireDrag: 0.5, wireBend: 170, wireStiff: 0.3,
  jawSpeed: 1.9, jawTorque: 155000,
  muGrip: 0.9, muBack: 0.2, muBag: 0.7, muFloor: 0.6, muWall: 0.12, muMetal: 0.25, muIn: 0.3,
  // beanbag: cloth stretch/bend compliance, how full, how soft the stuffing is, damping of shape changes (1/s)
  stretch: 0.0002, bend: 0.002, fill: 0.93, squish: 1.2, full: 0.5, dampSkin: 60, dampLump: 6, roll: 1.2, calm: 40, yield: 350, calmSpeed: 8,
  skinShare: 0.12,                                                     // cloth's share of a toy's mass
};
const TICK = 1 / 240, SUB = 3, H = TICK / SUB, VMAX = 600;
const SKIN = 1, GAP = 0.6, DIV = 2;                                    // cloth half thickness, ball to cloth, divider half width
const BASE = { left: 8, right: 312, floor: 226, railY: 24, chuteLeft: 8, chuteRight: 70, chuteTop: 170, height: 240 };
const EXTRA_MAX = 200, REEL = 0.7;                                     // most a cabinet may grow; how far the winch speeds up to match (1 = same trip time)
const CLAW = {
  mass: 10, inertia: 2400, jawInertia: 900, com: 14, hubR: 5.5, jawR: 1.5, maxOpen: 0.5,
  jaw: [[4, 3], [13, 8], [16.5, 18], [14.5, 28], [10.5, 36], [7, 43.5]],   // right jaw, shut, from hinge to tip (hub at 0,0)
};
const REACH = 43, WIRE_MIN = 14, SEG = 7;

const KINDS = {
  pip:     { color: '#ffe66b', r: 12, value: 10, lumps: [{ r: 5.2, m: 0.55 }, { r: 4.8, m: 0.48 }, { r: 4.6, m: 0.42 }] },
  bun:     { color: '#ff8fd0', r: 14, value: 15, lumps: [{ r: 6, m: 0.85 }, { r: 5, m: 0.58 }, { r: 5, m: 0.58 }] },
  moss:    { color: '#8fe36b', r: 16, value: 20, lumps: [{ r: 6.4, m: 0.8 }, { r: 5.6, m: 0.6 }, { r: 5.4, m: 0.55 }, { r: 5, m: 0.45 }] },
  blob:    { color: '#62c8ff', r: 18, value: 30, lumps: [{ r: 7.4, m: 1.05 }, { r: 6.4, m: 0.78 }, { r: 6, m: 0.7 }, { r: 5.6, m: 0.6 }] },
  plum:    { color: '#b48cff', r: 20, value: 40, lumps: [{ r: 7.6, m: 1.15 }, { r: 6.6, m: 0.85 }, { r: 6.2, m: 0.75 }, { r: 6, m: 0.7 }, { r: 5.4, m: 0.55 }] },
  boulder: { color: '#ff9a4a', r: 22, value: 60, lumps: [{ r: 8.6, m: 1.4 }, { r: 7.4, m: 1 }, { r: 7, m: 0.9 }, { r: 6.4, m: 0.75 }, { r: 6, m: 0.7 }] },
};
const LOAD = 3;                                                       // times normal weight before the cloth is stiffened to cope
const BALL_MIN = 2.4;                                                 // smaller ones slip through cloth under load
const N_MAX = 14, R_MAX = 30, R_MIN = 7;                               // most balls in a bag; largest toy the chute swallows; smallest
// How much of the bag's area that many balls may fill and still move about (81..90% of the tightest packing of n discs in a disc).
const ROOM = [0, 0.6, 0.42, 0.55, 0.58, 0.58, 0.57, 0.64, 0.6, 0.57, 0.57, 0.58, 0.59, 0.59, 0.6];
const num = (v, d) => { v = +v; return Number.isFinite(v) ? v : d; };
// undefined when it asks for nothing special, so the plain game takes the plain path
function cleanShape(q) {
  if (!q) return undefined;
  const c = { beans: clamp(num(q.beans, 4), 0, 10), beanSize: clamp(num(q.beanSize, 1), 0.3, 2), beanMass: clamp(num(q.beanMass, 1), 0.1, 6), bagSize: clamp(num(q.bagSize, 1), 0.4, 2), spread: clamp(num(q.spread, 1), 0, 4) };
  return c.beans === 4 && c.beanSize === 1 && c.beanMass === 1 && c.bagSize === 1 && c.spread === 1 ? undefined : c;
}
// spread stretches the gap between small and big kinds: 0 all alike, 1 as listed, more makes the big ones huge. The small ones shrink
// less, to stay worth grabbing. Rounded, so that every browser makes the same bag.
const R_MID = 16.4;
function spreadR(r, spread) {
  if (spread === 1) return r;
  const e = r < R_MID && spread > 1 ? 1 + (spread - 1) * 0.3 : spread;
  return Math.round(R_MID * Math.pow(r / R_MID, e) * 8) / 8;
}
// What a bag of this kind with `count` balls is made of. Pure: kind + shape + count always give the same bag.
// More balls than usual share the usual filling, so they get smaller; fewer keep their size and leave the bag emptier.
// Balls too big for the bag are shrunk to fit.
function recipe(kind, shape, count) {
  const K = KINDS[kind], L = K.lumps, base = L.length, c = cleanShape(shape); let w = 0; for (const l of L) w += l.m;
  if (count === undefined) count = c ? Math.round(c.beans * base / 4) : base;
  count = clamp(Math.round(num(count, base)), 0, N_MAX);
  if (!c && count === base) return { color: K.color, r: K.r, lumps: L, shell: w };
  const q = c || { beanSize: 1, beanMass: 1, bagSize: 1, spread: 1 }, r = clamp(spreadR(K.r, q.spread) * q.bagSize, R_MIN, R_MAX), s = r / K.r, lumps = []; let full = 0, got = 0;
  for (let i = 0; i < count; i++) { const l = L[i % base]; full += l.r * l.r; got += l.m; }
  let area = 0; for (const l of L) area += l.r * l.r;
  const share = Math.min(1, area / full), z = s * Math.sqrt(share), fit = Math.min(q.beanSize, Math.sqrt(ROOM[count] * r * r / (full * z * z)));
  const tiny = Math.min(BALL_MIN, Math.sqrt(ROOM[count] / count) * r);
  const mk = q.beanMass * s * s * Math.min(1, w / got);
  for (let i = 0; i < count; i++) { const l = L[i % base]; lumps.push({ r: Math.min(Math.max(l.r * z * fit, tiny), r * 0.78), m: l.m * mk }); }
  return { color: K.color, r, lumps, shell: Math.max(w * s * s, got * mk) };        // shell: what the cloth's weight is reckoned from
}
const sides = r => Math.min(28, 2 * Math.round(r * 0.55 + 1.9));
function template(kind, shape, count) {
  const t = recipe(kind, shape, count), n = sides(t.r);
  return { color: t.color, r: t.r, restSkin: Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI; return { x: Math.cos(a) * t.r, y: Math.sin(a) * t.r }; }), lumps: t.lumps.map(l => ({ r: l.r, m: l.m })) };
}
const DECK = ['pip', 'bun', 'moss', 'blob', 'plum', 'boulder', 'bun', 'moss', 'blob'];

function create(opts) {
  opts = opts || {};
  // extra: a taller cabinet for upright screens. The floor and chute move down, everything at the top stays.
  const extra = Math.round(clamp(num(opts.extra, 0), 0, EXTRA_MAX)), B = Object.assign({}, BASE, { floor: BASE.floor + extra, chuteTop: BASE.chuteTop + extra, height: BASE.height + extra });
  const travel = B.floor - B.railY - REACH, WIRE_MAX = travel + TUNE.slackMax, reel = 1 + REEL * extra / (travel - extra);
  const P = Object.assign({}, TUNE, opts.tune), rand = rng(opts.seed === undefined ? 1 : opts.seed);
  const shape = cleanShape(opts.shape), bagP = Object.assign({ skin: SKIN }, P);
  const bags = [], seen = {}, wake = () => { for (const b of bags) b.rest = 0; };      // bags[i] belongs to sim.toys[i]
  // sim.tune may be changed at any time. The hold of a resting bag follows gravity and friction, or toys would hang on light worlds.
  const refresh = () => {
    for (const k in P) if (P[k] !== seen[k]) { seen[k] = P[k]; wake(); }
    Object.assign(bagP, P); const g = P.gravity / 500; bagP.calm = P.calm * g; bagP.yield = P.yield * g * Math.min(1, P.muBag / 0.7);
  };
  const rollCount = kind => {                                          // average as asked for, with a little variety from bag to bag
    const m = shape.beans * KINDS[kind].lumps.length / 4; return Math.floor((m < 1 ? m : m + (rand() - 0.5)) + rand());
  };
  let ticks = 0, nextId = 1, deck = [], acc = 0, pull = 1, stall = 0, clinkQuiet = 0, winchV = 0, wasClosed = false, muted = false, count = 0, edge = 6, above = 0;
  let events = [];
  const emit = (type, x, y, power, toy) => { if (!muted) events.push({ type, x, y, power: clamp(power, 0, 1), toy }); };

  const trolley = { x: B.chuteRight / 2 + 9, y: B.railY, vx: 0 };
  const rope = new Rope({ x: trolley.x, y: B.railY, length: 26, seg: SEG, density: 0.012, maxLength: WIRE_MAX + SEG });
  const grip = new Gripper(Object.assign({ x: trolley.x, y: B.railY + 26, open: CLAW.maxOpen }, CLAW));
  const wall = { x: [B.chuteRight], y: [B.chuteTop + DIV], px: [B.chuteRight], py: [B.chuteTop + DIV], w: [0] };

  const pts = n => Array.from({ length: n }, () => ({ x: 0, y: 0 }));
  const sim = {
    bounds: Object.assign({}, B), tune: P, trolley, wire: pts(rope.cap + 1), tension: 1, toys: [],
    claw: { x: 0, y: 0, vx: 0, vy: 0, angle: 0, open: 1, squeeze: 0, prongs: [pts(CLAW.jaw.length), pts(CLAW.jaw.length)] },
    stats: { rescues: 0, stepped: 0 },
  };

  function pickKind() {
    if (!deck.length) { deck = DECK.slice(); for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = deck[i]; deck[i] = deck[j]; deck[j] = t; } }
    return deck.pop();
  }
  function place(kind, x, y, angle, count) {
    const K = recipe(kind, shape, count);
    const b = new Bag({ x, y, angle, r: K.r, n: sides(K.r), lumps: K.lumps, skinMass: K.shell * P.skinShare / (1 - P.skinShare), gap: GAP, pack: !!shape });
    b.weight = K.shell / KINDS[kind].lumps.reduce((s, l) => s + l.m, 0); b.lift = 0; b.support = 0; b.floor = 0; b.quiet = 0; b.lost = 0; b.rvx = b.rvy = 0; b.touch = 0; b.lie = 0; b.gain = 0; b.rest = 0; b.nap = false; b.group = null;
    const toy = {
      id: nextId++, kind, color: K.color, skin: pts(b.n), restSkin: Array.from({ length: b.n }, (_, i) => ({ x: b.rx[i], y: b.ry[i] })),
      lumps: K.lumps.map(l => ({ x: 0, y: 0, r: l.r, m: l.m })), x, y, angle, mass: b.mass, held: false, squash: 0,
    };
    wake(); bags.push(b); sim.toys.push(toy); syncToy(b, toy);
    return toy;
  }
  sim.spawnToy = kind => {
    if (!KINDS[kind]) kind = pickKind();
    const count = shape && rollCount(kind), r = recipe(kind, shape, count).r, a = B.chuteRight + r + edge, z = B.right - r - 3;
    let bx = a, by = above - r - 6, best = -1e9;                              // the clearest of a few random spots, away from the claw
    for (let i = 0; i < 10; i++) {
      const x = a + rand() * (z - a); let room = Math.min(60, Math.abs(x - grip.hx) - 30);
      for (const b of bags) if (b.y0 < above + 40) room = Math.min(room, Math.abs(x - b.cx) - r - b.R);
      for (const b of bags) if (Math.abs(b.cx - x) < r + b.R) room -= 4;
      if (room > best) { best = room; bx = x; }
    }
    for (const b of bags) if (Math.abs(b.cx - bx) < r + b.R + 2 && b.y0 - r - 3 < by) by = b.y0 - r - 3;
    return place(kind, bx, by, (rand() - 0.5) * 1.2, count);
  };

  function bagWorld(b) {
    const { x, y, n, N, r } = b; let floor = 0;
    for (let i = 0; i < N; i++) {
      const R = i < n ? SKIN : r[i] + GAP + SKIN;
      if (x[i] < B.left + R) pushStatic(b, i, 1, 0, B.left + R - x[i], P.muWall);
      if (x[i] > B.right - R) pushStatic(b, i, -1, 0, x[i] - B.right + R, P.muWall);
      if (y[i] > B.floor - R && x[i] > B.chuteRight) { floor = 1; pushStatic(b, i, 0, -1, y[i] - B.floor + R, P.muFloor); }
      const dx = x[i] - B.chuteRight, dy = Math.min(0, y[i] - B.chuteTop - DIV), q = R + DIV;
      if (dx < q && dx > -q && dy > -q) {
        const d = Math.hypot(dx, dy); if (d < q && d > 1e-6) pushStatic(b, i, dx / d, dy / d, q - d, P.muWall);
      }
    }
    if (b.x0 < B.chuteRight + 3 && b.x1 > B.chuteRight - 3 && b.y1 > B.chuteTop - 2) pushLoop(wall, 0, b, SKIN + DIV, P.muWall);
    if (floor) { b.floor = 0.12; b.by = true; }
  }
  function gripWorld() {
    const jr = CLAW.jawR, m = CLAW.jaw.length; let hit = 0, at = 0;
    for (let k = 0; k < 2; k++) for (let i = 0; i < m; i++) {
      const s = k ? 1 : -1; let x = grip.X[k][i], y = grip.Y[k][i];
      if (y > B.floor - jr && x > B.chuteRight) { hit = Math.max(hit, grip.hitStatic(x, y, 0, -1, y - B.floor + jr, P.muMetal, s)); at = 1; x = grip.X[k][i]; y = grip.Y[k][i]; }
      if (x < B.left + jr) hit = Math.max(hit, grip.hitStatic(x, y, 1, 0, B.left + jr - x, P.muWall, s));
      if (x > B.right - jr) hit = Math.max(hit, grip.hitStatic(x, y, -1, 0, x - B.right + jr, P.muWall, s));
    }
    if (grip.hy > B.chuteTop - 50 && Math.abs(grip.hx - B.chuteRight) < 50) {
      hit = Math.max(hit, grip.hitCapsule(B.chuteRight, B.chuteTop + DIV, B.chuteRight, B.floor + 90, DIV, P.muMetal));
      const dx = grip.hx - B.chuteRight, dy = Math.min(0, grip.hy - B.chuteTop - DIV), d = Math.hypot(dx, dy), R = CLAW.hubR + DIV;
      if (d < R && d > 1e-6) grip.hitStatic(grip.hx, grip.hy, dx / d, dy / d, R - d, P.muMetal, 0);
    }
    const v = hit / H;                                                 // overlap made in one substep = closing speed
    if (hit > 0) { if (clinkQuiet <= 0 && v > 9) emit('clink', grip.hx, grip.hy + (at ? 36 : 20), v / 110); clinkQuiet = 0.15; }
  }
  function ropeWorld() {
    const { x, y } = rope;
    for (let i = 1; i < rope.top; i++) {
      if (y[i] > B.floor - 1 && x[i] > B.chuteRight) pushStatic(rope, i, 0, -1, y[i] - B.floor + 1, 0.3);
      if (x[i] < B.left + 1) pushStatic(rope, i, 1, 0, B.left + 1 - x[i], 0.1);
      if (x[i] > B.right - 1) pushStatic(rope, i, -1, 0, x[i] - B.right + 1, 0.1);
      // slack lies over the hub and the toys rather than through them
      const dx = x[i] - grip.hx, dy = y[i] - grip.hy, R = CLAW.hubR + 0.5;
      if (dx < R && dx > -R && dy < R && dy > -R) { const d = Math.hypot(dx, dy); if (d < R && d > 1e-6) pushStatic(rope, i, dx / d, dy / d, R - d, 0.2); }
      for (let j = 0; j < bags.length; j++) if (y[i] > bags[j].y0 - 1.5) pushLoop(rope, i, bags[j], 1.5, 0.3);
    }
    if (grip.hy > B.chuteTop - 6) rope.clearCircle(B.chuteRight, B.chuteTop + DIV, DIV + 1, 0.2);
  }

  // Skip work whose outcome is known. If every bag of a touching group came through the last tick exactly where it started, with no
  // stranger, jaw or wire near, this tick would repeat that one, so the group naps. This saves time and never changes a result:
  // whatever comes within reach (more than anything moves in two ticks) wakes the whole group first.
  function naps() {
    const n = bags.length, T = rope.top, { x, y } = rope, gap = 8; let x0 = 1e9, x1 = -1e9, y1 = -1e9;
    if (n !== count) { count = n; wake(); }
    for (let i = 0; i <= T; i++) { if (x[i] < x0) x0 = x[i]; if (x[i] > x1) x1 = x[i]; if (y[i] > y1) y1 = y[i]; }
    for (let i = 0; i < n; i++) {
      const b = bags[i], near = b.y0 < grip.hy + 48 + gap && b.y1 > grip.hy - 12 - gap && b.x0 < grip.hx + 46 + gap && b.x1 > grip.hx - 46 - gap;
      const wired = b.y0 < y1 + gap && b.x0 < x1 + gap && b.x1 > x0 - gap;
      b.group = null; b.nap = b.still && b.lying && b.touch <= 0 && !near && !wired;
    }
    for (let i = 0; i < n; i++) if (!bags[i].group) {
      const g = [bags[i]]; g[0].group = g; let ok = true;
      for (let q = 0; q < g.length; q++) {
        const a = g[q]; ok = ok && a.nap;
        for (const b of bags) if (!b.group && a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap) { b.group = g; g.push(b); }
      }
      let calm = ok; for (const b of g) { b.rest = ok ? b.rest + 1 : 0; calm = calm && b.rest > 1; }
      for (const b of g) b.nap = calm;
    }
  }

  function substep(input, s) {
    // trolley: limited acceleration, so swing can be worked against
    let sx = clamp(num(input.x, 0), -1, 1), sy = clamp(num(input.y, 0), -1, 1), stick = sx !== 0 || sy !== 0;
    if (!stick) sx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const want = sx * P.trolleySpeed;
    trolley.vx += clamp(want - trolley.vx, -(sx ? P.trolleyAccel : P.trolleyBrake) * H, (sx ? P.trolleyAccel : P.trolleyBrake) * H);
    trolley.x += trolley.vx * H;
    const tl = B.left + 29, tr = B.right - 29;
    if (trolley.x < tl) { trolley.x = tl; trolley.vx = 0; } else if (trolley.x > tr) { trolley.x = tr; trolley.vx = 0; }
    const T = rope.top; rope.vx[T] = trolley.vx; rope.vy[T] = 0; rope.x[T] = rope.px[T] = trolley.x; rope.y[T] = rope.py[T] = B.railY;
    // winch
    const L = rope.length, loose = L - Math.hypot(trolley.x - grip.hx, B.railY - grip.hy);
    let wv = reel * (stick ? sy * (sy > 0 ? P.winchDown : P.winchUp) : input.down && !input.up ? P.winchDown : input.up && !input.down ? -P.winchUp : 0);
    if (wv > 0 && (loose > P.slackMax || L >= WIRE_MAX || (grip.hx < B.chuteRight && grip.hy > B.floor - REACH))) wv = 0;
    if (wv < 0 && loose > 1) wv *= 1.6;                                // an unloaded winch runs faster
    if (wv < 0) wv *= clamp((P.winchMaxPull - pull) * 2, 0, 1);
    winchV += clamp(wv - winchV, -P.winchAccel * H, P.winchAccel * H);
    const L1 = clamp(L + winchV * H, WIRE_MIN, WIRE_MAX); if (L1 === L) winchV = 0;
    rope.setLength(L1);
    // jaws
    const st = grip.drive(H, input.closed ? 0 : CLAW.maxOpen, P.jawSpeed, P.jawTorque), closing = input.closed && grip.o > 0.02;
    stall += ((closing ? st : 0) - stall) * H * 25;

    rope.vx[0] = grip.vx; rope.vy[0] = grip.vy;
    rope.integrate(H, P.gravity, P.wireDrag, P.wireBend);
    const ex = grip.hx - trolley.x, ey = grip.hy - B.railY, hv = grip.vx - grip.va * (grip.hy - grip.y), hw = grip.vy + grip.va * (grip.hx - grip.x);
    grip.integrate(H, P.gravity, P.airDrag, P.spinDrag, loose > 1 ? 0 : (ex * hw - ey * (hv - trolley.vx)) / (ex * ex + ey * ey));
    const n = bags.length;
    for (let i = 0; i < n; i++) {
      const b = bags[i];                                               // a bag at rest is fully checked once per tick, and in between
      b.doze = (s > 0 || b.nap) && b.still && b.lying && b.touch <= 0; // only answers to things that bump into it
      if (!b.doze) { b.integrate(H, P.gravity); b.solve(H, bagP); b.box(); }
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!(bags[i].doze && bags[j].doze) && bagVsBag(bags[i], bags[j], bagP)) bags[i].by = bags[j].by = true;
    const cx = grip.hx, cy = grip.hy;
    for (let i = 0; i < n; i++) {
      const b = bags[i];
      if (b.x0 < cx + 46 && b.x1 > cx - 46 && b.y1 > cy - 12 && b.y0 < cy + 48) {
        let lift = 0; grip.load = 0;
        for (let q = b.n; q < b.N; q++) lift += grip.hitParticle(b, q, b.r[q] + GAP + SKIN, P.muGrip, P.muBack);
        for (let q = 0; q < b.n; q++) lift += grip.hitParticle(b, q, SKIN, P.muGrip, P.muBack);
        lift += grip.hitLoop(b, SKIN + CLAW.jawR, P.muGrip, P.muBack);
        b.lift += lift; if (grip.load > 0) b.touch = 0.12;
      }
      if (!b.doze) bagWorld(b);
    }
    gripWorld(); ropeWorld();
    rope.stiffen(P.wireStiff);
    rope.solve(grip, H);
    rope.finish(H, VMAX); grip.finish(H);
    for (let i = 0; i < n; i++) { bags[i].finish(H, bagP, VMAX); if (!bags[i].still) bags[i].rest = 0; }
    pull += (Math.max(0, rope.pull) / (CLAW.mass * P.gravity) - pull) * H * 20;
  }

  function between(b) {                                               // is the bag caged by the shut jaws, or touching and hanging from them?
    const dx = b.cx - grip.hx, dy = b.cy - grip.hy, c = Math.cos(grip.a), s = Math.sin(grip.a);
    const u = Math.abs(dx * c + dy * s), v = dy * c - dx * s;
    return v > 6 && ((u < 14 && v < REACH) || (b.touch > 0 && u < 20 && v < REACH + b.R * 0.9));
  }
  function tick(input) {
    ticks++;
    if (!!input.closed !== wasClosed) { wasClosed = !!input.closed; emit('motor', grip.hx, grip.hy, 0.6); }
    naps(); for (let s = 0; s < SUB; s++) substep(input, s);
    clinkQuiet -= TICK;
    for (let i = bags.length - 1; i >= 0; i--) {
      const b = bags[i], toy = sim.toys[i];
      b.load = Math.max(1, b.weight * P.gravity / 500 / LOAD); if (b.nap && b.still) b.by = true; else b.rescue(); if ((ticks + i * 7) % 30 === 0) b.untangle(3);
      b.lie = b.by && b.touch <= 0 ? b.lie + TICK : 0; b.by = false; b.lying = b.lie > 0.4; b.floor -= TICK; b.touch -= TICK; b.quiet -= TICK;
      b.support += (b.lift / (H * H) / SUB / (b.mass * P.gravity) - b.support) * TICK * 14; b.lift = 0;
      // thud: velocity jumped away from its recent average by more than falling explains
      const dv = Math.hypot(b.cvx - b.rvx, b.cvy - b.rvy - P.gravity * 0.03);
      b.rvx += (b.cvx - b.rvx) * TICK / 0.03; b.rvy += (b.cvy - b.rvy) * TICK / 0.03;
      if (dv > 45) { if (b.quiet <= 0) emit('thud', b.cx, b.cy, dv / 260 * Math.sqrt(b.mass / 4), toy); b.quiet = 0.15; }
      // Held starts when the jaws have carried most of the weight, off the floor, for a moment. After that it lasts as long as the
      // jaws are shut round the toy, even if it is set down; it ends when they open or the toy is out of them.
      const lifted = b.touch > 0 && b.floor <= 0 && b.support > (toy.held ? 0.25 : 0.6);
      const held = lifted || (toy.held && !!input.closed && between(b));
      b.gain = held ? b.gain + TICK : 0;
      if (held && !toy.held) { if (b.gain > 0.15) { toy.held = true; b.lost = 0; emit('grab', b.cx, b.cy, 0.5, toy); } }
      else if (!held && toy.held && (b.lost += TICK) > 0.12) {
        toy.held = false; if (b.cx > B.chuteRight || input.closed) emit('slip', b.cx, b.cy, 0.5, toy);
      } else if (held) b.lost = 0;
      if (b.y0 > B.floor + 2) { toy.held = false; syncToy(b, toy); emit('delivered', b.cx, B.floor, 0.4 + toy.mass / 12, toy); sim.stats.rescues += b.rescues; bags.splice(i, 1); sim.toys.splice(i, 1); }
    }
  }

  function syncToy(b, toy) {
    const { x, y, n, rx, ry } = b; let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { const s = toy.skin[i]; s.x = x[i]; s.y = y[i]; mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    for (let i = n; i < b.N; i++) { const l = toy.lumps[i - n]; l.x = x[i]; l.y = y[i]; }
    let c = 0, s = 0, e = 0;
    for (let i = 0; i < n; i++) { const u = x[i] - mx, v = y[i] - my; c += rx[i] * u + ry[i] * v; s += rx[i] * v - ry[i] * u; }
    const a = Math.atan2(s, c), ca = Math.cos(a), sa = Math.sin(a);
    for (let i = 0; i < n; i++) { const u = x[i] - mx - rx[i] * ca + ry[i] * sa, v = y[i] - my - rx[i] * sa - ry[i] * ca; e += u * u + v * v; }
    toy.x = b.cx; toy.y = b.cy; toy.angle = a; toy.squash = clamp((Math.sqrt(e / n) / b.R - 0.05) / 0.35, 0, 1);
  }
  function sync() {
    for (let i = 0; i < bags.length; i++) syncToy(bags[i], sim.toys[i]);
    const W = sim.wire, C = sim.claw;                                  // wire still on the drum sits at the trolley, so the count never changes
    for (let i = 0; i < W.length; i++) { const k = Math.min(rope.top, W.length - 1 - i); W[i].x = rope.x[k]; W[i].y = rope.y[k]; }
    C.x = grip.hx; C.y = grip.hy; C.angle = grip.a; C.open = grip.o / CLAW.maxOpen; C.squeeze = clamp(stall, 0, 1);
    C.vx = grip.vx - grip.va * (grip.hy - grip.y); C.vy = grip.vy + grip.va * (grip.hx - grip.x);
    for (let k = 0; k < 2; k++) for (let i = 0; i < CLAW.jaw.length; i++) { const p = C.prongs[k][i]; p.x = grip.X[k][i]; p.y = grip.Y[k][i]; }
    sim.tension = pull; sim.wireLength = rope.length;
  }

  const NONE = {};
  sim.step = (dt, input) => {
    refresh();
    acc += dt > 0 ? Math.min(dt, 0.25) : 0;                            // NaN and negatives fall through to 0
    while (acc >= TICK - 1e-9) { acc -= TICK; tick(input || NONE); sim.stats.stepped++; }
    sync();
  };
  sim.drainEvents = () => { const e = events; events = []; return e; };
  sim._ = { rope, grip, bags, place };                                 // for tests

  // start with a settled pile
  muted = true; refresh(); above = extra;                              // first toys drop from the usual height, however tall the cabinet
  const n = opts.toys === undefined ? 8 : opts.toys;
  const first = Array.from({ length: n }, pickKind).sort((a, b) => KINDS[b].r - KINDS[a].r);      // big ones at the bottom
  for (let i = 0; i < n; i++) {
    edge = n <= 12 || i < 6 ? 6 : 120;                              // heap the upper layers away from the divider, or they roll into the chute
    sim.spawnToy(first[i]); for (let k = 0; k < 60; k++) tick(NONE);
  }
  edge = 6; above = 0;
  if (n && opts.settle !== false) for (let k = 0; k < 480; k++) tick(NONE);
  muted = false; acc = 0; sync();
  return sim;
}

PA.CraneSim = { create, template, KINDS, TUNE, CLAW, EXTRA_MAX };
if (typeof module !== 'undefined') module.exports = PA;
})();
