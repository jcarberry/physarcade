// Crane renderer: PA.CraneRender.create(canvas, {hud: true}) -> {draw(sim, view), resize(), toClient(x, y)}
// hud: false leaves out score, time and messages (versus mode writes them in HTML).
//
// Everything but text is rasterized in software into a 320x240 buffer of flat colours. Canvas anti-aliasing blends colours where
// two opaque shapes meet, and an alpha threshold cannot undo that, so filling the pixels here is what makes every edge truly 1-bit.
// The buffer is then scaled up unsmoothed by a whole number of device pixels and crisp text goes on top.
(function () {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const W = 320, HEIGHT = 240;                    // a taller cabinet says so in sim.bounds.height
const FONT = 'ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace';
const WHITE = '#ffffff', DIM = '#8a8a8a', LINE = '#4a4a4a', RED = '#ff0000', GREEN = '#33ff33', GOLD = '#ffc800';
const LUMP_SHADE = 0.85, EDGE_SHADE = 0.5;      // heavy balls and outline, as a fraction of the bag colour
const SMOOTH = 4;                              // Catmull-Rom steps per skin segment
const WHOLE_FILL = 0.85;                       // use whole-pixel scaling if it fills this much of the room, else a fractional scale
const HUD_MIN = 11;                            // css px, text grows on small boards to stay readable
const LOW_TIME = 10;                           // s, time turns red
// Face, in units of the bag's rest inner radius
const EYE_X = 0.36, EYE_Y = -0.28, EYE_RX = 0.12, EYE_RY = 0.19, MOUTH_X = 0.54, MOUTH_Y = 0.17, MOUTH_SAG = 0.37;
const EYE_N = 8, MOUTH_N = 11;                 // points per eye polygon, per mouth curve
const NF = EYE_N * 2 + MOUTH_N;                // feature points per face
const JOY_TIME = 2.2;                         // s of open-mouthed :D after a toy is let go
const FACE_MARGIN = 1.6;                       // px kept between the face and the skin
const MIN_STRETCH = 0.42;                      // the fallback affine map never flattens the face more than this
const MIN_SAG = 2.2;                           // px, a smile never gets flatter than this
const MIN_TALL = 8.5;                          // px, eye centres to bottom of the smile, so they never merge
// Adjustable bags can be tiny, empty or stretched flat. Those (and only those) may switch to a fine face: 1 px strokes, tighter limits.
const TINY = 10.5;                             // px, rest inner radius below which a bag may switch to the fine face
const FINE_TALL = 5, FINE_SAG = 1.6, FINE_MARGIN = 1.3, FINE_ROOM = 8;     // FINE_ROOM: px of room, at most, needed to go back to the bold face
const BIG = 23;                                // px, rest inner radius above which strokes thicken with the face

// ---------- face mapping (pure maths, tested in node) ----------
// Mean value coordinates (Floater 2003) of (x, y) in a closed loop. They reproduce any affine deformation exactly and
// follow local bends of the loop, which is just what a face printed on a bag should do.
function mvcWeights(loop, x, y, out, off) {
  const n = loop.length; out = out || new Float64Array(n); off = off || 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = loop[(i + n - 1) % n], c = loop[i], q = loop[(i + 1) % n];
    const cx = c.x - x, cy = c.y - y, px = p.x - x, py = p.y - y, qx = q.x - x, qy = q.y - y;
    const rc = Math.hypot(cx, cy) || 1e-9;
    const half = (ax, ay, bx, by) => {         // tan(angle / 2) between two spokes
      const cr = ax * by - ay * bx, d = ax * bx + ay * by, l = Math.hypot(ax, ay) * Math.hypot(bx, by);
      return cr / Math.max(1e-9, l + d);
    };
    sum += out[off + i] = (half(px, py, cx, cy) + half(cx, cy, qx, qy)) / rc;
  }
  for (let i = 0; i < n; i++) out[off + i] /= sum;
  return out;
}

function insideDist(loop, x, y) {              // distance to the loop, positive inside
  let best = Infinity, ins = false;
  for (let i = 0, n = loop.length, j = n - 1; i < n; j = i++) {
    const a = loop[j], b = loop[i], ex = b.x - a.x, ey = b.y - a.y, wx = x - a.x, wy = y - a.y;
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-9)));
    const dx = wx - ex * t, dy = wy - ey * t;
    best = Math.min(best, dx * dx + dy * dy);
    if ((a.y > y) !== (b.y > y) && x < a.x + ex * (y - a.y) / ey) ins = !ins;
  }
  return ins ? Math.sqrt(best) : -Math.sqrt(best);
}

function loopLen(p) { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const x = p[i].x - p[j].x, y = p[i].y - p[j].y; s += Math.sqrt(x * x + y * y); } return s; }

