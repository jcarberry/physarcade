#!/usr/bin/env node
// Drive a page in headless Edge over the DevTools protocol: keys, clicks, evals, screenshots, frame times.
//   node tools/shot.mjs <page.html[?query] | http://url> --out <dir> [--size 1280x800] [--script steps.json] [--cpu secs] [--timeout secs] [--mobile]
// Steps: {wait:ms} {down:"KeyA"} {up:"KeyA"} {press:"Space",ms?} {click:[x,y]} {move:[x,y]} {eval:"js"} {shot:"name"} {cpu:secs}
//        {touch:["#id" or [x,y], ...]} = the fingers now on the screen, [] lifts them all (needs --mobile)
//        {drag:[finger, [dx,dy]]} = slide the finger put down as `finger` to dx,dy from where it landed
//        {size:[w,h]} = resize the screen (rotation)
// --mobile emulates a phone: touch input, coarse pointer, 3x pixels.
// Exit: 0 ok, 1 the page logged errors, threw or failed to load a resource (404 too), 2 usage / tool failure / timeout.
// Env: PA_EDGE = browser path, PA_SHOT_DEBUG=1 prints the temporary profile folder.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const EDGE = process.env.PA_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DEFAULT_SIZE = '1280x800', DEFAULT_TIMEOUT = 45;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const usage = msg => {
  console.error((msg ? msg + '\n' : '') +
    'usage: node tools/shot.mjs <page.html[?query] | http://url> --out <dir> [--size WxH] [--script steps.json] [--cpu secs] [--timeout secs] [--mobile]');
  process.exit(2);
};

