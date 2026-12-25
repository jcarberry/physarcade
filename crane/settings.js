// Crane settings: what can be changed, how it maps to the sim, where it is kept, and the panel. Only values that differ from the default are stored.
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

const KEY = 'physarcade.crane.settings';
const HALF = 10;                                // slider steps to each side of x1
const SLOW_BEANS = 80;                          // bags x beans that a phone may not keep up with
const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

// A setting multiplies sim tunables (tune), which act at once, or it changes how bags are made (shape) or the round (late), which waits
// for the next round. `many` moves in even steps, `times` is a multiplier around x1. `always`: our default is not the sim's own.
const many = (def, min, max, step) => ({ def, min, max, step, count: true });
const times = (min, max) => ({ def: 1, min, max, step: 0.05 });
const PARAMS = {
  time:     { group: 'Round', name: 'Time', ...many(60, 30, 300, 15), late: true, text: clock },
  goal:     { group: 'Round', name: 'Max score', ...many(0, 0, 1000, 50), late: true, text: v => v ? String(v) : 'Off' },
  bags:     { group: 'Bags', name: 'Count', ...many(12, 1, 24, 1), late: true },
  bagsize:  { group: 'Bags', name: 'Size', ...many(0.8, 0.6, 1.5, 0.05), shape: 'bagSize', always: true, text: v => 'x' + +v.toFixed(2) },
  bagvar:   { group: 'Bags', name: 'Size mix', ...many(2.5, 0, 4, 0.25), shape: 'spread', always: true, text: v => 'x' + +v.toFixed(2) },
  bagfric:  { group: 'Bags', name: 'Friction', ...times(0, 3), tune: ['muBag', 'muFloor'] },
  soft:     { group: 'Bags', name: 'Softness', ...times(0.3, 4), tune: ['squish'] },
  stretch:  { group: 'Bags', name: 'Stretch', ...times(0.2, 5), tune: ['stretch'] },
  beans:    { group: 'Beans', name: 'Average', ...many(4, 0, 10, 0.5), shape: 'beans' },
  beansize: { group: 'Beans', name: 'Size', ...times(0.5, 1.6), shape: 'beanSize' },
  beanmass: { group: 'Beans', name: 'Weight', ...times(0.2, 4), shape: 'beanMass' },
  beanfric: { group: 'Beans', name: 'Friction', ...times(0, 3), tune: ['muIn'] },
  trolley:  { group: 'Crane', name: 'Trolley', ...times(0.4, 3), tune: ['trolleySpeed', 'trolleyAccel', 'trolleyBrake'] },
  winch:    { group: 'Crane', name: 'Winch', ...times(0.4, 3), tune: ['winchDown', 'winchUp', 'winchAccel'] },
  jaw:      { group: 'Crane', name: 'Claw speed', ...times(0.3, 3), tune: ['jawSpeed'] },
  strength: { group: 'Crane', name: 'Strength', ...times(0.2, 4), tune: ['jawTorque'] },
  grip:     { group: 'Crane', name: 'Grip', ...times(0, 3), tune: ['muGrip'] },
  gravity:  { group: 'World', name: 'Gravity', ...times(0.2, 2.5), tune: ['gravity'] },
  swing:    { group: 'World', name: 'Damping', ...times(0, 5), tune: ['airDrag'] },
  wire:     { group: 'World', name: 'Wire', ...times(0, 6), tune: ['wireBend'] }
};
const waits = p => !!(p.late || p.shape);
const format = (p, v) => p.text ? p.text(v) : (p.count ? '' : 'x') + +v.toFixed(2);

// Counts move one step at a time, multipliers in equal ratios. Position 0 is the default.
const span = p => p.count ? [Math.round((p.min - p.def) / p.step), Math.round((p.max - p.def) / p.step)] : [-HALF, HALF];
const snap = (p, v) => Math.max(p.min, Math.min(p.max, Math.round(Math.round(v / p.step) * p.step * 1000) / 1000));
function toValue(p, pos) {
  if (!pos) return p.def;
  if (p.count) return snap(p, p.def + pos * p.step);
  const u = Math.abs(pos) / HALF, end = pos < 0 ? p.min : p.max;
  return snap(p, end > 0 ? Math.pow(end, u) : 1 - u);
}
function toPos(p, v) {
  const [lo, hi] = span(p); let best = 0;
  for (let i = lo; i <= hi; i++) if (Math.abs(toValue(p, i) - v) < Math.abs(toValue(p, best) - v) - 1e-9) best = i;
  return best;
}

