// Render every sound through the real WebAudio graph (OfflineAudioContext in headless Edge) and check levels.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const edge = process.env.PA_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
if (!existsSync(edge)) { console.log('skipped: no Edge'); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), 'pa-audio-'));
try {
  const lib = pathToFileURL(fileURLToPath(new URL('../shared/audio.js', import.meta.url))).href;
  writeFileSync(join(dir, 'r.html'), `<!DOCTYPE html><script src="${lib}"></script><script>
    async function render(fn) {
      const c = new OfflineAudioContext(1, 44100 * 1.5, 44100);
      PA.Audio.muted = false;
      PA.Audio._attach(c);
      fn();
      const d = (await c.startRendering()).getChannelData(0);
      let peak = 0, bad = 0, step = 0, prev = 0;
      for (const v of d) {
        if (!Number.isFinite(v)) bad++;
        peak = Math.max(peak, Math.abs(v)); step = Math.max(step, Math.abs(v - prev)); prev = v;
      }
      return { peak, bad, step, tail: Math.abs(d[d.length - 1]) };
    }
    async function all() {
      const out = {};
      for (const n of PA.Audio.names) for (const p of [0, 1]) out[n + ' ' + p] = await render(() => PA.Audio.play(n, p));
      for (const m of ['trolley', 'winch']) out['motor ' + m] = await render(() => PA.Audio.motor(m, 1));
      out['everything'] = await render(() => {
        for (const n of PA.Audio.names) PA.Audio.play(n, 1);
        PA.Audio.motor('trolley', 1); PA.Audio.motor('winch', 1);
      });
      return out;
    }
  </script>`);
  writeFileSync(join(dir, 's.json'), '[{"eval":"all()"}]');
  const shot = fileURLToPath(new URL('../tools/shot.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [shot, join(dir, 'r.html'), '--out', dir, '--script', join(dir, 's.json')],
    { encoding: 'utf8', timeout: 55_000 });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const results = JSON.parse(r.stdout.slice(r.stdout.indexOf('=> ') + 3));
  for (const [name, s] of Object.entries(results)) {
    console.log(`${name.padEnd(14)} peak ${s.peak.toFixed(3)}  max step ${s.step.toFixed(3)}`);
    assert.strictEqual(s.bad, 0, name + ': NaN/Infinity');
    assert(s.peak >= 0.02 && s.peak <= 1, `${name}: peak ${s.peak}`);
    if (!name.startsWith('motor') && name !== 'everything') assert(s.tail < 0.001, name + ': does not end silent');
  }
  assert.strictEqual(Object.keys(results).length, 19);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('audio render ok');
