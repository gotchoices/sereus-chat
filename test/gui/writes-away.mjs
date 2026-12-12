/**
 * Regression and measurement: can a friend write to a person whose phone has left the app?
 *
 *   node test/gui/writes-away.mjs [device]          default 6a61c968 (the S7)
 *   OFFSETS=15,45,90,180,300   seconds after leaving at which each friend writes
 *   DOZE=1      after leaving, as a phone in a pocket: on battery, screen off, Doze forced
 *               (adb; undone at the end)
 *
 * A strand's write needs `ceil(machines × 0.75)` approvals (sereus
 * `docs/cadre/control-replication.md` → "Why a strand's default cluster size is 4"): 3 of 3, but 3
 * of 4. So a two-person strand where only the person has a cadron (their phone, their cadron, the
 * friend's device: three machines) can be written only while the person's phone answers; with a
 * cadron on the friend's side too (four), one machine may be away.
 *
 * The cast: the device (the person) with a cadron; two serchat friends, "Four" with a cadron of
 * its own and "Three" without, each in a strand with the device. The device leaves the app, and
 * both friends write at each offset.
 *
 * Checks: every write in the four-machine strand succeeds. The three-machine strand's results
 * are reported (a note): until when the phone kept answering. The device's lifecycle lines
 * (background-connected, hibernating) are logged beside them.
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { check, Device, log, logTo, note, setUpDevice, sleep, startCadron, startSerchat, summary } from './lib/rig.mjs';

const DEVICE = process.argv[2] ?? '6a61c968';
const OFFSETS = (process.env.OFFSETS ?? '15,45,90,180,300').split(',').map(Number);
if (process.env.LOG) logTo(process.env.LOG);
const dev = new Device(DEVICE);
const stamp = Date.now().toString(36);
const cleanup = [];
let ok = false;

try {
  const mine = await startCadron({ name: 'person' });
  cleanup.push(() => mine.stop());
  const theirs = await startCadron({ name: 'four' });
  cleanup.push(() => theirs.stop());
  const four = await startSerchat({ name: 'Four', cadron: theirs, port: 9310 });
  cleanup.push(() => four.stop());
  const three = await startSerchat({ name: 'Three', port: 9311 });
  cleanup.push(() => three.stop());
  log('cadrons and both friends up');

  await setUpDevice(dev, { name: 'Person', cadron: mine });
  log('device set up; its cadron claimed');

  const strands = {};
  for (const [label, friend] of [['four', four], ['three', three]]) {
    const { strandId, token } = await friend.invite();
    if (dev.flow('rn-join.yaml', { LINK: `chat://invite/${token}` }) !== 0) throw new Error(`the device did not join ${label}'s strand`);
    const first = await friend.send(strandId, `hello-${label}-${stamp}`);
    log(`${label}: strand ${strandId.slice(0, 8)} joined; first message ${first.ok ? 'written' : `refused (${first.error})`}`);
    strands[label] = strandId;
  }

  // The device's lifecycle, as it reports it.
  const adb = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
  dev.adb('logcat', '-c');
  const logcat = spawn(adb, ['-s', DEVICE, 'logcat', '-v', 'epoch', 'ReactNativeJS:I', '*:S'], { stdio: ['ignore', 'pipe', 'ignore'] });
  cleanup.push(async () => { logcat.kill(); });
  const lifecycle = [];
  logcat.stdout.setEncoding('utf8').on('data', (d) => {
    for (const line of d.split('\n')) {
      const m = line.match(/^\s*(\d+)\.\d+.*lifecycle: (.+)$/);
      if (m) lifecycle.push({ at: Number(m[1]) * 1000, state: m[2].trim() });
    }
  });

  dev.front();
  await sleep(15_000);
  const leftAt = Date.now();
  dev.home();
  log('the device left the app');
  if (process.env.DOZE) {
    cleanup.push(async () => {
      dev.adb('shell', 'dumpsys', 'deviceidle', 'unforce');
      dev.adb('shell', 'dumpsys', 'battery', 'reset');
      dev.awake();
    });
    dev.adb('shell', 'dumpsys', 'battery', 'unplug');
    dev.adb('shell', 'input', 'keyevent', '223');
    await sleep(2000);
    dev.adb('shell', 'dumpsys', 'deviceidle', 'force-idle');
    log(`as in a pocket: on battery, screen off, Doze (${dev.adb('shell', 'dumpsys', 'deviceidle', 'get', 'deep').trim()})`);
  }

  const results = { four: [], three: [] };
  for (const offset of OFFSETS) {
    const wait = leftAt + offset * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    const [a, b] = await Promise.all([
      four.send(strands.four, `four-at-${offset}-${stamp}`),
      three.send(strands.three, `three-at-${offset}-${stamp}`),
    ]);
    results.four.push({ offset, ...a });
    results.three.push({ offset, ...b });
    const state = lifecycle.filter((l) => l.at <= Date.now()).pop()?.state ?? '?';
    log(`+${offset}s: four ${a.ok ? `written (${a.ms} ms)` : 'refused'}, three ${b.ok ? `written (${b.ms} ms)` : 'refused'}; device: ${state}`);
  }

  const fourFailed = results.four.filter((r) => !r.ok);
  check('four machines: every write while the phone is away succeeds', fourFailed.length === 0,
    fourFailed.length ? `refused at ${fourFailed.map((r) => `+${r.offset}s`).join(', ')}: ${fourFailed[0].error}` : `${results.four.length} of ${results.four.length}`);
  const lastOk = results.three.filter((r) => r.ok).pop();
  const firstRefused = results.three.find((r) => !r.ok);
  note('three machines', `${results.three.map((r) => `+${r.offset}s ${r.ok ? 'ok' : 'refused'}`).join(', ')}${firstRefused ? ` — first refusal: ${firstRefused.error.slice(0, 120)}` : ''}${lastOk ? '' : ' — none written'}`);
  note('device lifecycle', lifecycle.filter((l) => l.at >= leftAt).map((l) => `+${Math.round((l.at - leftAt) / 1000)}s ${l.state}`).join(', ') || 'no changes logged');
  ok = summary();
} catch (err) {
  log(`ABORTED: ${err instanceof Error ? err.message : String(err)}`);
  summary();
} finally {
  for (const c of cleanup.reverse()) await c().catch(() => undefined);
}
process.exit(ok ? 0 : 1);
