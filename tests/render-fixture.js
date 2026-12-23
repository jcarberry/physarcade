// Hand-made toy shapes and a fake sim for looking at the renderer without the physics.
(function () {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};
const N = 28;
const rot = a => p => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
const SHAPES = {
  rest: p => p,
  flat: p => ({ x: p.x * 1.65, y: p.y * 0.45 }),
  tall: p => ({ x: p.x * 0.6, y: p.y * 1.6 }),
  pinched: (p, r) => ({ x: p.x * (0.35 + 0.75 * Math.min(1, (p.y / r) ** 2 * 1.6)), y: p.y * 1.4 }),
  waist: (p, r) => ({ x: p.x * 1.4, y: p.y * (0.4 + 0.75 * Math.min(1, (p.x / r) ** 2 * 1.6)) }),
  rot90: rot(Math.PI / 2),
  rot180: rot(Math.PI),
  shear: p => ({ x: p.x + p.y * 0.7, y: p.y * 0.85 }),
  bend: (p, r) => { const a = p.x / r * 1.0, R = r * 1.25 - p.y * 0.75; return { x: Math.sin(a) * R, y: r * 0.9 - Math.cos(a) * R }; },
  sag: (p, r) => ({ x: p.x * (1 + 0.45 * p.y / r), y: Math.min(p.y * 1.05, r * 0.62) }),
  lumpy: (p, r) => { const a = Math.atan2(p.y, p.x), k = 1 + 0.17 * Math.cos(3 * a + 0.6) + 0.06 * Math.sin(5 * a); return { x: p.x * k, y: p.y * k }; },
  crushed: p => ({ x: p.x * 1.9, y: p.y * 0.22 })
};
const COLORS = ['#ff4d4d', '#ffd23f', '#3fd0ff', '#5fe06a', '#ff8ad8', '#ff9a3c', '#a98bff'];
let id = 0;
function toy(shape, x, y, r, color, held) {
  const f = SHAPES[shape], restSkin = [], L = [[-0.42, 0.3, 0.36], [0.42, 0.34, 0.34], [0.02, -0.42, 0.3]];
  for (let i = 0; i < N; i++) { const a = i / N * Math.PI * 2; restSkin.push({ x: Math.cos(a) * r, y: Math.sin(a) * r }); }
  const put = p => { const q = f(p, r); return { x: q.x + x, y: q.y + y }; };
  return { id: ++id, kind: shape, color: color || COLORS[id % COLORS.length], skin: restSkin.map(put), restSkin, x, y, angle: 0, mass: 1, held: !!held, squash: 0,
    lumps: L.map(([a, b, s]) => ({ ...put({ x: a * r, y: b * r }), r: s * r, m: 1 })) };
}
function sim(toys, opt) {
  const o = Object.assign({ tx: 190, cx: 206, cy: 96, open: 0.2, slack: 0 }, opt);
  const wire = []; for (let i = 0; i <= 14; i++) { const t = i / 14, s = Math.sin(t * Math.PI); wire.push({ x: o.tx + (o.cx - o.tx) * t + s * o.slack, y: 26 + (o.cy - 32) * t + s * o.slack * 0.3 }); }
  const an = Math.atan2(o.tx - o.cx, o.cy - 26) * (o.slack ? 0.3 : 1);
  const prong = s => [[6, 3], [13 + 5 * o.open, 8], [16 + 9 * o.open, 17], [12 + 12 * o.open, 26], [5 + 14 * o.open, 32]].map(([a, b]) => { const p = rot(an)({ x: a * s, y: b }); return { x: o.cx + p.x, y: o.cy + p.y }; });
  return { bounds: { left: 14, right: 306, floor: 226, railY: 22, chuteLeft: 14, chuteRight: 66, chuteTop: 176 }, trolley: { x: o.tx, y: 22, vx: 0 }, wire, tension: 1,
    claw: { x: o.cx, y: o.cy, vx: 0, vy: 0, angle: an, open: o.open, squeeze: 0, prongs: [prong(-1), prong(1)] }, toys, step() {}, drainEvents: () => [] };
}
const BASIC = Object.keys(SHAPES);             // ordinary deformations, without the floppy extremes below
// Bags across the adjustable range: any radius, 0-10 beans of any size, and cloth floppy enough to lie flat or hang in half.
Object.assign(SHAPES, {
  puddle: (p, r) => ({ x: p.x * 1.45, y: p.y / r * (3.2 + r * 0.05) + Math.sin(p.x / r * 4) * 0.8 }),
  fold: (p, r) => { const a = p.x / r * 1.35, R = r * 0.75 - p.y / r * 3.6; return { x: Math.sin(a) * R * 0.8, y: r * 0.3 - Math.cos(a) * R * 1.5 }; },
  drip: (p, r) => ({ x: p.x * (0.55 - 0.3 * p.y / r * -1) * 0.9, y: p.y * 1.5 }),
  sack: (p, r) => ({ x: p.x * (0.75 + 0.35 * p.y / r), y: Math.min(p.y * 1.15, r * 0.7) })
});
function bag(shape, x, y, r, beans, beanSize, color, held) {
  const t = toy(shape, x, y, r, color, held), f = SHAPES[shape], br = Math.min(0.34, 0.72 / Math.sqrt(beans || 1)) * r * (beanSize || 1);
  t.lumps = Array.from({ length: beans }, (_, i) => {
    const a = i * 2.4, d = beans < 2 ? 0 : Math.sqrt((i + 0.5) / beans) * (r - br) * 0.95, q = f({ x: Math.cos(a) * d, y: Math.sin(a) * d }, r);
    return { x: q.x + x, y: q.y + y, r: br, m: 1 };
  });
  return t;
}
PA.RenderFixture = { SHAPES, BASIC, toy, bag, sim };
if (typeof module !== 'undefined') module.exports = PA;
})();
