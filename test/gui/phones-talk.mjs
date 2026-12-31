/**
 * Two phones, one conversation, a photo between them (docs/blobs.md): A invites, B joins and
 * sends a photo from its picker, A opens the conversation and waits for the photo. Phases are
 * timed; each phone's `[conn]` lines say whether its connections went direct (WebRTC) or stayed
 * relayed, and its `[blob]` / `[queue]` lines where the time went.
 *
 *   node test/gui/phones-talk.mjs <A serial> <B serial> [B's display name, default Bob]
 *   HOLD_MS=<ms>   then keep both conversations open that long: every HOLD_EVERY_MS (120 s) B
 *                  sends a text and A times its arrival. Each phone's [ice]/[conn] lines show
 *                  whether the direct (WebRTC) link holds (a WebRTC build of the app).
 *   SKIP_PHOTO=1   B sends a text instead of a photo (a phone whose picker the flow does not know)
 *   HOLD_SLEEP_MS=<ms>  before each hold message, B's app goes to the background (home) for
 *                  that long and comes back: does the direct link drop cleanly and recover?
 *
 * The invitation link is read off A's screen and handed to B; it is never printed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [A, B, PARTNER = 'Bob'] = process.argv.slice(2);
if (!A || !B) { console.error('usage: phones-talk.mjs <A serial> <B serial> [B name]'); process.exit(2); }
const FLOWS = join(dirname(fileURLToPath(import.meta.url)), 'flows');
const ADB = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
const env = { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', PATH: `${process.env.PATH}:${join(homedir(), '.maestro', 'bin')}` };
const t0 = Date.now();
const log = line => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${line}`);
const adb = (d, ...a) => spawnSync(ADB, ['-s', d, ...a], { encoding: 'utf8' }).stdout ?? '';
// Async, so the log collector below keeps running while a flow does.
const flow = (d, file, vars = {}) => new Promise((resolve, reject) => {
  const p = spawn('maestro', ['--device', d, 'test', ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]), join(FLOWS, file)], { env });
  let out = '';
  p.stdout.on('data', c => { out += c; });
  p.on('close', status => (status === 0 ? resolve()
    : reject(new Error(`${file} on ${d}: ${out.split('\n').filter(l => /FAILED/.test(l)).slice(-2).join(' ')}`))));
});
// Each phone's app log, read from its log buffer every 15 s and kept here, so a buffer that
// wraps (5 MiB on the S21) loses nothing. (A logcat streamed over adb dies when Maestro
// restarts adb; one left running on the phone with `-f` writes nothing on the S21.) Lines
// holding a node code or a link are dropped as they are read.
const logDir = mkdtempSync(join(tmpdir(), 'phones-talk-'));
const streams = {};
const dump = d => new Promise(resolve => {
  const p = spawn(ADB, ['-s', d, 'logcat', '-d', '-v', 'time', '-s', 'ReactNativeJS:V']);
  let raw = '';
  p.stdout.on('data', c => { raw += c; });
  p.on('close', () => resolve(raw));
  p.on('error', () => resolve(''));
});
async function collect(d) {
  const s = streams[d];
  for (const line of (await dump(d)).split('\n')) {
    if (!line.trim() || line.startsWith('---------') || s.seen.has(line)) continue;
    s.seen.add(line);
    if (!/sereus-join|https?:\/\/|chat:\/\/invite/.test(line)) s.lines.push(line);
  }
}
function startLog(d) {
  adb(d, 'logcat', '-G', '16M');
  // The app on logd's prune allowlist: a busy app's lines are otherwise dropped ("chatty"),
  // leaving gaps that look like a stalled JS thread.
  const uid = /userId=(\d+)/.exec(adb(d, 'shell', 'dumpsys', 'package', 'org.sereus.chat') ?? '')?.[1];
  if (uid) adb(d, 'logcat', '-P', uid);
  adb(d, 'logcat', '-c');
  streams[d] = { file: join(logDir, `${d}.log`), seen: new Set(), lines: [] };
}
const collector = setInterval(() => { for (const d of Object.keys(streams)) void collect(d); }, 15_000);
async function stopLog(d) {
  await collect(d);
  // Ordered by the timestamp each line starts with.
  writeFileSync(streams[d].file, [...streams[d].lines].sort().join('\n'));
}
const grepLog = (d, re) => (streams[d] && existsSync(streams[d].file) ? readFileSync(streams[d].file, 'utf8') : '').split('\n').map(l => l.match(re)?.[0]).filter(Boolean);

let code = 1;
try {
  for (const d of [A, B]) startLog(d);
  log('A makes an invitation');
  await flow(A, 'rn-invite-show.yaml');
  adb(A, 'shell', 'uiautomator', 'dump', '/sdcard/u.xml');
  const ui = adb(A, 'shell', 'cat', '/sdcard/u.xml');
  const url = ui.match(/text="(https:\/\/[^"]*invite[^"]*#[^"]+)"/)?.[1];
  if (!url) throw new Error("could not read the invitation link off A's screen");
  const token = url.slice(url.indexOf('#') + 1);
  log('B joins');
  const tJoin = Date.now();
  await flow(B, 'rn-join.yaml', { LINK: `chat://invite/${token}` });
  log(`B is in the conversation after ${((Date.now() - tJoin) / 1000).toFixed(1)} s`);
  const tSend = Date.now();
  if (process.env.SKIP_PHOTO === '1') {
    const first = `first-${Date.now().toString(36)}`;
    log('B sends a text');
    await flow(B, 'rn-send-text.yaml', { TEXT: first });
    await flow(A, 'rn-open-partner.yaml', { PARTNER });
    await flow(A, 'rn-see-text.yaml', { TEXT: first });
    log(`A shows B's text ${((Date.now() - tSend) / 1000).toFixed(1)} s after B began`);
  } else {
    log('B sends a photo');
    await flow(B, 'rn-send-photo.yaml');
    log(`B's send returned after ${((Date.now() - tSend) / 1000).toFixed(1)} s; A opens the conversation`);
    await flow(A, 'rn-open-partner.yaml', { PARTNER });
    await flow(A, 'rn-see-attachment.yaml');
    log(`A shows B's photo ${((Date.now() - tSend) / 1000).toFixed(1)} s after B sent it`);
  }
  const hold = Number(process.env.HOLD_MS ?? 0);
  if (hold > 0) {
    const every = Number(process.env.HOLD_EVERY_MS ?? 120_000);
    const end = Date.now() + hold;
    let failed = 0;
    for (let n = 1; Date.now() < end; n++) {
      const text = `hold-${n}-${Date.now().toString(36)}`;
      const sleep = Number(process.env.HOLD_SLEEP_MS ?? 0);
      if (sleep > 0) {
        adb(B, 'shell', 'input', 'keyevent', 'HOME');
        log(`hold ${n}: B in the background for ${sleep / 1000} s`);
        await new Promise(r => setTimeout(r, sleep));
        adb(B, 'shell', 'monkey', '-p', 'org.sereus.chat', '-c', 'android.intent.category.LAUNCHER', '1');
        await new Promise(r => setTimeout(r, 3000));
      }
      const t1 = Date.now();
      try {
        await flow(B, 'rn-send-text.yaml', { TEXT: text });
        const sent = Date.now() - t1;
        await flow(A, 'rn-see-text.yaml', { TEXT: text });
        log(`hold ${n}: B sent in ${(sent / 1000).toFixed(1)} s; A showed it ${((Date.now() - t1) / 1000).toFixed(1)} s after B began`);
      } catch (err) {
        failed++;
        log(`hold ${n}: FAILED after ${((Date.now() - t1) / 1000).toFixed(1)} s: ${err instanceof Error ? err.message : String(err)}`);
      }
      const wait = t1 + every - Date.now();
      if (wait > 0 && Date.now() + wait < end) await new Promise(r => setTimeout(r, wait));
    }
    if (failed) throw new Error(`${failed} hold message(s) did not arrive`);
  }
  code = 0;
} catch (err) {
  log(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  clearInterval(collector);
  for (const d of [A, B]) if (streams[d]) await stopLog(d);
  for (const [name, d] of [['A', A], ['B', B]]) {
    const lines = grepLog(d, /\[(conn|blob|queue)\].*/);
    const ice = grepLog(d, /\[ice\].*/);
    // With HOLD_MS, the WebRTC link's whole history matters, not only its last lines.
    const iceStates = grepLog(d, /^\S+ \S+ .*\[ice\] pc\d+ (connected|disconnected|failed|closed)\b.*/)
      .map(l => l.replace(/ [A-Z]\/ReactNativeJS\(\s*\d+\): /, ' '));
    if (iceStates.length) log(`${name}: ICE state changes:\n    ${iceStates.join('\n    ')}`);
    const trouble = grepLog(d, /.*(rror|arn|fail|refus|timed out).*/i).map(l => l.replace(/^.*ReactNativeJS\(\s*\d+\): /, '')).slice(-6);
    log(`${name} (${d}):\n    ${lines.slice(-8).join('\n    ') || '(no [conn]/[blob]/[queue] lines)'}${ice.length ? `\n  ICE (last 30):\n    ${ice.slice(-30).join('\n    ')}` : ''}${trouble.length ? `\n  warnings/errors:\n    ${trouble.map(t => t.slice(0, 200)).join('\n    ')}` : ''}`);
  }
  log(`full logs: ${logDir}`);
  log(code === 0 ? 'PASS: the photo crossed between the phones' : 'FAIL');
  process.exit(code);
}