// Once per toy: the rest positions of the feature points, their weights, and the constant half of the affine fit.
function makeFace(rest) {
  const n = rest.length;
  let mx = 0, my = 0;
  for (const p of rest) { mx += p.x / n; my += p.y / n; }
  const u = Math.max(4, insideDist(rest, mx, my));
  const pts = new Float64Array(NF * 2), w = new Float64Array(NF * n);
  const rx = Math.max(1.15, EYE_RX * u), ry = Math.max(1.7, EYE_RY * u);
  let k = 0;
  const put = (x, y) => { pts[k * 2] = mx + x; pts[k * 2 + 1] = my + y; k++; };
  for (const s of [-1, 1]) for (let i = 0; i < EYE_N; i++) {      // half-step phase: point i mirrors EYE_N-1-i top to bottom
    const a = (i + 0.5) / EYE_N * Math.PI * 2;
    put(s * EYE_X * u + Math.cos(a) * rx, EYE_Y * u + Math.sin(a) * ry);
  }
  for (let i = 0; i < MOUTH_N; i++) {
    const t = i / (MOUTH_N - 1) * 2 - 1;
    put(t * MOUTH_X * u, (MOUTH_Y + MOUTH_SAG * (1 - t * t)) * u);
  }
  for (let i = 0; i < NF; i++) mvcWeights(rest, pts[i * 2], pts[i * 2 + 1], w, i * n);
  let xx = 0, xy = 0, yy = 0;
  for (const p of rest) { const x = p.x - mx, y = p.y - my; xx += x * x; xy += x * y; yy += y * y; }
  const d = xx * yy - xy * xy || 1e-9;
  return { n, rest, u, len: loopLen(rest), odd: u < TINY, fine: false, pen: Math.max(1, u / BIG), mx, my, pts, w, ixx: yy / d, ixy: -xy / d, iyy: xx / d, eyeArea: Math.PI * rx * ry * 0.9,
    out: new Float64Array(NF * 2), loc: new Float64Array(NF * 2), aff: new Float64Array(NF * 2), m: new Float64Array(6),
    last: new Float64Array(n * 2).fill(NaN), settled: false, blend: 0, shrink: 1, held: 0, seen: 0, up: false, joy: 0 };
}

// Best-fit affine map rest -> skin, as [a, b, c, d, tx, ty] about the rest centre. Clamped so it can neither flip nor collapse.
function fitAffine(f, skin) {
  let sx = 0, sy = 0;
  for (let i = 0; i < f.n; i++) { sx += skin[i].x; sy += skin[i].y; }
  sx /= f.n; sy /= f.n;
  let xx = 0, xy = 0, yx = 0, yy = 0;
  for (let i = 0; i < f.n; i++) {
    const px = f.rest[i].x - f.mx, py = f.rest[i].y - f.my, qx = skin[i].x - sx, qy = skin[i].y - sy;
    xx += qx * px; xy += qx * py; yx += qy * px; yy += qy * py;
  }
  let a = xx * f.ixx + xy * f.ixy, b = xx * f.ixy + xy * f.iyy, c = yx * f.ixx + yy * f.ixy, d = yx * f.ixy + yy * f.iyy;
  const th = Math.atan2(c - b, a + d), co = Math.cos(th), si = Math.sin(th);     // polar split: rotation times symmetric stretch
  const p = co * a + si * c, q = co * b + si * d, r = -si * b + co * d;
  const mid = (p + r) / 2, dev = Math.hypot((p - r) / 2, q);
  if (mid - dev < MIN_STRETCH) {
    const e1 = Math.max(MIN_STRETCH, mid + dev), e2 = MIN_STRETCH, h = Math.atan2(q, (p - r) / 2) / 2, ch = Math.cos(h), sh = Math.sin(h);
    const P = e1 * ch * ch + e2 * sh * sh, Q = (e1 - e2) * ch * sh, R = e1 * sh * sh + e2 * ch * ch;
    a = co * P - si * Q; b = co * Q - si * R; c = si * P + co * Q; d = si * Q + co * R;
  }
  const m = f.m; m[0] = a; m[1] = b; m[2] = c; m[3] = d; m[4] = sx; m[5] = sy;
  return m;
}

const mid = (o, from, count, ax) => { let s = 0; for (let i = 0; i < count; i++) s += o[(from + i) * 2 + ax]; return s / count; };
function polyArea(o, from, count) {
  let s = 0;
  for (let i = 0, j = count - 1; i < count; j = i++) s += o[(from + j) * 2] * o[(from + i) * 2 + 1] - o[(from + i) * 2] * o[(from + j) * 2 + 1];
  return s / 2;
}

// Is the face still a face? Eyes neither flipped nor crushed, and the smile not folded as seen from between the eyes.
function faceOk(f, o) {
  const m = f.m, want = f.eyeArea * Math.max(0.1, m[0] * m[3] - m[1] * m[2]) * 0.3;
  if (polyArea(o, 0, EYE_N) < want || polyArea(o, EYE_N, EYE_N) < want) return false;
  const cx = mid(o, 0, EYE_N * 2, 0), cy = mid(o, 0, EYE_N * 2, 1);
  for (let i = EYE_N * 2; i < NF - 1; i++) {
    const ax = o[i * 2] - cx, ay = o[i * 2 + 1] - cy, bx = o[i * 2 + 2] - cx, by = o[i * 2 + 3] - cy;
    if (ay * bx - ax * by <= 0.02) return false;
  }
  return true;
}
// Every feature point at least `margin` inside the skin? Same answer as insideDist, over a flat copy of the skin: this is the hot loop.
let edge = new Float64Array(5 * 64);           // per skin edge: start x, y, direction x, y, squared length
let flat = new Float64Array(2 * 64);           // the skin's points as x, y, ...
function flatten(skin) {
  const n = skin.length; if (edge.length < n * 5) { edge = new Float64Array(n * 5); flat = new Float64Array(n * 2); }
  for (let i = 0, j = n - 1, e = 0; i < n; j = i++, e += 5) {
    const a = skin[j], b = skin[i], ex = b.x - a.x, ey = b.y - a.y;
    flat[i * 2] = b.x; flat[i * 2 + 1] = b.y;
    edge[e] = a.x; edge[e + 1] = a.y; edge[e + 2] = ex; edge[e + 3] = ey; edge[e + 4] = ex * ex + ey * ey || 1e-9;
  }
}
function faceInside(o, skin, margin) {         // needs flatten(skin) first
  const near = margin * margin * 1.001;
  for (let i = 0, end = skin.length * 5; i < NF; i++) {
    const x = o[i * 2], y = o[i * 2 + 1]; let ins = false;
    for (let e = 0; e < end; e += 5) {
      const ex = edge[e + 2], ey = edge[e + 3], l2 = edge[e + 4], wx = x - edge[e], wy = y - edge[e + 1], cross = wx * ey - wy * ex;
      if ((wy < 0) !== (wy < ey) && wx < ex * wy / ey) ins = !ins;
      if (cross * cross > near * l2) continue;                                 // not even near the endless line through this edge
      let t = (wx * ex + wy * ey) / l2; t = t > 0 ? t < 1 ? t : 1 : 0;
      const dx = wx - ex * t, dy = wy - ey * t;
      if (Math.sqrt(dx * dx + dy * dy) < margin) return false;
    }
    if (!ins) return false;
  }
  return true;
}

