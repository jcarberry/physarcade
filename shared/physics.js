// Physics Arcade - small-step position-based dynamics (XPBD) pieces shared by the games.
//   Rope    chain of hard links with a direct solve, so a light wire carries a heavy load without stretching
//   Bag     beanbag: closed cloth loop holding a few heavy balls
//   Gripper hub plus two mirrored jaws on one torque-limited motor, in reduced coordinates (its hinges cannot drift)
// One solve per substep of a few ms. Friction is Coulomb: tangential push <= mu * normal push of that substep.
// Anything with x,y,px,py,w arrays is a "particle set"; px,py is the position at the start of the substep.
(function () {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function rng(seed) {                       // mulberry32
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Particle i of S against something immovable, normal n, overlap pen.
function pushStatic(S, i, nx, ny, pen, mu) {
  S.x[i] += nx * pen; S.y[i] += ny * pen;
  const tx = -ny, ty = nx, slip = (S.x[i] - S.px[i]) * tx + (S.y[i] - S.py[i]) * ty;
  const f = clamp(slip, -mu * pen, mu * pen);
  S.x[i] -= tx * f; S.y[i] -= ty * f;
}

// Two particles kept at least `min` apart.
function pushPair(A, i, B, j, min, mu) {
  let dx = A.x[i] - B.x[j], dy = A.y[i] - B.y[j], d2 = dx * dx + dy * dy;
  if (d2 >= min * min || d2 < 1e-12) return 0;
  const d = Math.sqrt(d2), wa = A.w[i], wb = B.w[j], l = Math.min(min - d, 2.5) / (wa + wb);   // capped so that a deep overlap eases out, not explodes
  dx /= d; dy /= d;
  A.x[i] += dx * l * wa; A.y[i] += dy * l * wa; B.x[j] -= dx * l * wb; B.y[j] -= dy * l * wb;
  if (mu > 0) {
    const tx = -dy, ty = dx;
    const slip = (A.x[i] - A.px[i] - B.x[j] + B.px[j]) * tx + (A.y[i] - A.py[i] - B.y[j] + B.py[j]) * ty;
    const f = clamp(slip / (wa + wb), -mu * l, mu * l);
    A.x[i] -= tx * f * wa; A.y[i] -= ty * f * wa; B.x[j] += tx * f * wb; B.y[j] += ty * f * wb;
  }
  return l;
}

// Nearest edge of a bag's skin to a point. Results land in `hit` (no garbage).
const hit = { e: 0, t: 0, d: 0, nx: 0, ny: 0, inside: false };
function nearestEdge(B, qx, qy, reach) {
  const X = B.x, Y = B.y, n = B.n;
  const far = reach * reach * (1 + 1e-9);          // starting from `reach` lets most edges be skipped by the cheap test below
  let best = far, e = -1, bt = 0, inside = false, ax = X[n - 1], ay = Y[n - 1];
  for (let j = 0, i = n - 1; j < n; i = j++) {
    const bx = X[j], by = Y[j], ex = bx - ax, ey = by - ay, gx = qx - ax, gy = qy - ay;
    if ((ay > qy) !== (by > qy) && gx < ex * gy / ey) inside = !inside;
    const e2 = ex * ex + ey * ey;
    if (gx * gx + gy * gy > 2 * (best + e2)) { ax = bx; ay = by; continue; }     // cannot be the nearest
    let t = (gx * ex + gy * ey) / (e2 + 1e-12); t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = gx - ex * t, cy = gy - ey * t, d2 = cx * cx + cy * cy;
    if (d2 < best) { best = d2; e = i; bt = t; }
    ax = bx; ay = by;
  }
  if (e < 0) return inside && far < 1e18 ? nearestEdge(B, qx, qy, 1e9) : false;      // deep inside: find the nearest edge however far
  if (!inside && best > reach * reach) return false;
  const f = e + 1 === n ? 0 : e + 1, d = Math.sqrt(best);
  hit.e = e; hit.t = bt; hit.d = d; hit.inside = inside;
  if (d > 1e-6) {
    const s = inside ? -1 / d : 1 / d;
    hit.nx = (qx - X[e] - (X[f] - X[e]) * bt) * s; hit.ny = (qy - Y[e] - (Y[f] - Y[e]) * bt) * s;
  } else {
    const ex = X[f] - X[e], ey = Y[f] - Y[e], l = Math.hypot(ex, ey) || 1; hit.nx = ey / l; hit.ny = -ex / l;
  }
  return true;
}

const DEEP = 0.6;                          // most an already-buried point is pushed out per substep, so recovery is not a kick
// Particle i of S (w may be 0) against a bag's skin from outside.
function pushLoop(S, i, B, th, mu) {
  const qx = S.x[i], qy = S.y[i];
  if (qx < B.x0 - th || qx > B.x1 + th || qy < B.y0 - th || qy > B.y1 + th) return 0;
  if (!nearestEdge(B, qx, qy, th)) return 0;
  const a = hit.e, b = a + 1 === B.n ? 0 : a + 1, t = hit.t, u = 1 - t, nx = hit.nx, ny = hit.ny;
  const pen = hit.inside ? Math.min(th + hit.d, DEEP) : th - hit.d;
  const ws = S.w[i], wa = B.w[a], wb = B.w[b], W = ws + wa * u * u + wb * t * t, l = pen / W;
  const lim = mu * l, tx = -ny, ty = nx;
  const slip = (S.x[i] - S.px[i] - u * (B.x[a] - B.px[a]) - t * (B.x[b] - B.px[b])) * tx
             + (S.y[i] - S.py[i] - u * (B.y[a] - B.py[a]) - t * (B.y[b] - B.py[b])) * ty;
  const f = clamp(slip / W, -lim, lim), ix = nx * l - tx * f, iy = ny * l - ty * f;
  S.x[i] += ix * ws; S.y[i] += iy * ws;
  B.x[a] -= ix * wa * u; B.y[a] -= iy * wa * u; B.x[b] -= ix * wb * t; B.y[b] -= iy * wb * t;
  return l;
}

// ---------------------------------------------------------------- Rope
// Node 0 is the load end; node `top` is the winch. Wire is paid out at the winch: only the last link changes length, and a
// node is added or removed on the straight line of that link, so nothing further down notices.
class Rope {
  constructor(o) {
    this.s = o.seg; this.cap = Math.ceil(o.maxLength / o.seg) + 3;
    for (const k of ['x', 'y', 'px', 'py', 'vx', 'vy', 'w', 'nx', 'ny', 'lam', 'dg', 'up', 'len']) this[k] = new Float64Array(this.cap + 1);
    this.nodeW = 1 / (o.density * o.seg); this.w.fill(this.nodeW); this.w[0] = 0;
    this.length = o.length; this.pull = 0;
    this.top = Math.max(1, Math.round(o.length / o.seg));
    for (let i = 0; i <= this.top; i++) { this.x[i] = this.px[i] = o.x; this.y[i] = this.py[i] = o.y + o.length * (1 - i / this.top); }
    this.w[this.top] = 0;
    this.setLength(o.length);
  }
  setLength(L) {
    const s = this.s, x = this.x, y = this.y;
    this.length = L;
    let f = L - (this.top - 1) * s;
    while (f > 1.3 * s && this.top < this.cap) {
      const k = this.top, a = k - 1, t = s / f;
      x[k + 1] = x[k]; y[k + 1] = y[k]; this.vx[k + 1] = this.vx[k]; this.vy[k + 1] = this.vy[k]; this.w[k + 1] = 0;
      x[k] = x[a] + (x[k] - x[a]) * t; y[k] = y[a] + (y[k] - y[a]) * t;
      this.vx[k] = this.vx[a] + (this.vx[k] - this.vx[a]) * t; this.vy[k] = this.vy[a] + (this.vy[k] - this.vy[a]) * t;
      this.w[k] = this.nodeW;
      this.top++; f -= s;
    }
    while (f < 0.3 * s && this.top > 1) {
      const k = this.top;
      x[k - 1] = x[k]; y[k - 1] = y[k]; this.vx[k - 1] = this.vx[k]; this.vy[k - 1] = this.vy[k]; this.w[k - 1] = 0;
      this.top--; f += s;
    }
    for (let i = 0; i < this.top - 1; i++) this.len[i] = s;
    this.len[this.top - 1] = f;
  }
  integrate(h, g, drag, bend) {
    const n = this.top, { x, y, px, py, vx, vy } = this, k = Math.max(0, 1 - drag * h), b = Math.min(0.24, bend * h);
    let lx = vx[0], ly = vy[0];
    for (let i = 1; i < n; i++) {
      const cx = vx[i], cy = vy[i];
      // internal friction: neighbours share velocity, which kills zigzag but not swing
      vx[i] = (cx + b * (lx - 2 * cx + vx[i + 1])) * k; vy[i] = (cy + b * (ly - 2 * cy + vy[i + 1])) * k + g * h;
      lx = cx; ly = cy;
      px[i] = x[i]; py[i] = y[i]; x[i] += vx[i] * h; y[i] += vy[i] * h;
    }
  }
  // Resist kinking: keep second neighbours apart. Gentle, so slack makes loops, not zigzags.
  stiffen(k) {
    const { x, y, w } = this, min = this.s * 1.85;
    for (let i = 1; i < this.top - 1; i++) {
      const dx = x[i + 1] - x[i - 1], dy = y[i + 1] - y[i - 1], d = Math.hypot(dx, dy);
      if (d >= min || d < 1e-6) continue;
      const wa = w[i - 1], wb = w[i + 1]; if (wa + wb === 0) continue;
      const l = (min - d) * k / (d * (wa + wb));
      x[i - 1] -= dx * l * wa; y[i - 1] -= dy * l * wa; x[i + 1] += dx * l * wb; y[i + 1] += dy * l * wb;
    }
  }
  // All links at once: the constraint matrix is tridiagonal. `load` is the body on node 0 (attachPoint / attachW / attachPush).
  solve(load, h) {
    let f = this.solveOnce(load); if (this.err > 0.02 * this.s) f += this.solveOnce(load);    // a second pass only when kinked
    this.pull = f / (h * h);                 // force on the load
  }
  solveOnce(load) {
    const { x, y, w, nx, ny, lam, dg, up, len } = this, n = this.top;
    load.attachPoint(this); this.err = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i + 1] - x[i], dy = y[i + 1] - y[i], d = Math.hypot(dx, dy) || 1e-9;
      nx[i] = dx / d; ny[i] = dy / d;
      const wi = i === 0 ? load.attachW(nx[0], ny[0]) : w[i];
      let a = wi + w[i + 1] + 1e-9, r = d - len[i];
      if (i > 0) { const c = -w[i] * (nx[i] * nx[i - 1] + ny[i] * ny[i - 1]), m = c / dg[i - 1]; a -= m * c; r -= m * lam[i - 1]; up[i - 1] = c; }
      dg[i] = a; lam[i] = r; this.err = Math.max(this.err, Math.abs(d - len[i]));
    }
    for (let i = n - 1; i >= 0; i--) lam[i] = (lam[i] - (i < n - 1 ? up[i] * lam[i + 1] : 0)) / dg[i];
    for (let i = 1; i < n; i++) { x[i] += w[i] * (lam[i] * nx[i] - lam[i - 1] * nx[i - 1]); y[i] += w[i] * (lam[i] * ny[i] - lam[i - 1] * ny[i - 1]); }
    load.attachPush(lam[0] * nx[0], lam[0] * ny[0]);
    load.attachPoint(this);
    return lam[0];
  }
  // Keep every link outside a fixed circle (a wall top the wire can drape over).
  clearCircle(cx, cy, r, mu) {
    const { x, y, px, py, w } = this;
    for (let i = 0; i < this.top; i++) {
      const j = i + 1, ex = x[j] - x[i], ey = y[j] - y[i];
      const t = clamp(((cx - x[i]) * ex + (cy - y[i]) * ey) / (ex * ex + ey * ey + 1e-9), 0, 1), u = 1 - t;
      const dx = x[i] + ex * t - cx, dy = y[i] + ey * t - cy, d = Math.hypot(dx, dy);
      if (d >= r || d < 1e-6) continue;
      const W = w[i] * u * u + w[j] * t * t; if (W < 1e-12) continue;
      const l = (r - d) / W, qx = dx / d * l, qy = dy / d * l;
      x[i] += qx * w[i] * u; y[i] += qy * w[i] * u; x[j] += qx * w[j] * t; y[j] += qy * w[j] * t;
    }
  }
  finish(h, vmax) {
    const { x, y, px, py, vx, vy } = this;
    for (let i = 1; i < this.top; i++) {
      vx[i] = clamp((x[i] - px[i]) / h, -vmax, vmax); vy[i] = clamp((y[i] - py[i]) / h, -vmax, vmax);
    }
  }
}

// ---------------------------------------------------------------- Bag
// Particles 0..n-1 are the skin (outward normal of edge i->i+1 is (dy,-dx)), n.. are the balls.
class Bag {
  constructor(o) {
    const n = this.n = o.n, k = this.k = o.lumps.length, N = this.N = n + k;
    for (const a of ['x', 'y', 'px', 'py', 'vx', 'vy', 'w', 'r']) this[a] = new Float64Array(N);
    for (const a of ['gu', 'gv', 'gs']) this[a] = new Float64Array(2 * N);     // where a jaw's grip on each particle sticks
    this.gs.fill(-9);
    this.R = o.r; this.gap = o.gap; this.o = o;
    this.rx = new Float64Array(n); this.ry = new Float64Array(n);
    let m = o.skinMass; for (const l of o.lumps) m += l.m;
    this.mass = m;
    const c = Math.cos(o.angle || 0), s = Math.sin(o.angle || 0);
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI, X = Math.cos(a) * o.r, Y = Math.sin(a) * o.r;
      this.rx[i] = X; this.ry[i] = Y; this.x[i] = o.x + X * c - Y * s; this.y[i] = o.y + X * s + Y * c; this.w[i] = n / o.skinMass;
    }
        const far = k ? o.r - Math.max(...o.lumps.map(l => l.r)) - 1.5 : 0;
    for (let j = 0; j < k; j++) {
      const a = j / k * 2 * Math.PI + (o.angle || 0) - 0.7, i = n + j;
      this.x[i] = o.x + Math.cos(a) * far; this.y[i] = o.y + Math.sin(a) * far; this.r[i] = o.lumps[j].r; this.w[i] = 1 / o.lumps[j].m;
    }
    if (o.pack) this.pack(o);
    this.px.set(this.x); this.py.set(this.y);
    this.seg = 2 * o.r * Math.sin(Math.PI / n); this.area0 = Math.PI * o.r * o.r * Math.sin(2 * Math.PI / n) / (2 * Math.PI / n);
    this.cx = o.x; this.cy = o.y; this.cvx = this.cvy = 0; this.x0 = this.x1 = this.y0 = this.y1 = 0;
    this.load = 1; this.knot = 0; this.out = 0; this.reknits = 0;
    this.rescues = 0; this.lying = this.still = false;                                       // lying: the game says it rests on something
    this.box();
  }
  // Spread many balls inside the round bag so that they start clear of each other: a spiral, then push overlaps apart.
  pack(o) {
    const { x, y, r, n, N, k } = this;
    for (let j = 0; j < k; j++) { const a = j * 2.4 + 1, d = (o.r - r[n + j]) * Math.sqrt((j + 0.5) / k) * 0.9; x[n + j] = o.x + Math.cos(a) * d; y[n + j] = o.y + Math.sin(a) * d; }
    for (let t = 0; t < 120; t++) {
      for (let i = n; i < N; i++) for (let j = i + 1; j < N; j++) {
        const dx = x[i] - x[j], dy = y[i] - y[j], d = Math.hypot(dx, dy) || 1e-3, m = (r[i] + r[j] + 0.3 - d) / 2;
        if (m > 0) { x[i] += dx / d * m; y[i] += dy / d * m; x[j] -= dx / d * m; y[j] -= dy / d * m; }
      }
      const inr = o.r * Math.cos(Math.PI / n) - this.gap;
      for (let i = n; i < N; i++) { const dx = x[i] - o.x, dy = y[i] - o.y, d = Math.hypot(dx, dy), m = Math.max(0, inr - r[i]); if (d > m) { x[i] = o.x + dx / d * m; y[i] = o.y + dy / d * m; } }
    }
  }
  box() {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9; const { x, y, n } = this;
    for (let i = 0; i < n; i++) { const X = x[i], Y = y[i]; if (X < a) a = X; if (X > b) b = X; if (Y < c) c = Y; if (Y > d) d = Y; }
    this.x0 = a; this.x1 = b; this.y0 = c; this.y1 = d;
  }
  integrate(h, g) {
    const { x, y, px, py, vx, vy, N } = this;
    for (let i = 0; i < N; i++) { vy[i] += g * h; px[i] = x[i]; py[i] = y[i]; x[i] += vx[i] * h; y[i] += vy[i] * h; }
  }
  area() {
    const { x, y, n } = this; let A = 0;
    for (let i = n - 1, j = 0; j < n; i = j++) A += x[i] * y[j] - x[j] * y[i];
    return A / 2;
  }
  solve(h, p) {
    const { x, y, w, n, N, r, gap } = this, ws = w[0], ih2 = 1 / (h * h * this.load);           // a very heavy filling gets cloth to match
    // cloth: springs only along the weave; compliance is small but lets the face stretch under a heavy hang
    const L = this.seg, ac = p.stretch * ih2;
    for (let i = n - 1, j = 0; j < n; i = j++) {
      const dx = x[j] - x[i], dy = y[j] - y[i], d = Math.sqrt(dx * dx + dy * dy) || 1e-9, C = d - L;
      const l = C / (d * (2 * ws + (C < 0 ? ac * 40 : ac))) * ws;       // cloth buckles more easily than it stretches
      x[i] += dx * l; y[i] += dy * l; x[j] -= dx * l; y[j] -= dy * l;
    }
    // soft bending keeps folds round
    const Lb = this.seg * 1.5;
    for (let i = 0; i < n; i++) {
      const j = i + 2 < n ? i + 2 : i + 2 - n, dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
      if (d2 >= Lb * Lb || d2 < 1e-9) continue;
      const d = Math.sqrt(d2), l = (d - Lb) / (d * (2 * ws + p.bend * ih2)) * ws;
      x[i] += dx * l; y[i] += dy * l; x[j] -= dx * l; y[j] -= dy * l;
    }
    // stuffing: resists being flattened, softly at first, firmly when nearly empty. Never pulls inward.
    const A = this.area(), A0 = this.area0;
    if (A < A0 * p.fill) {
      let G = 0;
      for (let i = 0; i < n; i++) {
        const a = i ? i - 1 : n - 1, b = i + 1 < n ? i + 1 : 0, gx = (y[b] - y[a]) / 2, gy = (x[a] - x[b]) / 2;
        G += gx * gx + gy * gy;
      }
      const al = (A < A0 * p.full ? p.squish * 0.1 : p.squish) * ih2, l = (A0 * p.fill - A) / (G * ws + al) * ws;
      let X0 = x[0], Y0 = y[0], xa = x[n - 1], ya = y[n - 1];
      for (let i = 0; i < n; i++) {
        const xi = x[i], yi = y[i], xb = i + 1 < n ? x[i + 1] : X0, yb = i + 1 < n ? y[i + 1] : Y0;
        x[i] += (yb - ya) / 2 * l; y[i] += (xa - xb) / 2 * l; xa = xi; ya = yi;
      }
    }
    // cloth cannot pass through itself: particles closer than this would let an edge through
    const m = this.seg * 0.62, m2 = m * m;
    for (let i = 0; i < n - 3; i++) {
      const xi = x[i], yi = y[i], e = i < 3 ? n - 3 + i : n;
      for (let j = i + 3; j < e; j++) {
        const dx = x[j] - xi; if (dx > m || dx < -m) continue;
        const dy = y[j] - yi; if (dx * dx + dy * dy < m2) pushPair(this, i, this, j, m, 0.2);
      }
    }
    for (let i = n; i < N; i++) {
      for (let j = i + 1; j < N; j++) pushPair(this, i, this, j, r[i] + r[j], p.muIn);
      this.contain(i, r[i] + gap, p.muIn);
    }
  }
  // Ball i pushes on the skin from inside.
  contain(i, th, mu) {
    const { x, y, px, py, w, n } = this, wi = w[i], th2 = th * th;
    for (let a = n - 1, b = 0; b < n; a = b++) {
      const ex = x[b] - x[a], ey = y[b] - y[a], gx = x[i] - x[a], gy = y[i] - y[a], e2 = ex * ex + ey * ey + 1e-12;
      const side = (gy * ex - gx * ey);              // > 0 inside
      if (side > 0 && side * side > th2 * e2) continue;
      const t = clamp((gx * ex + gy * ey) / e2, 0, 1), u = 1 - t;
      let dx = gx - ex * t, dy = gy - ey * t, d = Math.sqrt(dx * dx + dy * dy);
      if (d >= th) continue;
      if (d < 1e-6) { const l = Math.sqrt(e2); dx = -ey / l; dy = ex / l; d = 0; } else { dx /= d; dy /= d; }
      if (side < 0 && t > 0 && t < 1) { dx = -dx; dy = -dy; d = -d; }   // slipped just past the edge: still pull it back in
      const ws = w[a], W = wi + ws * (u * u + t * t), l = Math.min(th - d, 1.5) / W, lim = mu * l, tx = -dy, ty = dx;
      const slip = (x[i] - px[i] - u * (x[a] - px[a]) - t * (x[b] - px[b])) * tx + (y[i] - py[i] - u * (y[a] - py[a]) - t * (y[b] - py[b])) * ty;
      const f = clamp(slip / W, -lim, lim), qx = dx * l - tx * f, qy = dy * l - ty * f;
      x[i] += qx * wi; y[i] += qy * wi;
      x[a] -= qx * ws * u; y[a] -= qy * ws * u; x[b] -= qx * ws * t; y[b] -= qy * ws * t;
    }
  }
  // New velocities, then damp everything that is not rigid motion: beans rub, so shape changes die out but falling and swinging do not.
  finish(h, p, vmax) {
    const { x, y, px, py, vx, vy, w, N, n } = this;
    if (this.still && this.lying && p.yield > 0) {                     // at rest and nothing pushed it: all stays as it is
      let i = 0; while (i < N && x[i] === px[i] && y[i] === py[i]) i++;
      if (i === N) return;
    }
    let M = 0, X = 0, Y = 0, U = 0, V = 0;
    for (let i = 0; i < N; i++) {
      const m = 1 / w[i];
      vx[i] = clamp((x[i] - px[i]) / h, -vmax, vmax); vy[i] = clamp((y[i] - py[i]) / h, -vmax, vmax);
      M += m; X += m * x[i]; Y += m * y[i]; U += m * vx[i]; V += m * vy[i];
    }
    X /= M; Y /= M; U /= M; V /= M;
    this.still = false;
    // Beans have a yield point: a bag lying on something stays exactly put until it is pushed or unsupported by more than this
    // share of its weight. (From rest, one substep of net pull `a` gives a speed of a*h.) Without it piles ooze.
    if (this.lying && Math.hypot(U, V) < p.yield * h) {
      let still = true; for (let i = n; i < N && still; i++) still = Math.hypot(vx[i], vy[i]) < 2 * p.yield * h;
      if (still) {
        x.set(px); y.set(py); vx.fill(0); vy.fill(0); this.cvx = this.cvy = 0; this.still = true; return;
      }
    }
    let J = 0, I = 1e-9;
    for (let i = 0; i < N; i++) { const m = 1 / w[i], ax = x[i] - X, ay = y[i] - Y; J += m * (ax * (vy[i] - V) - ay * (vx[i] - U)); I += m * (ax * ax + ay * ay); }
    let om = J / I * Math.max(0, 1 - p.roll * h); const slow = Math.hypot(U, V) + Math.abs(om) * this.R;
    if (slow < p.calmSpeed) { const c = 1 - p.calm * h * (1 - slow / p.calmSpeed); U *= c; V *= c; om *= c; }    // beans lock up when nearly still
    const ks = Math.min(1, p.dampSkin * h), kl = Math.min(1, p.dampLump * h);
    for (let i = 0; i < N; i++) {
      const k = i < n ? ks : kl;
      vx[i] += (U - om * (y[i] - Y) - vx[i]) * k; vy[i] += (V + om * (x[i] - X) - vy[i]) * k;
    }
    this.cx = X; this.cy = Y; this.cvx = U; this.cvy = V;
  }
  contains(qx, qy) {
    const { x, y, n } = this; let c = false;
    for (let i = n - 1, j = 0; j < n; i = j++) if ((y[i] > qy) !== (y[j] > qy) && qx < x[i] + (x[j] - x[i]) * (qy - y[i]) / (y[j] - y[i])) c = !c;
    return c;
  }
  crossed() {
    const { x, y, n } = this, o = (a, b, c) => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      const a = i + 1, d = j + 1 === n ? 0 : j + 1; if (d === i) continue;
      if (o(i, a, j) * o(i, a, d) < 0 && o(j, d, i) * o(j, d, a) < 0) return true;
    }
    return false;
  }
  // Call now and then. A skin knotted for several calls running is laid out afresh, small and round, about the bag's middle.
  // Only absurd loads get here; the tests expect zero in the normal game.
  untangle(calls) {
    this.knot = this.crossed() || !(this.area() > 0) ? this.knot + 1 : 0;
    if (this.knot >= calls) this.reknit();
  }
  reknit() {
    const { x, y, vx, vy, n, N, r } = this, R = this.R * 0.8; let c = 1, s = 0; this.knot = 0; this.reknits++; this.still = false;
    let X = 0, Y = 0; for (let i = 0; i < n; i++) { X += x[i] / n; Y += y[i] / n; }
    if (N > n) { X = Y = 0; for (let i = n; i < N; i++) { X += x[i] / (N - n); Y += y[i] / (N - n); } }
    { let u = 0, v = 0; for (let i = 0; i < n; i++) { u += this.rx[i] * (x[i] - X) + this.ry[i] * (y[i] - Y); v += this.rx[i] * (y[i] - Y) - this.ry[i] * (x[i] - X); } const l = Math.hypot(u, v) || 1; c = u / l; s = v / l; }
    for (let i = 0; i < N; i++) {
      if (i < n) { const u = this.rx[i] * 0.8, v = this.ry[i] * 0.8; x[i] = X + u * c - v * s; y[i] = Y + u * s + v * c; }
      else { const dx = x[i] - X, dy = y[i] - Y, d = Math.hypot(dx, dy), m = Math.max(0, R - r[i] - 1); if (d > m) { x[i] = X + dx / d * m; y[i] = Y + dy / d * m; } }
      vx[i] = this.cvx * 0.5; vy[i] = this.cvy * 0.5;
    }
    this.box();
  }
  // Last resort: a ball found outside goes back to the middle at bag velocity. Counted, and the tests expect zero.
  rescue() {
    const was = this.rescues;
    for (let i = this.n; i < this.N; i++) if (!this.contains(this.x[i], this.y[i])) {
      let X = 0, Y = 0; for (let j = 0; j < this.n; j++) { X += this.x[j]; Y += this.y[j]; }
      this.x[i] = X / this.n; this.y[i] = Y / this.n; this.vx[i] = this.cvx; this.vy[i] = this.cvy; this.rescues++; this.still = false;
    }
    this.out = this.rescues > was ? this.out + 1 : 0; if (this.out > 5) { this.out = 0; this.reknit(); }   // the middle is outside too
  }
}