// storage may be missing, blocked or hold anything
function create(storage) {
  let values = {}, changed = () => {};
  try {
    const raw = JSON.parse(storage.getItem(KEY));
    for (const [k, p] of Object.entries(PARAMS)) if (raw && Object.hasOwn(raw, k) && Number.isFinite(raw[k]) && snap(p, raw[k]) !== p.def) values[k] = snap(p, raw[k]);
  } catch (e) {}
  const save = () => { try { if (Object.keys(values).length) storage.setItem(KEY, JSON.stringify(values)); else storage.removeItem(KEY); } catch (e) {} };
  const get = k => values[k] === undefined ? PARAMS[k].def : values[k];
  return {
    get,
    get count() { return Object.keys(values).length; },
    set(k, v) {
      const p = PARAMS[k]; v = snap(p, v); if (v === get(k)) return;
      if (v === p.def) delete values[k]; else values[k] = v;
      save(); changed(waits(p));
    },
    reset() { if (!Object.keys(values).length) return; values = {}; save(); changed(true); },
    onChange(fn) { changed = fn; },             // fn(late): late = something that only a new pile or round can show
    tune() {
      const out = {};
      for (const [k, p] of Object.entries(PARAMS)) for (const key of p.tune || []) out[key] = PA.CraneSim.TUNE[key] * get(k);
      return out;
    },
    simOptions(seed) {
      const shape = {};
      for (const [k, p] of Object.entries(PARAMS)) if (p.shape && (p.always || values[k] !== undefined)) shape[p.shape] = get(k);
      return { seed, toys: get('bags'), tune: this.tune(), shape };
    }
  };
}

// Fills box with the panel. Returns { refresh(), dragging }.
function panel(box, settings, close) {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const bar = el('div', 'bar'), reset = el('button', '', 'Reset all'), shut = el('button', 'shut', 'Close'), slow = el('div', 'h', 'Many beans: may be slow on phones');
  const grid = el('div', 'grid'), groups = {}, rows = {}; let drag = false;
  reset.addEventListener('click', () => settings.reset()); shut.addEventListener('click', close);
  bar.append(reset, shut, el('span', 'h', '* next round')); box.append(bar, slow, grid);
  for (const [k, p] of Object.entries(PARAMS)) {
    if (!groups[p.group]) { groups[p.group] = el('div', 'grp'); groups[p.group].append(el('div', 'h', p.group)); grid.append(groups[p.group]); }
    const row = el('label', 'sl'), r = el('input'), out = el('output'), [lo, hi] = span(p);
    r.type = 'range'; r.min = lo; r.max = hi; r.step = 1; r.dataset.key = k; r.setAttribute('aria-label', p.group + ' ' + p.name); r.style.setProperty('--mid', 100 * -lo / (hi - lo) + '%');
    r.addEventListener('pointerdown', () => { drag = true; });
    r.addEventListener('input', () => settings.set(k, toValue(p, +r.value)));
    row.append(el('span', '', p.name + (waits(p) ? ' *' : '')), r, out); groups[p.group].append(row); rows[k] = { row, r, out };
  }
  // a slider let go of gives the keys back to the crane
  for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, () => { if (drag) { drag = false; setTimeout(() => { if (document.activeElement && document.activeElement.type === 'range') document.activeElement.blur(); }, 0); } });
  function refresh() {
    reset.disabled = !settings.count; slow.hidden = settings.get('bags') * settings.get('beans') <= SLOW_BEANS;
    for (const [k, p] of Object.entries(PARAMS)) {
      const { row, r, out } = rows[k], v = settings.get(k), pos = toPos(p, v);
      if (+r.value !== pos) r.value = pos;
      r.setAttribute('aria-valuetext', out.textContent = format(p, v)); row.classList.toggle('set', v !== p.def);
    }
  }
  refresh();
  return { refresh, get dragging() { return drag; } };
}

PA.CraneSettings = { KEY, PARAMS, create, panel, span, toValue, toPos, format, clock };
if (typeof module !== 'undefined') module.exports = PA;
})();