// Keep a badly flattened face readable: stretch it along its own up-down line, and keep some curve in the smile.
function legible(o, minSag, minTall) {
  const M = EYE_N * 2, E = NF - 1, C = M + (MOUTH_N >> 1);
  const ex = mid(o, 0, M, 0), ey = mid(o, 0, M, 1);
  const ax = o[E * 2] - o[M * 2], ay = o[E * 2 + 1] - o[M * 2 + 1], al = Math.hypot(ax, ay) || 1;
  const nx = -ay / al, ny = ax / al;                                          // down, as the face sees it
  const sag = (o[C * 2] - (o[M * 2] + o[E * 2]) / 2) * nx + (o[C * 2 + 1] - (o[M * 2 + 1] + o[E * 2 + 1]) / 2) * ny;
  if (sag < minSag) for (let i = M; i < NF; i++) {
    const t = (i - M) / (MOUTH_N - 1) * 2 - 1, k = (minSag - sag) * (1 - t * t);
    o[i * 2] += nx * k; o[i * 2 + 1] += ny * k;
  }
  const tall = (o[C * 2] - ex) * nx + (o[C * 2 + 1] - ey) * ny;
  if (tall < minTall && tall > 0.1) {
    const k = Math.min(3, minTall / tall) - 1, cx = (ex + o[C * 2]) / 2, cy = (ey + o[C * 2 + 1]) / 2;
    for (let i = 0; i < NF; i++) {
      const h = ((o[i * 2] - cx) * nx + (o[i * 2 + 1] - cy) * ny) * k;
      o[i * 2] += nx * h; o[i * 2 + 1] += ny * h;
    }
  }
}

// Feature points on the deformed skin -> f.out. Local (mean value) map where it behaves, sliding to the affine fit where it does
// not, then shrinking about the bag's middle as a last resort. Fallbacks set in at once and ease out, so the face never flickers.
function mapFace(f, skin, dt) {
  if (!moved(f, skin) && f.settled) return f.out;                              // a bag at rest: same skin, same face
  const o = fitFace(f, skin, dt);
  f.settled = !f.fine && f.blend === 0 && f.shrink === 1;                      // nothing left to ease out
  return o;
}
function moved(f, skin) {                      // since the last call
  const p = f.last; let any = false;
  for (let i = 0; i < f.n; i++) { const q = skin[i]; if (p[i * 2] !== q.x || p[i * 2 + 1] !== q.y) { p[i * 2] = q.x; p[i * 2 + 1] = q.y; any = true; } }
  return any;
}
function fitFace(f, skin, dt) {
  const o = placeFace(f, skin, dt);
  if (!f.odd) return o;
  if (!f.fine && f.shrink < 0.8) f.fine = true;                                // no room for bold strokes: start again with fine ones
  else if (f.fine && f.shrink === 1 && insideDist(skin, mid(o, 0, NF, 0), mid(o, 0, NF, 1)) > Math.min(FINE_ROOM, f.u * 0.75)) f.fine = false;
  else return o;
  f.shrink = 1;
  return placeFace(f, skin, dt);
}
function placeFace(f, skin, dt) {
  const margin = f.fine ? FINE_MARGIN : FACE_MARGIN;
  const n = f.n, { loc, aff, out, pts, w } = f, m = fitAffine(f, skin);
  flatten(skin);
  for (let i = 0; i < NF; i++) {
    let x = 0, y = 0;
    for (let j = 0, o = i * n; j < n; j++) { const k = w[o + j]; x += k * flat[j * 2]; y += k * flat[j * 2 + 1]; }
    loc[i * 2] = x; loc[i * 2 + 1] = y;
    const px = pts[i * 2] - f.mx, py = pts[i * 2 + 1] - f.my;
    aff[i * 2] = m[0] * px + m[1] * py + m[4]; aff[i * 2 + 1] = m[2] * px + m[3] * py + m[5];
  }
  const ease = (dt || 0) * 2;
  let b = Math.max(0, f.blend - ease), s = Math.min(1, f.shrink + ease);
  const mix = () => { for (let i = 0; i < NF * 2; i++) out[i] = loc[i] + (aff[i] - loc[i]) * b; };
  for (;; b = Math.min(1, b + 0.125)) {
    mix();
    if (b >= 1 || faceOk(f, out)) break;
  }
  if (f.fine) legible(out, FINE_SAG, FINE_TALL); else legible(out, MIN_SAG, f.u < TINY ? Math.min(MIN_TALL, f.u) : MIN_TALL);
  if (s < 1 || !faceInside(out, skin, margin)) {
    let cx = mid(out, 0, NF, 0), cy = mid(out, 0, NF, 1), best = insideDist(skin, cx, cy);
    for (let i = 0; i < n; i += 2) {                                           // roomiest of a few spots across the bag
      const q = skin[(i + (n >> 1)) % n];
      for (let t = 0.3; t < 0.6; t += 0.1) {
        const x = skin[i].x + (q.x - skin[i].x) * t, y = skin[i].y + (q.y - skin[i].y) * t, d = insideDist(skin, x, y);
        if (d > best + 2) { best = d; cx = x; cy = y; }
      }
    }
    const ox = mid(out, 0, NF, 0), oy = mid(out, 0, NF, 1);
    let xx = 0, xy = 0, yy = 0;                                                // the bag's thin direction (tx, ty) gives way first
    for (const q of skin) { const x = q.x - m[4], y = q.y - m[5]; xx += x * x; xy += x * y; yy += y * y; }
    const h = Math.atan2(2 * xy, xx - yy) / 2, tx = -Math.sin(h), ty = Math.cos(h);
    loc.set(out);                                                             // loc is scratch from here on
    for (;; s -= 0.08) {
      const g = Math.min(1, (1 - s) * 4);                                      // slide to the roomy spot while shrinking
      for (let i = 0; i < NF; i++) {
        const x = loc[i * 2] - ox, y = loc[i * 2 + 1] - oy, l = 0.45 + 0.55 * s, e = (x * tx + y * ty) * (s - l);
        out[i * 2] = ox + (cx - ox) * g + x * l + tx * e; out[i * 2 + 1] = oy + (cy - oy) * g + y * l + ty * e;
      }
      if (s < 0.2 || faceInside(out, skin, s > 0.6 ? margin : 0.8)) break;
    }
  }
  f.blend = b; f.shrink = s;
  return out;
}

