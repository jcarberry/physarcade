// PA.Stick: a round analog thumb stick for touch, used by every game.
//   PA.Stick.create(el, onMove) -> {x, y, release(), enabled}     x right, y down, each -1..1, onMove(x, y) on every change
// enabled = false greys the stick out and releases it.
// Self-contained: it draws on its own canvas inside el and needs nothing from the page but a sized el. The ring rests in the
// middle of el and jumps under the thumb wherever it lands; the finger may then wander anywhere.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const PIX = 3;                                // css px per art pixel
const RING_MAX = 68, RING_MIN = 36;           // ring radius, css px
const TRAVEL = 0.85;                          // finger travel for full deflection, in ring radii
const EDGE = 4, TRAVEL_MIN = 0.45;            // near a screen edge the travel toward it shrinks, so full speed stays reachable
const DEAD = 0.13, FULL = 0.96;               // dead zone and saturation, as fractions of the travel
const CURVE = 0.7;                            // 0 linear .. 1 square: fine control near the middle
const SNAP = 15 * Math.PI / 180;              // this close to an axis counts as on it (no trolley drift while lowering)
const KNOB = 0.4;                             // knob radius, in ring radii
const BLEED = 33 * PIX;                       // the drawing may spill this far out of el: the ring follows the thumb to the very edge
const FG = '#fff', REST = '#8a8a8a', OFF = '#4a4a4a';

// raw deflection (in travel radii) -> what the game gets
function shape(nx, ny) {
  const m = Math.hypot(nx, ny);
  if (!(m > DEAD)) return { x: 0, y: 0 };
  const t = Math.min(1, (m - DEAD) / (FULL - DEAD)), out = t * (1 - CURVE + CURVE * t);
  // angle from vertical, with both ends widened onto the axis and the rest stretched to fit, so there is no jump
  const a = Math.atan2(Math.abs(nx), Math.abs(ny)), q = Math.PI / 2;
  const b = Math.max(0, Math.min(1, (a - SNAP) / (q - 2 * SNAP))) * q;
  const x = b === 0 ? 0 : Math.sin(b) * out, y = b === q ? 0 : Math.cos(b) * out;
  return { x: x && Math.sign(nx) * x, y: y && Math.sign(ny) * y };
}

function create(el, onMove) {
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  cv.style.cssText = 'position:absolute;left:' + -BLEED + 'px;top:' + -BLEED + 'px;z-index:1;display:block;pointer-events:none;image-rendering:pixelated';
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  Object.assign(el.style, { touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' });
  el.appendChild(cv);

  let id = null, cx = 0, cy = 0, x = 0, y = 0, knobX = 0, knobY = 0, W = 0, H = 0, R = RING_MAX, on = true;
  const tall = () => window.innerHeight > window.innerWidth;
  let wasTall = tall();

  function emit(nx, ny) {
    if (nx === x && ny === y) return;
    x = nx; y = ny;
    if (onMove) onMove(x, y);
  }

  // filled rows only, so every edge is a hard stair-step
  function circle(mx, my, r, inner, colour) {
    g.fillStyle = colour;
    for (let row = Math.floor(my - r); row <= my + r; row++) {
      const dy = row + 0.5 - my, o = r * r - dy * dy;
      if (o <= 0) continue;
      const a = Math.round(mx - Math.sqrt(o)), b = Math.round(mx + Math.sqrt(o)), i = inner * inner - dy * dy;
      if (inner <= 0 || i <= 0) g.fillRect(a, row, b - a, 1);
      else {
        const c = Math.round(mx - Math.sqrt(i)), d = Math.round(mx + Math.sqrt(i));
        g.fillRect(a, row, c - a, 1); g.fillRect(d, row, b - d, 1);
      }
    }
  }
  function draw() {
    if (!W) return;
    g.clearRect(0, 0, cv.width, cv.height);
    let mx = W / 2, my = H / 2;
    if (id !== null) { const r = el.getBoundingClientRect(); mx = cx - r.left; my = cy - r.top; }
    mx = (mx + BLEED) / PIX; my = (my + BLEED) / PIX;
    const ring = R / PIX, knob = Math.max(4, ring * KNOB), reach = ring - knob * 0.4;
    circle(mx, my, ring, ring - 1.4, !on ? OFF : id === null ? REST : FG);
    g.fillStyle = on ? FG : OFF;                              // ticks: which way is which
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.fillRect(Math.round(mx + dx * (ring - 4) - 1), Math.round(my + dy * (ring - 4) - 1), 2, 2);
    circle(mx + knobX * reach, my + knobY * reach, knob + 1, 0, '#000');
    circle(mx + knobX * reach, my + knobY * reach, knob, 0, on ? FG : OFF);
  }
  function resize() {
    W = el.clientWidth; H = el.clientHeight;
    if (!W || !H) { W = H = 0; return; }
    cv.width = Math.ceil((W + 2 * BLEED) / PIX); cv.height = Math.ceil((H + 2 * BLEED) / PIX);
    cv.style.width = cv.width * PIX + 'px'; cv.style.height = cv.height * PIX + 'px';
    R = Math.max(RING_MIN, Math.min(RING_MAX, Math.min(W, H) / 2 - 3));
    draw();
  }

  // travel on one side of the centre, shortened when the screen ends there
  const travel = room => Math.max(R * TRAVEL * TRAVEL_MIN, Math.min(R * TRAVEL, room - EDGE));
  function move(px, py) {
    const dx = px - cx, dy = py - cy;
    let nx = dx / travel(dx < 0 ? cx : window.innerWidth - cx), ny = dy / travel(dy < 0 ? cy : window.innerHeight - cy);
    const m = Math.hypot(nx, ny);
    if (m > 1) { nx /= m; ny /= m; }
    knobX = nx; knobY = ny;
    const v = shape(nx, ny);
    draw(); emit(v.x, v.y);
  }
  function release() {
    if (id === null) return;
    const was = id;
    id = null; knobX = knobY = 0;
    try { if (el.hasPointerCapture(was)) el.releasePointerCapture(was); } catch (e) {}
    draw(); emit(0, 0);
  }

  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!on || id !== null || e.button > 0) return;          // one thumb owns the stick; extra fingers are ignored
    id = e.pointerId; cx = e.clientX; cy = e.clientY;
    try { el.setPointerCapture(id); } catch (err) {}
    move(cx, cy);
  });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) move(e.clientX, e.clientY); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, e => { if (e.pointerId === id) release(); });
  el.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  // a rotated screen leaves the centre meaningless; a mere resize (address bar sliding) must not drop the stick
  window.addEventListener('resize', () => { if (tall() !== wasTall) { wasTall = tall(); release(); } resize(); });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(el);
  resize();

  return {
    get x() { return x; }, get y() { return y; }, release,
    get enabled() { return on; },
    set enabled(v) { if (on === !!v) return; on = !!v; if (!on) release(); draw(); },
  };
}

PA.Stick = { create, shape };
if (typeof module !== 'undefined') module.exports = PA;
})();