// Skin points of S against the skin of B. Most of them face away from B, so points short of B's near side, measured along the
// line of centres (ux,uy), skip the walk round its edges. `near` follows every push, so nothing that touches is ever skipped.
function pushSkin(S, B, ux, uy, th, mu) {
  const { x, y, n } = S, X = B.x, Y = B.y; let near = 1e18, touch = 0;
  for (let j = 0; j < B.n; j++) { const d = X[j] * ux + Y[j] * uy; if (d < near) near = d; }
  for (let i = 0; i < n; i++) {
    if (x[i] * ux + y[i] * uy < near - th - 1e-6) continue;
    const l = pushLoop(S, i, B, th, mu); if (l === 0) continue;
    const a = hit.e, b = a + 1 === B.n ? 0 : a + 1; touch += l;
    near = Math.min(near, X[a] * ux + Y[a] * uy, X[b] * ux + Y[b] * uy);
  }
  return touch;
}

function bagVsBag(A, B, p) {
  if (A.x0 > B.x1 + 2 || B.x0 > A.x1 + 2 || A.y0 > B.y1 + 2 || B.y0 > A.y1 + 2) return false;
  const th = p.skin * 2, mu = p.muBag; let touch = 0;
  // Balls meet directly through both cloths. Going through featherweight skin particles alone would be mushy.
  const g = A.gap + B.gap + th;
  for (let i = A.n; i < A.N; i++) {
    const m = A.r[i] + g - B.gap, X = A.x[i], Y = A.y[i];              // skip balls that are nowhere near the other bag
    if (X < B.x0 - m || X > B.x1 + m || Y < B.y0 - m || Y > B.y1 + m) continue;
    for (let j = B.n; j < B.N; j++) { const d = A.r[i] + B.r[j] + g, dx = X - B.x[j]; if (dx < d + 4 && dx > -d - 4) touch += pushPair(A, i, B, j, d, mu); }
  }
  const dx = B.x0 + B.x1 - A.x0 - A.x1, dy = B.y0 + B.y1 - A.y0 - A.y1, d = Math.sqrt(dx * dx + dy * dy) || 1;
  touch += pushSkin(A, B, dx / d, dy / d, th, mu);
  touch += pushSkin(B, A, -dx / d, -dy / d, th, mu);
  return touch > 0;
}

