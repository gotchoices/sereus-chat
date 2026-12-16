/**
 * Run the regression scenarios one after another on one device, and summarize.
 *
 *   node test/gui/regress.mjs [--device <serial>] [--apk <path>] [scenario ...]
 *
 * Scenarios (all when none is named): invite-join, notifier, writes-away. Each runs as its own
 * process with a fresh app and its own cadrons; its whole output is kept in
 * test/gui/out/<run>/<scenario>.log. Exit 0 when every scenario passed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SCENARIOS = {
  'invite-join': 'invite-join.mjs',
  notifier: 'notifier-rig.mjs',
  'writes-away': 'writes-away.mjs',
};

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const device = opt('--device') ?? '6a61c968';
const apk = opt('--apk');
const chosen = args.length ? args : Object.keys(SCENARIOS);
for (const name of chosen) if (!SCENARIOS[name]) { console.error(`no scenario ${name}; known: ${Object.keys(SCENARIOS).join(', ')}`); process.exit(2); }

const run = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(here, 'out', run);
mkdirSync(out, { recursive: true });

if (apk) {
  const adb = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
  console.log(`installing ${apk} on ${device}`);
  const r = spawnSync(adb, ['-s', device, 'install', '-r', apk], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stdout + r.stderr); process.exit(1); }
}

const results = [];
for (const name of chosen) {
  const t0 = Date.now();
  console.log(`\n════ ${name} ════`);
  const file = createWriteStream(join(out, `${name}.log`));
  const child = spawn(process.execPath, [join(here, SCENARIOS[name]), device], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LOG: join(out, `${name}.run.log`) } });
  let text = '';
  for (const s of [child.stdout, child.stderr]) {
    s.setEncoding('utf8').on('data', (d) => { text += d; file.write(d); process.stdout.write(d); });
  }
  const code = await new Promise((r) => child.on('exit', (c) => r(c ?? 1)));
  file.end();
  const lines = text.split('\n').filter((l) => /^(PASS|FAIL|NOTE) /.test(l));
  const aborted = text.match(/ABORTED: (.*)/)?.[1];
  results.push({ name, ok: code === 0, minutes: ((Date.now() - t0) / 60000).toFixed(1), lines, aborted });
}

console.log('\n════════ regression summary ════════');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.minutes} min)${r.aborted ? ` — aborted: ${r.aborted}` : ''}`);
  for (const l of r.lines.filter((x) => !x.startsWith('PASS'))) console.log(`      ${l}`);
}
console.log(`logs: ${out}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