// ---- arguments ----
const opt = { out: '.', size: DEFAULT_SIZE, timeout: DEFAULT_TIMEOUT };
let page = null;
for (let argv = process.argv.slice(2), i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--mobile') opt.mobile = true;
  else if (a.startsWith('--')) {
    const k = a.slice(2);
    if (!['out', 'size', 'script', 'cpu', 'timeout'].includes(k) || argv[i + 1] === undefined) usage('bad option ' + a);
    opt[k] = argv[++i];
  } else if (page === null) page = a; else usage('unexpected argument ' + a);
}
if (!page) usage();
const size = /^(\d+)x(\d+)$/.exec(opt.size) || usage('bad --size ' + opt.size);
const width = +size[1], height = +size[2];
let url = page;
if (!/^(https?|file):\/\//i.test(page)) {
  const cut = page.search(/[?#]/);
  const file = resolve(cut < 0 ? page : page.slice(0, cut));
  if (!existsSync(file)) usage('no such page: ' + file);
  url = pathToFileURL(file).href + (cut < 0 ? '' : page.slice(cut));
}
let steps = [{ wait: 1000 }];
let explicit = false;
if (opt.script) {
  try { steps = JSON.parse(readFileSync(opt.script, 'utf8').replace(/^\uFEFF/, '')); explicit = true; }
  catch (e) { usage('cannot read script: ' + e.message); }
  if (!Array.isArray(steps)) usage('script must be a JSON array');
}
if (opt.cpu !== undefined) steps.push({ cpu: +opt.cpu });
if (!explicit) steps.push({ shot: 'shot' });
if (!existsSync(EDGE)) usage('browser not found: ' + EDGE);
const outDir = resolve(opt.out);
mkdirSync(outDir, { recursive: true });

// ---- browser lifetime: we only ever touch the process we spawned (and its own profile folder) ----
const profile = mkdtempSync(join(tmpdir(), 'pa-shot-'));
if (process.env.PA_SHOT_DEBUG) console.log('profile: ' + profile);
const browser = spawn(EDGE, [
  '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
  '--disable-background-networking', '--disable-component-update', '--edge-skip-compat-layer-relaunch',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files', '--hide-scrollbars',
  '--mute-audio', `--window-size=${width},${height}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });   // 3: commands in, 4: replies out
let exited = false;
const gone = new Promise(r => {
  browser.on('exit', () => { exited = true; r(); });
  browser.on('error', e => { exited = true; console.error('cannot start browser: ' + e.message); r(); });
});
const killTree = () => {
  if (exited || !browser.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' });
  else browser.kill('SIGKILL');
};
const removeProfile = () => {
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (e) { console.error('warning: could not remove ' + profile + ' (' + e.code + ')'); }
};
process.on('exit', () => { killTree(); if (existsSync(profile)) removeProfile(); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => process.exit(2));

// ---- protocol ----
let nextId = 0, sessionId;
const pending = new Map(), errors = [], listeners = {};
function send(method, params = {}, session = sessionId) {
  return new Promise((res, rej) => {
    const id = ++nextId;
    pending.set(id, { res, rej, method });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId: session }) + '\0');
  });
}
const argText = a => a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value))
  : a.description || a.unserializableValue || a.type;
const exceptionText = d => d.exception ? (d.exception.description || argText(d.exception)) : d.text;
const at = (u, line) => u ? ` (${u.split('/').pop()}:${line + 1})` : '';
function onMessage(ev) {
  const m = JSON.parse(ev.data);
  if (m.id) {
    const p = pending.get(m.id); pending.delete(m.id);
    if (p) m.error ? p.rej(new Error(p.method + ': ' + m.error.message)) : p.res(m.result);
    return;
  }
  const p = m.params;
  if (m.method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails;
    errors.push('uncaught: ' + exceptionText(d) + at(d.url, d.lineNumber));
  } else if (m.method === 'Runtime.consoleAPICalled') {
    if (p.type === 'error' || p.type === 'assert') errors.push('console.' + p.type + ': ' + p.args.map(argText).join(' '));
    else if (p.type === 'log' || p.type === 'warning' || p.type === 'info') console.log('[page] ' + p.args.map(argText).join(' '));
  } else if (m.method === 'Log.entryAdded' && p.entry.level === 'error' && !p.entry.url?.endsWith('/favicon.ico')) {  // the browser asks for this itself
    errors.push(p.entry.source + ': ' + p.entry.text + (p.entry.url ? ' ' + p.entry.url : ''));
  } else if (m.method === 'Inspector.targetCrashed') errors.push('page crashed');
  listeners[m.method]?.(p);
}

async function connect() {
  // DevTools over a private pipe, not a port: parallel browsers sometimes published a debug port that never accepted us.
  // Messages are JSON separated by NUL bytes.
  let parts = [];
  browser.stdio[4].on('data', chunk => {
    for (let i; (i = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(i + 1)) {
      parts.push(chunk.subarray(0, i));
      const data = Buffer.concat(parts).toString('utf8'); parts = [];
      onMessage({ data });
    }
    if (chunk.length) parts.push(chunk);
  });
  const closed = () => { for (const p of pending.values()) p.rej(new Error('browser connection closed')); pending.clear(); };
  browser.stdio[4].on('close', closed); browser.stdio[4].on('error', closed); browser.stdio[3].on('error', closed);
  let target;
  while (!target) {
    target = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page');
    if (!target) await sleep(30);
  }
  sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
}

// ---- input ----
const NAMED = {
  Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8],
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17], AltLeft: ['Alt', 18],
};
function keyEvent(code, down) {
  let key, vk;
  if (NAMED[code]) [key, vk] = NAMED[code];
  else if (/^Key[A-Z]$/.test(code)) { key = code[3].toLowerCase(); vk = code.charCodeAt(3); }
  else if (/^Digit\d$/.test(code)) { key = code[5]; vk = code.charCodeAt(5); }
  else throw new Error('unknown key code ' + code);
  const text = key.length === 1 ? key : code === 'Enter' ? '\r' : undefined;
  return send('Input.dispatchKeyEvent', {
    type: down ? (text ? 'keyDown' : 'rawKeyDown') : 'keyUp', code, key,
    windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(down && text ? { text, unmodifiedText: text } : {}),
  });
}
const mouse = (type, [x, y], extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) { errors.push('eval threw: ' + exceptionText(r.exceptionDetails)); return undefined; }
  return r.result.value !== undefined ? r.result.value : r.result.type === 'undefined' ? undefined : r.result.description;
}

// Frame intervals are capped at the display rate, so also report how busy the main thread was.
async function cpu(seconds) {
  if (!(seconds > 0)) throw new Error('cpu needs a positive number of seconds');
  const busy = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await send('Performance.enable');
  const a = await busy();
  const s = await evaluate(`new Promise(done => {
    const d = []; let first, last;
    requestAnimationFrame(function f(t) {
      if (first === undefined) first = t; else d.push(t - last);
      last = t;
      if (t - first < ${seconds * 1000}) return requestAnimationFrame(f);
      d.sort((x, y) => x - y);
      done({ frames: d.length, avg: (t - first) / d.length, p95: d[Math.floor(d.length * .95)], worst: d[d.length - 1] });
    });
  })`);
  const b = await busy();
  if (!s) return;
  const pct = k => (100 * (b[k] - a[k]) / (b.Timestamp - a.Timestamp)).toFixed(1) + '%';
  console.log(`cpu ${seconds}s: ${s.frames} frames, avg ${s.avg.toFixed(2)} ms, p95 ${s.p95.toFixed(2)} ms, ` +
    `worst ${s.worst.toFixed(2)} ms, main thread busy ${pct('TaskDuration')} (script ${pct('ScriptDuration')})`);
}

// Fingers keep their identity by target, so lifting one leaves the others down.
const fingers = new Map(); let fingerId = 0;
async function touch(targets) {
  const want = new Map(targets.map(t => [JSON.stringify(t), t]));
  for (const k of [...fingers.keys()]) if (!want.has(k)) {
    const gone = fingers.get(k); fingers.delete(k);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: fingers.size ? [gone] : [] });
  }
  for (const [k, t] of want) if (!fingers.has(k)) {
    const [x, y] = Array.isArray(t) ? t : await evaluate(`(r => [r.x + r.width / 2, r.y + r.height / 2])(document.querySelector(${JSON.stringify(t)}).getBoundingClientRect())`);
    fingers.set(k, { x, y, id: ++fingerId });
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...fingers.values()] });
  }
}

async function drag(finger, [dx, dy]) {
  const f = fingers.get(JSON.stringify(finger));
  if (!f) throw new Error('drag: no finger down on ' + JSON.stringify(finger));
  if (!('x0' in f)) Object.assign(f, { x0: f.x, y0: f.y });
  Object.assign(f, { x: f.x0 + dx, y: f.y0 + dy });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...fingers.values()] });
}

async function runStep(s) {
  if ('wait' in s) await sleep(s.wait);
  else if ('down' in s) await keyEvent(s.down, true);
  else if ('up' in s) await keyEvent(s.up, false);
  else if ('press' in s) { await keyEvent(s.press, true); await sleep(s.ms ?? 50); await keyEvent(s.press, false); }
  else if ('click' in s) {
    await mouse('mouseMoved', s.click);
    await mouse('mousePressed', s.click, { button: 'left', buttons: 1, clickCount: 1 });
    await sleep(50);
    await mouse('mouseReleased', s.click, { button: 'left', clickCount: 1 });
  } else if ('move' in s) await mouse('mouseMoved', s.move);
  else if ('touch' in s) await touch(s.touch);
  else if ('drag' in s) await drag(...s.drag);
  else if ('size' in s) await metrics(...s.size);
  else if ('eval' in s) {
    const v = await evaluate(s.eval);
    console.log('eval ' + s.eval + ' => ' + (v === undefined ? 'undefined' : JSON.stringify(v)));
  } else if ('shot' in s) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const path = join(outDir, String(s.shot).replace(/\.png$/i, '') + '.png');
    writeFileSync(path, Buffer.from(data, 'base64'));
    console.log('shot ' + path);
  } else if ('cpu' in s) await cpu(s.cpu);
  else throw new Error('unknown step ' + JSON.stringify(s));
}

const metrics = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: opt.mobile ? 3 : 1, mobile: !!opt.mobile });

async function run() {
  await connect();
  for (const d of ['Page', 'Runtime', 'Log', 'Inspector']) await send(d + '.enable');
  await metrics(width, height);
  if (opt.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.bringToFront');
  const loaded = new Promise(r => { listeners['Page.loadEventFired'] = r; });
  const nav = await send('Page.navigate', { url });
  if (nav.errorText) throw new Error('navigation failed: ' + nav.errorText);
  await loaded;
  for (const s of steps) await runStep(s);
  await sleep(100);   // let late errors arrive
}

async function close() {
  if (!exited) send('Browser.close', {}, undefined).catch(() => {});
  await Promise.race([gone, sleep(4000)]);
  killTree();
  await Promise.race([gone, sleep(2000)]);
  try { browser.stdio[3].end(); } catch {}
  removeProfile();
}

let code = 0, timer;
try {
  await Promise.race([run(), new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error(`timed out after ${opt.timeout} s`)), opt.timeout * 1000);
  })]);
} catch (e) {
  console.error('shot: ' + e.message);
  code = 2;
}
clearTimeout(timer);
await close();
if (errors.length) {
  console.error(`${errors.length} page error(s):`);
  for (const e of errors.slice(0, 30)) console.error('  ' + e);
  code ||= 1;
}
process.exit(code);