// ---------- 1-bit rasterizer ----------
const cols = new Map();                        // css colour -> packed pixel (little-endian ABGR), one entry per shade
function pack(css, k) {
  const key = k === undefined ? css : css + k;
  let v = cols.get(key);
  if (v === undefined) {
    let h = /^#[0-9a-f]{3,8}$/i.test(css) ? css.slice(1) : 'ffffff';
    if (h.length < 6) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const c = i => Math.round(parseInt(h.substr(i, 2), 16) * (k === undefined ? 1 : k));
    v = (255 << 24 | c(4) << 16 | c(2) << 8 | c(0)) >>> 0;
    cols.set(key, v);
  }
  return v;
}

function Raster(px, H) {
  const mask = new Uint16Array(W * H);         // which toy owns each pixel, for clipping lumps and tracing outlines
  const CROSS = 32, xs = new Float64Array(H * CROSS), dir = new Int8Array(H * CROSS), hits = new Uint8Array(H);   // edge crossings per pixel row
  const from = new Int16Array(H), to = new Int16Array(H); let first = 0, last = -1;   // the last toy's pixels per row, where they are one unbroken span
  const R = {
    px, mask,
    clear() { px.fill(0xff000000); mask.fill(0); },
    dot(x, y, c) { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < W && y < H) px[y * W + x] = c; },
    rect(x, y, w, h, c) {
      const x0 = Math.max(0, Math.round(x)), x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
      for (let j = Math.max(0, Math.round(y)); j < y1; j++) if (x1 > x0) px.fill(c, j * W + x0, j * W + x1);
    },
    // Filled polygon from flat [x, y, ...], non-zero winding so a self-crossing skin leaves no holes. id also stamps the mask.
    poly(p, count, c, id) {
      let lo = H, hi = -1;
      for (let i = 0, j = count - 1; i < count; j = i++) {                     // each edge visits only the rows it crosses
        const ax = p[j * 2], ay = p[j * 2 + 1], dx = p[i * 2] - ax, by = p[i * 2 + 1], s = by > ay ? 1 : -1;
        const top = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5)), end = Math.max(ay, by);
        for (let y = top; y < H && y + 0.5 < end; y++) {
          if (y < lo) lo = y; if (y > hi) hi = y;
          const x = ax + dx * (y + 0.5 - ay) / (by - ay), r = y * CROSS;
          if (hits[y] >= CROSS) continue;
          let q = r + hits[y]++;
          while (q > r && xs[q - 1] > x) { xs[q] = xs[q - 1]; dir[q] = dir[q - 1]; q--; }
          xs[q] = x; dir[q] = s;
        }
      }
      for (let y = lo; y <= hi; y++) {
        const r = y * CROSS, k = r + hits[y]; hits[y] = 0;
        let start = -1, stop = -1, split = false;
        for (let i = r, wn = 0; i < k - 1; i++) {
          wn += dir[i];
          if (!wn) continue;
          const a = y * W + Math.max(0, Math.ceil(xs[i] - 0.5)), b = y * W + Math.min(W, Math.ceil(xs[i + 1] - 0.5));
          if (b <= a) continue;
          for (let q = a; q < b; q++) px[q] = c;                               // spans are short: a loop beats fill()
          if (id) for (let q = a; q < b; q++) mask[q] = id;
          if (start < 0) start = a; else if (a > stop) split = true;
          stop = b;
        }
        if (id) { from[y] = split || start < 0 ? 0 : start - y * W; to[y] = split || start < 0 ? 0 : stop - y * W; }
      }
      if (id) { first = lo; last = hi; }
    },
    // Round-ended stroke from a to b with half-widths ra, rb. A half-width of 0.71+ never leaves gaps. only = paint inside that toy (-1: any toy).
    line(ax, ay, bx, by, ra, rb, c, only) {
      const r = Math.max(ra, rb), ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1e-9;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r)), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx) + r));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r)), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by) + r));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        if (px[i] === c || only && (only < 0 ? !mask[i] : mask[i] !== only)) continue;
        const wx = x + 0.5 - ax, wy = y + 0.5 - ay, along = wx * ex + wy * ey, t = along <= 0 ? 0 : along >= l2 ? 1 : along / l2;
        const dx = wx - ex * t, dy = wy - ey * t, h = ra + (rb - ra) * t;
        if (dx * dx + dy * dy <= h * h) px[i] = c;
      }
    },
    disc(x, y, r, c, only) {
      const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(W - 1, Math.floor(x + r)), y1 = Math.min(H - 1, Math.floor(y + r)), r2 = r * r;
      for (let j = Math.max(0, Math.floor(y - r)); j <= y1; j++) {
        const dy = j + 0.5 - y, d2 = r2 - dy * dy;
        for (let i = x0, q = j * W + x0; i <= x1; i++, q++) { const dx = i + 0.5 - x; if (dx * dx <= d2 && (!only || mask[q] === only)) px[q] = c; }
      }
    },
    thin(ax, ay, bx, by, c, only) {            // exactly 1 px wide (Bresenham)
      let x = Math.floor(ax), y = Math.floor(ay); const X = Math.floor(bx), Y = Math.floor(by);
      const dx = Math.abs(X - x), dy = -Math.abs(Y - y), sx = x < X ? 1 : -1, sy = y < Y ? 1 : -1;
      if (dx - dy > 4000) return;
      for (let e = dx + dy; ;) {
        if (!only || mask[y * W + x] === only) R.dot(x, y, c);
        if (x === X && y === Y) return;
        const e2 = 2 * e;
        if (e2 >= dy) { e += dy; x += sx; }
        if (e2 <= dx) { e += dx; y += sy; }
      }
    },
    // Trace toy id from its own pixels: a 1 px inner outline, plus a 1 px black gap outside so touching bags stay apart.
    // Call it right after poly() filled that toy: pixels surrounded by the toy are skipped a whole run at a time.
    outline(id, edge, x0, y0, x1, y1) {
      x0 = Math.max(1, x0 | 0); y0 = Math.max(1, y0 | 0); x1 = Math.min(W - 2, x1 | 0); y1 = Math.min(H - 2, y1 | 0);
      for (let y = y0; y <= y1; y++) {
        let skip = -1, end = -1;                                               // the run whose four neighbours are all this toy
        if (y > first && y < last) { skip = Math.max(x0, from[y] + 1, from[y - 1], from[y + 1]); end = Math.min(to[y] - 1, to[y - 1], to[y + 1]); }
        for (let x = x0; x <= x1; x++) {
          if (x === skip && end > x) { x = end; if (x > x1) break; }
          const i = y * W + x, near = (mask[i - 1] === id) + (mask[i + 1] === id) + (mask[i - W] === id) + (mask[i + W] === id);
          if (mask[i] === id) { if (near < 4) px[i] = edge; } else if (near) px[i] = 0xff000000;
        }
      }
    }
  };
  return R;
}

