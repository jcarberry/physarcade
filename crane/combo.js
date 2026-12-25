// Combo: a score multiplier that grows with every delivery and drains, faster the higher it is. Rules first, then its looks: a bar of
// blocks on springs behind the claw, with debris that falls on the pile. No DOM, and nothing here touches the sim.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- rules ----------
const MAX = 8, HOLD = 20, QUICKEN = 0.78;       // top multiplier; seconds x2 lasts; each level lasts this much of the one below
const lasts = mult => HOLD * Math.pow(QUICKEN, mult - 2);

// ---------- looks (px of the 320x240 board, seconds) ----------
const COLS = 36, ROWS = 3, STEP = 4, BLOCK = 3, BAR_X = 112, BAR_Y = 32, NUM_X = 86;
const DT = 1 / 120, PULL = 180, LINK = 900, DAMP = 5;            // each column hangs on a spring, linked to its neighbours
const GRAVITY = 320, BOUNCE = 0.4, MAX_BITS = 420, FILL_RATE = 110;      // FILL_RATE: columns per second lit up again
const rgb = h => (0xff000000 | parseInt(h.slice(5, 7), 16) << 16 | parseInt(h.slice(3, 5), 16) << 8 | parseInt(h.slice(1, 3), 16)) >>> 0;
const HUES = ['#ffe66b', '#ff9a4a', '#ff8fd0', '#b48cff', '#62c8ff', '#8fe36b'].map(rgb), WHITE = 0xffffffff, SLOT = 0xff2a2a2a;
const DIGITS = { 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111' };
const CROSS = '101010101';
const rnd = (a, b) => a + Math.random() * (b - a);

function looks() {
  const off = new Float64Array(COLS), vel = new Float64Array(COLS), ground = new Float64Array(80);
  let bits = [], rings = [], lit = 0, mult = 1, t = 0, acc = 0, grow = 0, growV = 0, flash = 0, sparks = 0;
  const hue = c => mult >= MAX ? HUES[Math.floor(c / 3 + t * 14) % HUES.length] : HUES[Math.max(0, mult - 2) % HUES.length];
  const bit = (x, y, vx, vy, c, size, life, home) => { if (bits.length < MAX_BITS) bits.push({ x, y, vx, vy, c, size, life, age: 0, home: home === undefined ? -1 : home }); };
  const colX = c => BAR_X + c * STEP;

  // every pixel block of the number, as (x, y, size)
  function number(m, draw) {
    if (m < 2) return;
    const s = Math.max(2, Math.min(5, Math.round(3 + grow))), y = BAR_Y + 5 - s * 2.5;
    for (let i = 0; i < 9; i++) if (CROSS[i] === '1') draw(NUM_X - 4 + i % 3 * 2, BAR_Y + 4 + Math.floor(i / 3) * 2, 2);
    for (let i = 0; i < 15; i++) if (DIGITS[m][i] === '1') draw(NUM_X + 5 + i % 3 * s, y + Math.floor(i / 3) * s, s);
  }
  const shatter = (m, push) => number(m, (x, y, s) => bit(x, y, rnd(-50, 50), rnd(-90, 10) - push, hue(0), s, rnd(1, 1.8)));
  function snap(c, push) {                                              // a column breaks off the bar
    for (let r = 0; r < ROWS; r++) bit(colX(c), BAR_Y + r * STEP + off[c], rnd(-14, 14) + push, rnd(-40, 0) + vel[c] * 0.3, hue(c), BLOCK, rnd(1.2, 2.2));
  }
  function setMult(m) {
    if (m === mult) return;
    shatter(mult, m > mult ? 40 : 0);
    mult = m; growV += 34; flash = 0.12;
  }
  function survey(sim) {                                                // top of the pile every 4 px
    const b = sim.bounds;
    for (let i = 0; i < 80; i++) ground[i] = i * 4 < b.chuteRight ? 1e9 : b.floor;
    for (const toy of sim.toys) for (const p of toy.skin) { const i = Math.floor(p.x / 4); if (i >= 0 && i < 80 && p.y < ground[i]) ground[i] = p.y; }
  }
  function step(b, fill) {
    t += DT;
    const restless = mult < 2 ? 0 : (fill < 0.25 ? 9 : 0) + Math.max(0, mult - 4) * 1.6;
    for (let c = 0; c < COLS; c++) {
      const l = c ? off[c - 1] : off[c], r = c < COLS - 1 ? off[c + 1] : off[c];
      vel[c] += (-PULL * off[c] - DAMP * vel[c] + LINK * (l + r - 2 * off[c])) * DT + (c < lit ? rnd(-restless, restless) : 0);
    }
    for (let c = 0; c < COLS; c++) off[c] = Math.max(-14, Math.min(14, off[c] + vel[c] * DT));
    growV += (-260 * grow - 11 * growV) * DT; grow += growV * DT; flash = Math.max(0, flash - DT);
    // high multipliers throw sparks
    if (mult >= 4 && lit) for (sparks += (mult - 3) * 9 * DT; sparks >= 1; sparks--) { const c = Math.floor(rnd(0, lit)); bit(colX(c) + 1, BAR_Y + off[c] - 2, rnd(-12, 12), rnd(-85, -35), Math.random() < 0.3 ? WHITE : hue(c), Math.random() < 0.3 ? 2 : 1, rnd(0.25, 0.6)); }
    for (const q of rings) q.r += q.v * DT, q.v *= 0.985;
    rings = rings.filter(q => q.r < q.max && q.v > 60);
    for (const p of bits) {
      p.age += DT;
      if (p.home >= 0 && p.age > 0.28) {                                // a bean flying to its place in the bar
        const dx = colX(p.home) + 1 - p.x, dy = BAR_Y + 5 + off[p.home] - p.y, k = 40 + 260 * (p.age - 0.28);
        p.vx += (k * dx - 9 * p.vx) * DT; p.vy += (k * dy - 9 * p.vy) * DT;
        if (dx * dx + dy * dy < 40) { vel[p.home] += Math.max(-110, Math.min(110, p.vy * 0.5)); p.life = 0; bit(p.x, p.y, rnd(-40, 40), rnd(-50, 20), WHITE, 1, 0.25); }
      } else p.vy += GRAVITY * DT;
      p.x += p.vx * DT; p.y += p.vy * DT;
      if (p.home >= 0) continue;
      if (p.x < b.left + 1 || p.x > b.right - p.size) { p.x = Math.max(b.left + 1, Math.min(b.right - p.size, p.x)); p.vx *= -BOUNCE; }
      const i = Math.max(0, Math.min(79, Math.floor(p.x / 4))), g = ground[i] - p.size;
      if (p.vy > 0 && p.y > g && p.y < g + 14) {                        // lands on the bags and rolls off them
        p.y = g; p.vy *= -BOUNCE; const slope = (ground[Math.min(79, i + 1)] - ground[Math.max(0, i - 1)]);
        p.vx = p.vx * 0.75 + (Math.abs(slope) < 60 ? slope * 1.5 : 0);
      }
    }
    bits = bits.filter(p => p.age < p.life && p.y < b.floor + 18);
  }
  return {
    get count() { return bits.length; },
    clear() { bits = []; rings = []; lit = 0; mult = 1; off.fill(0); vel.fill(0); grow = growV = flash = 0; },
    delivered(toy, m, sim) {                                            // m = the new multiplier
      const b = sim.bounds, x = (b.chuteLeft + b.chuteRight) / 2, c = toy && toy.color ? rgb(toy.color) : WHITE, n = Math.min(60, 12 + 6 * m);
      for (let i = 0; i < n; i++) bit(x + rnd(-14, 14), b.floor, rnd(-55, 55), rnd(-240, -90) - 12 * m, Math.random() < 0.2 ? WHITE : c, Math.random() < 0.35 ? 3 : 2, rnd(0.8, 1.7));
      for (let i = 0; i < 8 + 2 * m; i++) bit(x + rnd(-10, 10), b.floor - 4, rnd(-90, 90), rnd(-200, -110), c, 3, 3, Math.floor(rnd(0, COLS)));
      for (let i = 0; i < Math.min(3, 1 + (m >> 2)); i++) rings.push({ x, y: b.floor - 12, r: 4 - i * 9, v: 190, max: 46 + 7 * m, c });
      setMult(m);
    },
    collapse() { for (let c = 0; c < lit; c++) snap(c, 0); shatter(mult, 0); lit = 0; mult = 1; },
    update(dt, m, fill, sim) {
      if (m !== mult) setMult(m);
      const want = m > 1 ? Math.ceil(fill * COLS) : 0;
      if (lit > want) while (lit > want) snap(--lit, 6);
      else if (lit < want) for (let k = Math.max(1, Math.round(FILL_RATE * dt)); k-- && lit < want;) vel[lit++] -= 70;     // lights up as a wave
      if (!bits.length && !rings.length && m < 2 && !flash) return;
      survey(sim); acc = Math.min(0.1, acc + dt);
      for (; acc >= DT; acc -= DT) step(sim.bounds, fill);
    },
    back(R) {
      if (mult < 2) return;
      for (let c = 0; c < COLS; c++) {
        const y = BAR_Y + Math.round(off[c]), on = c < lit, k = on ? c === lit - 1 || flash ? WHITE : hue(c) : SLOT;
        if (on) for (let r = 0; r < ROWS; r++) R.rect(colX(c), y + r * STEP, BLOCK, BLOCK, k); else R.rect(colX(c) + 1, y + STEP + 1, 1, 1, k);
      }
      const j = mult >= 5 ? (mult - 4) * 0.35 : 0, jx = rnd(-j, j), jy = rnd(-j, j);
      number(mult, (x, y, s) => R.rect(Math.round(x + jx), Math.round(y + jy), s, s, flash ? WHITE : hue(0)));
    },
    front(R) {
      for (const q of rings) if (q.r > 0) for (let i = 0, n = 10 + (q.r >> 2); i < n; i++) { const a = i / n * 6.2832; R.rect(q.x + Math.cos(a) * q.r - 1, q.y + Math.sin(a) * q.r - 1, 2, 2, q.c); }
      for (const p of bits) if (p.life - p.age > 0.3 || p.age * 24 & 1) R.rect(p.x, p.y, p.size, p.size, p.c);       // blinks before it goes
    }
  };
}

// looks: false = rules only, for bots
function create(opts) {
  let mult = 1, fill = 0; const fx = opts && opts.looks === false ? null : looks();
  return {
    fx,
    get mult() { return mult; }, get fill() { return fill; },
    // a toy went down the chute: returns what its value is multiplied by, then raises the multiplier
    hit(toy, sim) { const m = mult; mult = Math.min(MAX, mult + 1); fill = 1; if (fx) fx.delivered(toy, mult, sim); return m; },
    // clock: is the round's clock running? Returns true when a level was lost.
    update(dt, clock, sim) {
      let lost = false;
      if (clock && mult > 1 && (fill -= dt / lasts(mult)) <= 0) { mult--; fill = mult > 1 ? 1 : 0; lost = true; }
      if (fx) fx.update(dt, mult, fill, sim);
      return lost;
    },
    end() { mult = 1; fill = 0; if (fx) fx.collapse(); },
    reset() { mult = 1; fill = 0; if (fx) fx.clear(); }
  };
}

PA.Combo = { create, lasts, MAX };
if (typeof module !== 'undefined') module.exports = PA;
})();