// ---------------------------------------------------------------- Gripper
// State: centre of mass (x,y), tilt a, jaw angle o (0 shut). side: +1 right jaw, -1 left, 0 hub. One plunger drives both jaws,
// so squeezing something off-centre shoves the whole gripper sideways instead of only moving one jaw.
class Gripper {
  constructor(o) {
    this.o0 = o; this.x = o.x; this.y = o.y + o.com; this.a = 0; this.o = o.open; this.vx = this.vy = this.va = this.vo = 0;
    this.wm = 1 / o.mass; this.wa = 1 / o.inertia; this.wo = 1 / o.jawInertia; this.com = o.com; this.mass = o.mass;
    this.m = o.jaw.length; this.X = [new Float64Array(this.m), new Float64Array(this.m)]; this.Y = [new Float64Array(this.m), new Float64Array(this.m)];
    this.box = [new Float64Array(4), new Float64Array(4)];                                   // of each jaw: x0, x1, y0, y1
    this.hx = 0; this.hy = 0; this.ox = this.oy = this.oa = this.oo = 0; this.load = 0; this.stamp = 0;
    this.begin(); this.pose();
  }
  begin() { this.stamp++; this.ox = this.x; this.oy = this.y; this.oa = this.a; this.oo = this.o; }
  pose() {
    const J = this.o0.jaw, c = Math.cos(this.a), s = Math.sin(this.a), hx = this.hx = this.x + s * this.com, hy = this.hy = this.y - c * this.com;
    const co = Math.cos(this.o), so = Math.sin(this.o), jx = J[0][0], jy = J[0][1];
    for (let k = 0; k < 2; k++) {
      const sg = k ? 1 : -1, X = this.X[k], Y = this.Y[k], box = this.box[k]; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < this.m; i++) {
        const u = J[i][0] - jx, v = J[i][1] - jy, lx = sg * (jx + u * co + v * so), ly = jy + v * co - u * so;
        const x = X[i] = hx + lx * c - ly * s, y = Y[i] = hy + lx * s + ly * c;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      box[0] = x0; box[1] = x1; box[2] = y0; box[3] = y1;
    }
  }
  wAt(px, py, nx, ny, side) {
    const t = (px - this.x) * ny - (py - this.y) * nx; let W = this.wm + t * t * this.wa;
    if (side) { const k = side > 0 ? 1 : 0, q = (px - this.X[k][0]) * ny - (py - this.Y[k][0]) * nx; W += q * q * this.wo; }
    return W;
  }
  push(px, py, ix, iy, side) {
    if (side) { const k = side > 0 ? 1 : 0, c = this.o0; this.o = clamp(this.o - side * ((px - this.X[k][0]) * iy - (py - this.Y[k][0]) * ix) * this.wo, 0, c.maxOpen); }
    this.a += ((px - this.x) * iy - (py - this.y) * ix) * this.wa;
    this.x += ix * this.wm; this.y += iy * this.wm;
    this.pose();
  }
  // how far the material at (px,py) moved this substep, along (tx,ty)
  moved(px, py, tx, ty, side) {
    const da = this.a - this.oa; let dx = this.x - this.ox - da * (py - this.y), dy = this.y - this.oy + da * (px - this.x);
    if (side) { const k = side > 0 ? 1 : 0, d = -side * (this.o - this.oo); dx -= d * (py - this.Y[k][0]); dy += d * (px - this.X[k][0]); }
    return dx * tx + dy * ty;
  }
  integrate(h, g, drag, spin, spinRef) {      // spinRef: turning rate the swivel drags toward (that of the wire)
    this.begin();
    this.vx *= 1 - drag * h; this.vy = this.vy * (1 - drag * h) + g * h; this.va += (spinRef - this.va) * spin * h;
    this.x += this.vx * h; this.y += this.vy * h; this.a += this.va * h;
    this.o = clamp(this.o + this.vo * h, 0, this.o0.maxOpen); this.pose();
  }
  // Motor: chases a speed with at most `torque`. Returns 0..1, how stalled it is.
  drive(h, want, speed, torque) {
    const v = clamp((want - this.o) * 25, -speed, speed), stall = clamp(Math.abs(v - this.vo) / speed, 0, 1);
    this.vo += clamp(v - this.vo, -torque * this.wo * h, torque * this.wo * h);
    return stall;
  }
  finish(h) { this.vx = (this.x - this.ox) / h; this.vy = (this.y - this.oy) / h; this.va = (this.a - this.oa) / h; this.vo = (this.o - this.oo) / h; }
  // rope end
  attachPoint(R) { R.x[0] = this.hx; R.y[0] = this.hy; }
  attachW(nx, ny) { return this.wAt(this.hx, this.hy, nx, ny, 0); }
  attachPush(ix, iy) { this.push(this.hx, this.hy, ix, iy, 0); }
  // gripper point against something immovable
  hitStatic(px, py, nx, ny, pen, mu, side) {
    const l = pen / this.wAt(px, py, nx, ny, side), tx = -ny, ty = nx;
    const f = clamp(this.moved(px, py, tx, ty, side) / this.wAt(px, py, tx, ty, side), -mu * l, mu * l);
    this.push(px, py, nx * l - tx * f, ny * l - ty * f, side);
    return pen;
  }
  hitCapsule(ax, ay, bx, by, r, mu) {       // jaws' joints against a fixed capsule, and the capsule's end against the jaws' sides
    let hitAny = 0; const jr = this.o0.jawR;
    for (let k = 0; k < 2; k++) for (let i = 0; i < this.m; i++) {
      const X = this.X[k], Y = this.Y[k], ex = bx - ax, ey = by - ay;
      const t = clamp(((X[i] - ax) * ex + (Y[i] - ay) * ey) / (ex * ex + ey * ey), 0, 1);
      let dx = X[i] - ax - ex * t, dy = Y[i] - ay - ey * t, d = Math.hypot(dx, dy);
      if (d < r + jr && d > 1e-6) hitAny = Math.max(hitAny, this.hitStatic(X[i], Y[i], dx / d, dy / d, r + jr - d, mu, k ? 1 : -1));
      if (i + 1 === this.m) continue;
      const fx = X[i + 1] - X[i], fy = Y[i + 1] - Y[i], q = ((ax - X[i]) * fx + (ay - Y[i]) * fy) / (fx * fx + fy * fy);
      if (q <= 0 || q >= 1) continue;
      const qx = X[i] + fx * q, qy = Y[i] + fy * q; dx = qx - ax; dy = qy - ay; d = Math.hypot(dx, dy);
      if (d < r + jr && d > 1e-6) hitAny = Math.max(hitAny, this.hitStatic(qx, qy, dx / d, dy / d, r + jr - d, mu, k ? 1 : -1));
    }
    return hitAny;
  }
  // Jaws are rubber inside (muIn) and bare metal on the back and the very tip (muOut), so they slide down between toys.
  padded(nx, ny, side) { return side * (nx * Math.cos(this.a) + ny * Math.sin(this.a)) < -0.3; }
  // Particle i of S, radius rr, against the jaws and hub. Returns the upward push given to it (mass * length).
  // Static friction needs memory here: later constraints of the same substep nudge jaw and toy apart by a hair, and without a
  // remembered sticking point those hairs add up to a grip that oozes. S.gu/gv hold that point in jaw coordinates, S.gs says
  // when it was last valid. The friction force is still capped at mu * normal; past that the point slides along.
  hitParticle(S, i, rr, muIn, muOut) {
    const jr = this.o0.jawR, reach = rr + jr, ws = S.w[i]; let lift = 0;
    for (let k = -1; k < 2; k++) {
      let px, py, d2 = 1e18, side = 0, R = reach; const qx = S.x[i], qy = S.y[i];
      if (k < 0) { px = this.hx; py = this.hy; R = rr + this.o0.hubR; d2 = (qx - px) * (qx - px) + (qy - py) * (qy - py); }
      else {
        const X = this.X[k], Y = this.Y[k], b = this.box[k], far = R + 1e-6; side = k ? 1 : -1;
        if (qx < b[0] - far || qx > b[1] + far || qy < b[2] - far || qy > b[3] + far) continue;
        for (let j = 0; j + 1 < this.m; j++) {
          const ex = X[j + 1] - X[j], ey = Y[j + 1] - Y[j], t = clamp(((qx - X[j]) * ex + (qy - Y[j]) * ey) / (ex * ex + ey * ey), 0, 1);
          const cx = X[j] + ex * t, cy = Y[j] + ey * t, e2 = (qx - cx) * (qx - cx) + (qy - cy) * (qy - cy);
          if (e2 < d2) { d2 = e2; px = cx; py = cy; }
        }
      }
      if (d2 >= R * R || d2 < 1e-12) continue;
      const d = Math.sqrt(d2), nx = (qx - px) / d, ny = (qy - py) / d;
      const mu = side && this.padded(nx, ny, side) ? muIn : muOut;
      const l = (R - d) / (ws + this.wAt(px, py, nx, ny, side)), tx = -ny, ty = nx;
      const q = i * 2 + k, fresh = k < 0 || S.gs[q] < this.stamp - 1;
      let slip;
      if (fresh) slip = (S.x[i] - S.px[i]) * tx + (S.y[i] - S.py[i]) * ty - this.moved(px, py, tx, ty, side);
      else {
        const t = this.a - side * this.o, c = Math.cos(t), s = Math.sin(t), u = S.gu[q], v = S.gv[q];
        slip = (S.x[i] - this.X[k][0] - u * c + v * s) * tx + (S.y[i] - this.Y[k][0] - u * s - v * c) * ty;
      }
      const lim = mu * l, f = clamp(slip / (ws + this.wAt(px, py, tx, ty, side)), -lim, lim), ix = nx * l - tx * f, iy = ny * l - ty * f;
      S.x[i] += ix * ws; S.y[i] += iy * ws; this.push(px, py, -ix, -iy, side); lift -= iy; this.load += l;
      if (k >= 0) {
        S.gs[q] = this.stamp;
        if (fresh || f === lim || f === -lim) {
          const t = this.a - side * this.o, c = Math.cos(t), s = Math.sin(t), u = S.x[i] - this.X[k][0], v = S.y[i] - this.Y[k][0];
          S.gu[q] = u * c + v * s; S.gv[q] = v * c - u * s;
        }
      }
    }
    return lift;
  }
  // Jaw joints (above all the tips) against the cloth between skin particles.
  hitLoop(B, th, muIn, muOut) {
    let lift = 0;
    for (let k = 0; k < 2; k++) for (let i = 1; i < this.m; i++) {
      const qx = this.X[k][i], qy = this.Y[k][i], side = k ? 1 : -1;
      if (qx < B.x0 - th || qx > B.x1 + th || qy < B.y0 - th || qy > B.y1 + th || !nearestEdge(B, qx, qy, th)) continue;
      const a = hit.e, b = a + 1 === B.n ? 0 : a + 1, t = hit.t, u = 1 - t, nx = hit.nx, ny = hit.ny, tx = -ny, ty = nx;
      const pen = hit.inside ? Math.min(th + hit.d, DEEP) : th - hit.d, wb = B.w[a] * (u * u + t * t);
      const mu = this.padded(-nx, -ny, side) ? muIn : muOut, l = pen / (wb + this.wAt(qx, qy, nx, ny, side));
      const slip = this.moved(qx, qy, tx, ty, side) - (u * (B.x[a] - B.px[a]) + t * (B.x[b] - B.px[b])) * tx - (u * (B.y[a] - B.py[a]) + t * (B.y[b] - B.py[b])) * ty;
      const f = clamp(slip / (wb + this.wAt(qx, qy, tx, ty, side)), -mu * l, mu * l), ix = nx * l - tx * f, iy = ny * l - ty * f;
      B.x[a] -= ix * B.w[a] * u; B.y[a] -= iy * B.w[a] * u; B.x[b] -= ix * B.w[b] * t; B.y[b] -= iy * B.w[b] * t;
      this.push(qx, qy, ix, iy, side); lift += iy; this.load += l;
    }
    return lift;
  }
}

PA.Phys = { clamp, rng, pushStatic, pushPair, pushLoop, nearestEdge, bagVsBag, Rope, Bag, Gripper };
if (typeof module !== 'undefined') module.exports = PA;
})();