// ---------- scene ----------
function Scene(px, H = HEIGHT) {
  const R = Raster(px, H), faces = new WeakMap(), loop = new Float64Array(2048), tmp = new Float64Array(64);
  const white = pack(WHITE), dim = pack(DIM), line = pack(LINE), black = pack('#000000');

  // Catmull-Rom through {x, y} points into the shared flat buffer; returns the point count
  function smooth(p, closed) {
    const n = p.length, segs = closed ? n : n - 1; let k = 0;
    for (let i = 0; i < segs && k < 1000; i++) {
      const a = p[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = p[i], c = p[(i + 1) % n], d = p[closed ? (i + 2) % n : Math.min(n - 1, i + 2)];
      for (const [wa, wb, wc, wd] of CURVE) {
        loop[k * 2] = a.x * wa + b.x * wb + c.x * wc + d.x * wd;
        loop[k * 2 + 1] = a.y * wa + b.y * wb + c.y * wc + d.y * wd; k++;
      }
    }
    if (!closed) { loop[k * 2] = p[n - 1].x; loop[k * 2 + 1] = p[n - 1].y; k++; }
    return k;
  }

  function cabinet(b) {
    const top = b.railY - 3;
    R.rect(b.left, top, b.right - b.left, 1, white);                           // rail: two thin lines the wheels run on
    R.rect(b.left, b.railY, b.right - b.left, 1, white);
    // chute: down arrow on its back wall
    const cx = Math.round((b.left + b.chuteRight) / 2), ay = Math.round((b.chuteTop + b.floor) / 2);
    R.rect(cx - 1, ay - 8, 3, 9, dim);
    for (let i = 0; i < 6; i++) R.rect(cx - 5 + i, ay + 1 + i, 11 - i * 2, 1, dim);
  }
  function shell(b) {                                                          // after the toys, so their black gap cannot nibble it
    R.rect(b.left - 2, b.railY - 3, 2, H, white); R.rect(b.right, b.railY - 3, 2, H, white);   // glass sides
    R.rect(b.chuteRight, b.floor, b.right - b.chuteRight, 2, white);
    R.rect(b.chuteRight - 1, b.chuteTop, 3, b.floor - b.chuteTop, white);
    R.rect(b.chuteRight - 1, b.floor, 2, H - b.floor, white);
  }

  function trolley(sim) {
    const x = Math.round(sim.trolley.x), y = sim.bounds.railY;
    let len = 0;
    for (let i = 1; i < sim.wire.length; i++) len += Math.hypot(sim.wire[i].x - sim.wire[i - 1].x, sim.wire[i].y - sim.wire[i - 1].y);
    for (const wx of [x - 7, x + 7]) {                                         // solid wheels, a hole in each shows the turning
      const a = sim.trolley.x / 2.6;
      R.disc(wx + 0.5, y - 2.5, 3.7, black); R.disc(wx + 0.5, y - 2.5, 2.6, white);
      R.dot(wx + 0.5 + Math.cos(a) * 1.3, y - 2.5 + Math.sin(a) * 1.3, black);
    }
    R.rect(x - 3, y - 2, 7, 2, black); R.rect(x - 10, y, 21, 1, black); R.rect(x - 10, y + 1, 21, 3, white);
    R.disc(x + 0.5, y + 5.5, 4.4, white);  // winch drum turns as wire pays out
    const c = Math.cos(len / 5) * 2.4, s = Math.sin(len / 5) * 2.4;
    R.line(x + 0.5 - c, y + 5.5 - s, x + 0.5 + c, y + 5.5 + s, 0.72, 0.72, black);
  }

  function wire(sim) {
    const k = smooth(sim.wire, false);
    for (let i = 1; i < k; i++) R.thin(loop[i * 2 - 2], loop[i * 2 - 1], loop[i * 2], loop[i * 2 + 1], white);
  }

  function claw(sim) {
    const c = sim.claw, co = Math.cos(c.angle || 0), si = Math.sin(c.angle || 0);
    const shape = (pts, col) => {
      for (let i = 0; i < pts.length; i += 2) { tmp[i] = c.x + pts[i] * co - pts[i + 1] * si; tmp[i + 1] = c.y + pts[i] * si + pts[i + 1] * co; }
      R.poly(tmp, pts.length / 2, col);
    };
    shape(HUB_OUT, black);
    for (const pass of [0, 1]) for (const p of c.prongs) {                     // black halo first, so prongs read over a bright bag
      const k = smooth(p, false), col = pass ? white : black, g = pass ? 0 : 0.8;
      for (let i = 1; i < k; i++) {
        const r0 = 2 - 0.9 * (i - 1) / k, r1 = 2 - 0.9 * i / k;
        R.line(loop[i * 2 - 2], loop[i * 2 - 1], loop[i * 2], loop[i * 2 + 1], r0 + g, r1 + g, col, pass ? 0 : -1);
      }
    }
    shape(HUB, white); shape(HUB_IN, black);
    // little piston in the window: rises as the claw closes
    const s = -1.5 + 3 * (c.open === undefined ? 1 : c.open);
    R.line(c.x - 2 * co - s * si, c.y - 2 * si + s * co, c.x + 2 * co - s * si, c.y + 2 * si + s * co, 0.8, 0.8, white);
  }

  function toy(t, id, view) {
    const k = smooth(t.skin, true);
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let i = 0; i < k; i++) {
      const x = loop[i * 2], y = loop[i * 2 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    R.poly(loop, k, pack(t.color), id);
    const shade = pack(t.color, LUMP_SHADE);
    for (const l of t.lumps) R.disc(l.x, l.y, Math.max(l.r - 0.9, Math.min(l.r, 1.6)), shade, id);   // the gap keeps touching beans apart
    R.outline(id, pack(t.color, EDGE_SHADE), x0 - 2, y0 - 2, x1 + 2, y1 + 2);

    let f = faces.get(t);
    if (!f || f.rest !== t.restSkin) {                                         // new toy, or its recipe changed: keep the mood
      const old = f; faces.set(t, f = makeFace(t.restSkin));
      if (old) { f.held = old.held; f.up = old.up; f.joy = old.joy; }
    }
    f.odd = f.u < TINY || t.lumps.length < 3 || loopLen(t.skin) > f.len * 1.2;  // tiny, floppy, or cloth stretched beyond a normal bag
    if (!f.odd) f.fine = false;
    const dt = Math.min(0.1, view.dt || 0), o = mapFace(f, t.skin, dt);
    f.held += ((t.held ? 1 : 0) - f.held) * Math.min(1, dt * 12);
    // mood: :) at rest, :o while held, :D for a while after being dropped
    if (t.held) f.joy = 0; else if (f.up) f.joy = JOY_TIME; else f.joy = Math.max(0, f.joy - dt);
    f.up = !!t.held;
    // blink now and then, each toy on its own clock; a held toy is too excited to blink
    const clock = ((view.t || 0) + (t.id || 0) * 1.37) % (3.1 + (t.id || 0) % 5 * 0.7);
    const lid = clock > 0 && clock < 0.13 && f.held < 0.5 ? 0.1 : 1, wide = f.u < TINY ? 1 : 1 + 0.3 * f.held;   // no room to widen on a tiny bag
    for (const e of [0, EYE_N]) {
      const cx = mid(o, e, EYE_N, 0), cy = mid(o, e, EYE_N, 1); let far = 0, fx = 0, fy = 0;
      for (let i = 0; i < EYE_N; i++) {
        const a = (e + i) * 2, b = (e + EYE_N - 1 - i) * 2;                    // top-bottom mirror pair
        const mx = (o[a] + o[b]) / 2, my = (o[a + 1] + o[b + 1]) / 2;
        const x = (mx + (o[a] - mx) * lid - cx) * wide, y = (my + (o[a + 1] - my) * lid - cy) * wide;
        tmp[i * 2] = cx + x; tmp[i * 2 + 1] = cy + y;
        const d = x * x + y * y; if (d > far) { far = d; fx = x; fy = y; }
      }
      if (f.u < TINY || f.fine) {                                              // so few pixels that the stroke must run dead along the eye, not to a corner
        const vx = (tmp[2] + tmp[4]) / 2 - cx, vy = (tmp[3] + tmp[5]) / 2 - cy, hx = (tmp[0] + tmp[14]) / 2 - cx, hy = (tmp[1] + tmp[15]) / 2 - cy;
        const up = vx * vx + vy * vy >= hx * hx + hy * hy; fx = up ? vx : hx; fy = up ? vy : hy; far = fx * fx + fy * fy;
      }
      if (f.fine) { const h = Math.min(0.7, 0.8 / Math.sqrt(far || 1)); R.thin(cx - fx * h, cy - fy * h, cx + fx * h, cy + fy * h, black, id); continue; }
      if (Math.abs(polyArea(tmp, 0, EYE_N)) > 3.6 * Math.sqrt(far)) R.poly(tmp, EYE_N, black);   // slits are cleaner as a plain stroke
      const h = Math.max(0, 1 - 0.9 / Math.sqrt(far || 1));                    // spine along the long axis: never thinner than ~2 px
      R.line(cx - fx * h, cy - fy * h, cx + fx * h, cy + fy * h, f.pen, f.pen, black, id);
    }
    // every mouth is built from the deformed smile points, so all three stretch with the bag
    const M = EYE_N * 2, E = NF - 1, C = M + (MOUTH_N >> 1), pen = 0.85 * f.pen, thin = f.fine || t.held && f.u < TINY, least = thin ? 1.5 : 2.7;
    const stroke = (ax, ay, bx, by, r) => { if (thin) R.thin(ax, ay, bx, by, black, id); else R.line(ax, ay, bx, by, r, r, black, id); };
    if (t.held) {
      const ax = (o[E * 2] - o[M * 2]) / 2, ay = (o[E * 2 + 1] - o[M * 2 + 1]) / 2, tx = o[M * 2] + ax, ty = o[M * 2 + 1] + ay;
      const bx = o[C * 2] - tx, by = o[C * 2 + 1] - ty, cx = tx + bx * 0.6, cy = ty + by * 0.6;
      const ka = Math.max(0.4, least / (Math.hypot(ax, ay) || 1)), kb = Math.max(0.58, least / (Math.hypot(bx, by) || 1));   // a ring with a visible hole: a filled dot reads as a third eye
      for (let i = 0; i < 12; i++) {
        const a = (i + (thin ? 0.5 : 0)) / 6 * Math.PI, u = Math.cos(a) * ka, v = Math.sin(a) * kb;
        tmp[i * 2] = cx + ax * u + bx * v; tmp[i * 2 + 1] = cy + ay * u + by * v;
      }
      for (let i = 0; i < 12; i++) { const j = (i + 1) % 12; stroke(tmp[i * 2], tmp[i * 2 + 1], tmp[j * 2], tmp[j * 2 + 1], 0.8 * f.pen); }
    } else {
      if (f.joy > 0) {
        for (let i = 0; i < MOUTH_N * 2; i++) tmp[i] = o[M * 2 + i];
        R.poly(tmp, MOUTH_N, black, id);
        stroke(o[M * 2], o[M * 2 + 1], o[E * 2], o[E * 2 + 1], pen);
      }
      for (let i = M + 1; i < NF; i++) stroke(o[i * 2 - 2], o[i * 2 - 1], o[i * 2], o[i * 2 + 1], pen);
    }
  }

  return {
    draw(sim, view) {
      R.clear();
      const b = sim.bounds;
      cabinet(b);
      if (view.fx) view.fx.back(R, sim);
      let id = 0;
      for (const t of sim.toys) if (!t.held) toy(t, ++id, view);
      for (const t of sim.toys) if (t.held) toy(t, ++id, view);
      shell(b);
      wire(sim); trolley(sim); claw(sim);
      if (view.fx) view.fx.front(R, sim);
    }
  };
}
const CURVE = Array.from({ length: SMOOTH }, (_, s) => {   // Catmull-Rom weights of the four points around each step
  const t = s / SMOOTH, t2 = t * t, t3 = t2 * t;
  return [-t3 / 2 + t2 - t / 2, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + t / 2, (t3 - t2) / 2];
});
const HUB_OUT = [-4, -7, 4, -7, 8, -2, 8, 5, -8, 5, -8, -2], HUB = [-3, -6, 3, -6, 7, -2, 7, 4, -7, 4, -7, -2], HUB_IN = [-3, -3, 3, -3, 4, -1, 4, 3, -4, 3, -4, -1];

// ---------- canvas, scaling, text ----------
function create(canvas, opts) {
  const showHud = !opts || opts.hud !== false;
  const ctx = canvas.getContext('2d');
  const gfx = document.createElement('canvas'), g = gfx.getContext('2d');
  let H = 0, im, scene;
  function setHeight(h) {
    H = h; gfx.width = W; gfx.height = H;
    im = g.createImageData(W, H); scene = Scene(new Uint32Array(im.data.buffer), H);
  }
  setHeight(HEIGHT);
  let dpr = 1, k = 1, lastScore = null, zoom = 1, fontSize = 0; const floats = [], widths = new Map();   // text width by font size and text

  // Whole device pixels per logical pixel when that nearly fills the room, else fractional (still unsmoothed). Fits the parent box (or the window if the parent has no height).
  function resize() {
    dpr = window.devicePixelRatio || 1;
    const p = canvas.parentElement || document.body, cs = getComputedStyle(p), num = v => parseFloat(v) || 0;
    canvas.style.width = canvas.style.height = '0px';                          // so our own size cannot prop the parent open
    let w = p.clientWidth - num(cs.paddingLeft) - num(cs.paddingRight), h = p.clientHeight - num(cs.paddingTop) - num(cs.paddingBottom);
    if (w < 40) w = window.innerWidth;
    if (h < 40) h = window.innerHeight - Math.max(0, p.getBoundingClientRect().top);
    k = Math.min(w * dpr / W, h * dpr / H);
    const whole = Math.floor(k + 1e-6);
    if (H === HEIGHT && whole >= k * WHOLE_FILL) k = whole;                     // a tall cabinet is there to fill the screen, so it does
    canvas.width = Math.max(1, Math.floor(W * k + 1e-6)); canvas.height = Math.max(1, Math.floor(H * k + 1e-6));
    k = canvas.width / W;
    zoom = Math.min(1.35, Math.max(1, HUD_MIN * dpr / (9 * k)));
    fontSize = 0; widths.clear();                                              // a resized canvas forgets its font
    canvas.style.width = canvas.width / dpr + 'px'; canvas.style.height = canvas.height / dpr + 'px';
    canvas.style.margin = 'auto';                                              // whole-pixel scaling leaves spare room: centre it
    canvas.style.imageRendering = 'pixelated';
  }

  function setFont(size) { if (size !== fontSize) { fontSize = size; ctx.font = size * zoom + 'px ' + FONT; } }
  function width(s, size) {
    const key = size + ' ' + s; let w = widths.get(key);
    if (w === undefined) { if (widths.size > 500) widths.clear(); setFont(size); widths.set(key, w = ctx.measureText(s).width); }
    return w;
  }
  function text(s, x, y, size, col, align) {
    setFont(size); ctx.textAlign = align || 'left'; ctx.fillStyle = col; ctx.fillText(s, x, y);
  }
  function hud(sim, v) {
    const b = sim.bounds, y = Math.max(9, Math.min(12, b.railY - 9)), sec = Math.max(0, Math.ceil(v.time || 0));
    const pair = (label, val, x, align, col) => {                              // dim label, bright number
      const a = width(label + ' ', 9), c = width(val, 9);
      const x0 = align === 'right' ? x - a - c : align === 'center' ? x - (a + c) / 2 : x;
      text(label, x0, y, 9, DIM); text(val, x0 + a, y, 9, col);
    };
    pair('Score', String(v.score || 0), b.left, 'left', WHITE);
    pair('Time', String(sec), W / 2, 'center', sec <= LOW_TIME && v.state !== 'ready' ? RED : WHITE);
    pair('Best', String(v.best || 0), b.right, 'right', WHITE);
    let msg = String(v.message || (v.state === 'over' ? 'Time up! Press R' : v.state === 'ready' ? 'Move to start' : '')), big = '';
    if (v.state === 'ready') big = 'Crane';
    else if (v.state === 'over') { const i = msg.indexOf('! '); if (i > 0) { big = msg.slice(0, i); msg = msg.slice(i + 2); } }   // headline, then the rest
    const lines = msg ? msg.split('\n') : [];
    if (!big && !lines.length) return;
    const h = (big ? 20 : 4) * zoom + lines.length * 12 * zoom, top = b.railY + 24, cx = (b.left + b.right) / 2;
    let w = 60; for (const s of lines) w = Math.max(w, width(s, 9));
    ctx.fillStyle = '#000'; ctx.fillRect(Math.round(cx - w / 2 - 8), top, Math.round(w + 16), h + 6);
    if (big) text(big, cx, top + 16 * zoom, 15, WHITE, 'center');
    lines.forEach((s, i) => text(s, cx, top + ((big ? 31 : 13) + i * 12) * zoom, 9, big ? DIM : WHITE, 'center'));
  }

  function draw(sim, view) {
    const v = view || {};
    const tall = sim.bounds.height || HEIGHT;
    if (tall !== H) { setHeight(tall); resize(); } else if ((window.devicePixelRatio || 1) !== dpr) resize();
    scene.draw(sim, v);
    const amp = v.shake || 0, sx = Math.round((Math.random() - 0.5) * 2 * amp), sy = Math.round((Math.random() - 0.5) * 2 * amp);
    if (k === 1 && !sx && !sy) ctx.putImageData(im, 0, 0);                     // small board at 1:1: straight to the screen
    else {
      g.putImageData(im, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (sx || sy) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height); }   // else the image covers it all
      ctx.imageSmoothingEnabled = k < 1;                                         // shrinking unsmoothed would drop whole columns, wire and all
      ctx.drawImage(gfx, Math.round(sx * k), Math.round(sy * k), canvas.width, canvas.height);
    }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // a rise in score floats up out of the chute
    const s = v.score || 0, b = sim.bounds;
    if (lastScore !== null && s > lastScore) floats.push({ s: '+' + (s - lastScore), age: 0 });
    lastScore = s;
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i]; f.age += Math.min(0.1, v.dt || 0);
      if (f.age > 1) { floats.splice(i, 1); continue; }
      text(f.s, (b.left + b.chuteRight) / 2, b.chuteTop - 4 - f.age * 24, 11, f.age > 0.8 && Math.sin(f.age * 60) > 0 ? '#000' : GREEN, 'center');
    }
    if (showHud) hud(sim, v);
  }
  // logical px -> css px in the page
  function toClient(x, y) { const r = canvas.getBoundingClientRect(); return { x: r.left + x * r.width / W, y: r.top + y * r.height / H }; }

  resize();
  return { draw, resize, toClient, get scale() { return k; } };
}

PA.CraneRender = { create, W, H: HEIGHT, Scene, face: { mvcWeights, makeFace, mapFace, insideDist, faceOk, NF, EYE_N, MOUTH_N } };
if (typeof module !== 'undefined') module.exports = PA;
})();
