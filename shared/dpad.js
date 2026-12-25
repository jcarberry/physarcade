// PA.Dpad: a digital thumb pad for touch, used by every game. Same interface as PA.Stick, so either can drive a game.
//   PA.Dpad.create(el, onMove, colours?) -> {x, y, release(), enabled}     x right, y down, each -1, 0 or 1
//   PA.Dpad.disc(svg)                                                      draws the round action button that goes with it
// The cross stays put in the middle of el, but the whole of el listens, and a thumb may slide from one arm to the next.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const PIX = 3;                                // css px per art pixel
const SIZE_MAX = 174, SIZE_MIN = 90;          // cross, tip to tip, css px
const DEAD = 0.13;                            // no direction this close to the middle, as a fraction of half the cross
const DIAGONAL = 15 * Math.PI / 180;          // a diagonal is this wide to either side of 45 degrees; the four arms share the rest
const COLOURS = { fg: '#fff', rest: '#8a8a8a', off: '#4a4a4a' };

// offset from the middle, in half crosses -> direction
function shape(nx, ny) {
  if (!(Math.hypot(nx, ny) > DEAD)) return { x: 0, y: 0 };
  const a = Math.atan2(Math.abs(ny), Math.abs(nx)), q = Math.PI / 4;
  return { x: a > q + DIAGONAL ? 0 : Math.sign(nx), y: a < q - DIAGONAL ? 0 : Math.sign(ny) };
}

function create(el, onMove, colours) {
  const C = Object.assign({}, COLOURS, colours);
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  cv.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:block;pointer-events:none;image-rendering:pixelated';
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  Object.assign(el.style, { touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' });
  el.appendChild(cv);

  let id = null, x = 0, y = 0, N = 0, on = true;             // N: art pixels across
  const tall = () => window.innerHeight > window.innerWidth;
  let wasTall = tall();

  function draw() {
    if (!N) return;
    g.clearRect(0, 0, N, N);
    const arm = Math.floor(N / 3), far = N - arm;
    const cross = (inset, colour) => {
      g.fillStyle = colour;
      g.fillRect(arm + inset, inset, far - arm - 2 * inset, N - 2 * inset);
      g.fillRect(inset, arm + inset, N - 2 * inset, far - arm - 2 * inset);
    };
    cross(0, !on ? C.off : id === null ? C.rest : C.fg);
    cross(1, '#000');
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const lit = on && (dx ? dx === x : dy === y), mid = far - arm;
      if (lit) {
        g.fillStyle = C.fg;
        g.fillRect(dx > 0 ? far : dx < 0 ? 0 : arm, dy > 0 ? far : dy < 0 ? 0 : arm, dx ? arm : mid, dy ? arm : mid);
      }
      g.fillStyle = lit ? '#000' : on ? C.fg : C.off;         // arrow head, one row per step from the tip
      const len = Math.max(3, Math.round(arm * 0.35)), tip = Math.round((arm - len) / 2), c = N / 2;
      for (let i = 0; i < len; i++) {
        const w = 2 * i + (N % 2 ? 1 : 2), across = Math.round(c - w / 2), along = dx + dy > 0 ? N - 1 - tip - i : tip + i;
        if (dx) g.fillRect(along, across, 1, w); else g.fillRect(across, along, w, 1);
      }
    }
  }
  function set(nx, ny) {
    if (nx === x && ny === y) return;
    x = nx; y = ny;
    if (onMove) onMove(x, y);
  }
  function resize() {
    const s = Math.min(el.clientWidth, el.clientHeight);
    if (!s) { N = 0; return; }
    N = Math.floor(Math.max(SIZE_MIN, Math.min(SIZE_MAX, s - 6)) / PIX);
    cv.width = cv.height = N;
    cv.style.width = cv.style.height = N * PIX + 'px';
    draw();
  }
  function move(e) {
    const r = el.getBoundingClientRect(), half = Math.max(SIZE_MIN, N * PIX) / 2;
    const v = shape((e.clientX - r.left - el.clientWidth / 2) / half, (e.clientY - r.top - el.clientHeight / 2) / half);
    set(v.x, v.y); draw();
  }
  function release() {
    if (id === null) return;
    const was = id;
    id = null;
    try { if (el.hasPointerCapture(was)) el.releasePointerCapture(was); } catch (e) {}
    set(0, 0); draw();
  }

  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!on || id !== null || e.button > 0) return;          // one thumb owns the pad; extra fingers are ignored
    id = e.pointerId;
    try { el.setPointerCapture(id); } catch (err) {}
    move(e);
  });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, e => { if (e.pointerId === id) release(); });
  el.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  // a rotated screen moves the pad away from the thumb; a mere resize (address bar sliding) must not drop it
  window.addEventListener('resize', () => { if (tall() !== wasTall) { wasTall = tall(); release(); } resize(); });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(el);
  resize();

  return {
    get x() { return x; }, get y() { return y; }, release,
    get enabled() { return on; },
    set enabled(v) { if (on === !!v) return; on = !!v; if (!on) release(); draw(); },
  };
}

// The round action button in chunky pixels: an SVG of row spans, coloured by css (currentColor).
const ART = 40;                                  // art pixels across
function disc(svg) {
  const rows = (r, inner) => {
    let d = '';
    for (let y = 0; y < ART; y++) {
      const dy = y + 0.5 - ART / 2, a = Math.round(Math.sqrt(Math.max(0, r * r - dy * dy))), b = Math.round(Math.sqrt(Math.max(0, inner * inner - dy * dy)));
      const span = (from, to) => { if (to > from) d += 'M' + (ART / 2 + from) + ' ' + y + 'h' + (to - from) + 'v1h' + (from - to) + 'z'; };
      if (b) { span(-a, -b); span(b, a); } else span(-a, a);
    }
    return d;
  };
  svg.setAttribute('viewBox', '0 0 ' + ART + ' ' + ART);
  svg.innerHTML = '<path class="fill" d="' + rows(ART / 2, 0) + '"/><path class="ring" d="' + rows(ART / 2, ART / 2 - 1.5) + '"/>';
}

PA.Dpad = { create, shape, disc };
if (typeof module !== 'undefined') module.exports = PA;
})();
