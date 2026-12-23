#!/usr/bin/env node
// Run tests/*.cjs and tests/*.test.mjs as parallel child processes.   node tools/test.mjs [name-substring ...]
// Files with "timing" in the name run one at a time after the rest, so other tests do not distort them.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMEOUT = 60_000;
const LIMIT = Math.max(1, Math.floor(availableParallelism() / 2));
const MAX_OUTPUT = 20_000;   // per failing test, keeps the end where the error usually is

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tests');
const filters = process.argv.slice(2);
const files = (existsSync(dir) ? readdirSync(dir) : [])
  .filter(f => f.endsWith('.cjs') || f.endsWith('.test.mjs'))
  .filter(f => !filters.length || filters.some(s => f.includes(s)))
  .sort();
if (!files.length) { console.error('no tests found'); process.exit(1); }

const run = file => new Promise(done => {
  const t0 = performance.now();
  let out = '', timedOut = false;
  const child = spawn(process.execPath, [join(dir, file)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const take = d => { out = (out + d).slice(-MAX_OUTPUT); };
  child.stdout.setEncoding('utf8').on('data', take);
  child.stderr.setEncoding('utf8').on('data', take);
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, TIMEOUT);
  const finish = code => {
    clearTimeout(timer);
    const r = { file, ok: code === 0 && !timedOut, secs: (performance.now() - t0) / 1000, out, timedOut, code };
    console.log(`${r.ok ? 'pass' : 'FAIL'}  ${r.secs.toFixed(1).padStart(5)}s  ${file}${timedOut ? '  (timeout)' : ''}`);
    done(r);
  };
  child.on('error', e => { take(e.message); finish(1); });
  child.on('close', finish);
});

const t0 = performance.now();
const results = [];
const queue = files.filter(f => !f.includes('timing'));
await Promise.all(Array.from({ length: LIMIT }, async () => {
  while (queue.length) results.push(await run(queue.shift()));
}));
for (const f of files.filter(f => f.includes('timing'))) results.push(await run(f));

const failed = results.filter(r => !r.ok);
for (const r of failed) {
  console.log(`\n---- ${r.file} (${r.timedOut ? 'timed out' : 'exit ' + r.code}) ----`);
  console.log(r.out.trimEnd() || '(no output)');
}
console.log(`\n${results.length - failed.length}/${results.length} passed in ${((performance.now() - t0) / 1000).toFixed(1)}s` +
  ` (${LIMIT} at a time)`);
process.exit(failed.length ? 1 : 0);
