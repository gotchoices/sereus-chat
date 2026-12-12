/**
 * Regression: notices that something arrived (story 44, sereus `docs/design/notifier.md`), end
 * to end on one device. Nobody needs to watch.
 *
 *   node test/gui/notifier-rig.mjs [device]          default 6a61c968 (the S7)
 *   APK=<path>   install it first (the app's data is wiped either way)
 *   QUICK=1      only the core checks (2–4 below)
 *   LOG=<path>   also write the run's lines there
 *
 * The cast, all but the device on this machine:
 *   - the device: the person, with a fresh cadre whose cadron ("recipient") runs the notifier
 *     package from the ser/sereus clone; notices go to a "web address" service, which is the
 *     rig's capture server, so every notice is seen with its time and nothing depends on ntfy;
 *   - serchat: the friend, with a cadron of its own ("sender"), so the strand has four machines
 *     and the friend's writes do not need the device.
 *
 * Checks:
 *   1. A test notice arrives: from the device before notices are on (the cadron's package is idle
 *      until the person turns them on), and through the cadron after.
 *   2. Away from the app, a message brings one notice, within NOTICE_MS.
 *   3. Still away, another brings none (once until the person has looked).
 *   4. Back in the app: the cadron hears it within PRESENCE_MS, and a message brings no notice.
 *   5. A message within seconds of leaving is the person's own: no notice.
 *   6. Away again, later: a notice.
 *   7. Turned off: no notice.
 *   Diagnostic: every send's result (a refused write is the strand's, not the notifier's).
 *
 * Needs the app installed (APK=…), Maestro, serchat built, and the sereus clone built on the
 * notifier branch (cadre-cli and cadre-notifier).
 */
import { join } from 'node:path';
import {
  captureServer, check, Device, log, logTo, note, NOTIFIER_NODE, RELAY_ADDR, sleep, startCadron, startSerchat, summary, until,
} from './lib/rig.mjs';

const DEVICE = process.argv[2] ?? '6a61c968';
const QUICK = !!process.env.QUICK;
if (process.env.LOG) logTo(process.env.LOG);
/** How soon a notice must come once a message is written while away. */
const NOTICE_MS = 30_000;
/** How long to watch for a notice that must not come. */
const QUIET_MS = 30_000;
/** How soon the cadron must hear the device come back. */
const PRESENCE_MS = 15_000;
/** After leaving, longer than the cadron's own-write window (15 s). */
const AWAY_MS = 25_000;

const dev = new Device(DEVICE);

/** Claim a node into the device's cadre by its code, through My network (the code is never printed). */
async function claim(device, code) {
  if (device.flow('rn-enter-node-code.yaml', { CODE: code }) !== 0) throw new Error('could not enter the node code');
  for (let i = 0; i < 10 && !device.texts().some((t) => /^add$/i.test(t)); i++) { device.tapId('cadre-node-code-next'); await sleep(3000); }
  device.tapText('ADD');
}
const stamp = Date.now().toString(36);
const cleanup = [];
let ok = false;

/** Type `url` into the web address field, checking it landed (a tap during a transition is lost). */
async function enterAddress(device, url) {
  for (let i = 0; i < 3; i++) {
    await device.waitFor((xml) => /notifier-field-url/.test(xml), 15_000);
    device.tapId('notifier-field-url');
    await sleep(1500);
    device.type(url);
    await sleep(1500);
    if (device.ui().includes(url)) { device.hideKeyboard(); await sleep(3000); return; }
  }
  throw new Error('could not enter the web address');
}

/** Notices other than tests, since `at`. */
const noticesSince = (cap, at) => cap.since(at).filter((n) => !/^Test:/.test(n.json?.message ?? ''));

try {
  if (process.env.APK) { log('installing the app'); dev.install(process.env.APK); }

  // ── The cast ──
  const cap = await captureServer();
  cleanup.push(() => cap.close());
  // The device reaches the capture server at its own 127.0.0.1 (a test before notices are on is
  // sent from the device itself).
  const capPort = cap.url.match(/:(\d+)\//)[1];
  dev.adb('reverse', `tcp:${capPort}`, `tcp:${capPort}`);
  cleanup.push(async () => { dev.adb('reverse', '--remove', `tcp:${capPort}`); });
  const recipient = await startCadron({
    name: 'recipient',
    extensions: [{ module: NOTIFIER_NODE, options: { graceMs: 500 } }],
    debug: 'sereus:cadre:node-extension-host',
  });
  cleanup.push(() => recipient.stop());
  const senderCadron = await startCadron({ name: 'sender' });
  cleanup.push(() => senderCadron.stop());
  const friend = await startSerchat({ name: 'Friend', cadron: senderCadron });
  cleanup.push(() => friend.stop());
  log(`cadrons up (recipient ${recipient.peerId.slice(-8)}, sender ${senderCadron.peerId.slice(-8)}); serchat claimed the sender`);

  // ── The device: fresh, its cadron claimed ──
  // First-run setup; Maestro misses a tap now and then, so once more from a clean app.
  let setUp = false;
  for (let i = 0; i < 2 && !setUp; i++) {
    dev.wipe();
    setUp = dev.flow('rn-setup.yaml', { NAME: 'Rig', RELAY: encodeURIComponent(RELAY_ADDR) }) === 0;
  }
  if (!setUp) throw new Error('setup flow failed twice');
  await claim(dev, recipient.code());
  if (!await dev.waitFor((xml) => /Machine added/.test(xml), 180_000)) throw new Error('the device did not claim its cadron');
  dev.tapText('OK');
  log('device set up; its cadron claimed');
  // The offer to set notices up (story 44) follows a claim: decline it here, set up below.
  if (await dev.waitFor((xml) => /NOT NOW/i.test(xml), 15_000)) dev.tapText('NOT NOW');

  // ── Notices on, to the capture server ──
  dev.open('chat://machines');
  await dev.waitFor((xml) => /My network/.test(xml), 30_000);
  if (!await dev.scrollToTap('cadre-notifier-setup')) throw new Error(`no notices button in My network; screen: ${dev.texts().slice(0, 8).join(' | ')}`);
  await dev.waitFor((xml) => /notifier-provider-webhook/.test(xml), 15_000);
  dev.tapId('notifier-provider-webhook');
  await enterAddress(dev, cap.url);
  const testNotice = async () => {
    let at = Date.now();
    // A tap while the window is still settling after the keyboard closed is lost: tap again when
    // no answer has come (a second test is harmless).
    const result = (xml) => /Test sent|did not go through|could not/i.test(xml);
    let answered = null;
    for (let i = 0; i < 2 && !answered; i++) {
      await sleep(3000);
      at = Date.now();
      dev.tapId('notifier-test');
      answered = await dev.waitFor(result, i === 0 ? 45_000 : 60_000);
    }
    const got = await until(() => cap.since(at).find((n) => /^Test:/.test(n.json?.message ?? '')), 30_000);
    dev.tapText('OK');
    return { at, got, viaCadron: recipient.seen(/test notice for .*: sent/, at).length > 0 };
  };
  const first = await testNotice();
  check('1a. a test notice before notices are on arrives (from the device)', first.got, first.got ? `${((first.got.at - first.at) / 1000).toFixed(1)} s` : `none; screen: ${dev.texts().slice(0, 6).join(' | ')}`);
  dev.tapId('notifier-save');
  const saved = await dev.waitFor((xml) => /Notifications are on|could not|cannot|reached/i.test(xml), 120_000);
  if (!saved || !/Notifications are on/.test(saved)) throw new Error(`saving the notifier settings failed; screen: ${dev.texts(saved ?? undefined).slice(0, 8).join(' | ')}`);
  dev.tapText('OK');
  log('notices on (a web address: the capture server)');
  if (!await until(async () => (await recipient.extensionState('notifier')) === 'active', 60_000, 2000)) log('the cadron\'s notifier is not active yet');
  // Again, now through the cadron: Change, the same address, Send a test, Back.
  dev.open('chat://machines');
  await dev.waitFor((xml) => /My network/.test(xml), 30_000);
  if (!await dev.scrollToTap('cadre-notifier-setup')) throw new Error(`no notices button in My network; screen: ${dev.texts().slice(0, 8).join(' | ')}`);
  await dev.waitFor((xml) => /notifier-provider-webhook/.test(xml), 15_000);
  dev.tapId('notifier-provider-webhook');
  await enterAddress(dev, cap.url);
  const second = await testNotice();
  check('1b. a test notice once notices are on goes through the cadron', second.got && second.viaCadron, second.got ? `${((second.got.at - second.at) / 1000).toFixed(1)} s${second.viaCadron ? '' : ', but from the device'}` : 'none arrived');
  dev.tapText('Back');
  await sleep(1000);

  // ── The strand: the friend invites, the device joins ──
  const { strandId, token } = await friend.invite();
  if (dev.flow('rn-join.yaml', { LINK: `chat://invite/${token}` }) !== 0) throw new Error('the device did not join');
  const hello = `hello-${stamp}`;
  if (!(await friend.send(strandId, hello)).ok) log('the first message did not go out; continuing');
  log(`strand ${strandId.slice(0, 8)}: four machines (device, its cadron, serchat, its cadron)`);

  const sends = [];
  const send = async (label) => {
    const r = await friend.send(strandId, `${label}-${stamp}`);
    sends.push({ label, ...r });
    if (!r.ok) log(`send ${label} refused: ${r.error}`);
    return { at: Date.now(), ...r };
  };
  const expectNotice = async (name) => {
    const s = await send(name);
    const got = await until(() => noticesSince(cap, s.at)[0], NOTICE_MS);
    return check(name, s.ok && got, !s.ok ? 'the message was not written' : got ? `${((got.at - s.at) / 1000).toFixed(1)} s after the message` : `none within ${NOTICE_MS / 1000} s`);
  };
  const expectQuiet = async (name) => {
    const s = await send(name);
    await sleep(QUIET_MS);
    const got = noticesSince(cap, s.at);
    const why = recipient.seen(/notice skipped .*: (\S+)/, s.at).map((l) => l.text.match(/: (\S+)$/)?.[1]).filter(Boolean);
    return check(name, s.ok && got.length === 0, !s.ok ? 'the message was not written' : got.length ? `${got.length} notice(s)` : `none; skipped: ${[...new Set(why)].join(', ') || '(not evaluated)'}`);
  };

  // ── 2. away: a notice ──
  dev.front();
  await sleep(10_000);
  dev.home();
  await sleep(AWAY_MS);
  await expectNotice('2. away from the app: one notice');

  // ── 3. still away: none ──
  await expectQuiet('3. still away, not looked since: no notice');

  // ── 4. back in the app: heard, and no notice ──
  const backAt = Date.now();
  dev.front();
  const heard = await until(() => recipient.seen(/is in the app/, backAt)[0], PRESENCE_MS);
  check('4a. back in the app: the cadron hears it', heard, heard ? `${((heard.at - backAt) / 1000).toFixed(1)} s` : `not within ${PRESENCE_MS / 1000} s`);
  await sleep(5000);
  await expectQuiet('4b. in the app: no notice');

  if (!QUICK) {
    // ── 5. a message right after leaving: the person's own ──
    dev.home();
    await sleep(3000);
    await expectQuiet('5. within seconds of leaving: no notice (taken as the person\'s own)');

    // ── 6. away, later: a notice ──
    dev.front();
    await sleep(8000);
    dev.home();
    await sleep(AWAY_MS);
    await expectNotice('6. away again: a notice');

    // ── 7. turned off: none ──
    dev.front();
    dev.open('chat://machines');
    await dev.waitFor((xml) => /My network/.test(xml), 30_000);
    await dev.scrollToTap('cadre-notifier-off');
    await sleep(1500);
    dev.tapText('Turn off');
    await dev.waitFor((xml) => /cadre-notifier-setup/.test(xml) && !/cadre-notifier-off/.test(xml), 60_000);
    // The tables reach the cadron after the write: give it time.
    await sleep(15_000);
    dev.home();
    await sleep(AWAY_MS);
    await expectQuiet('7. turned off: no notice');
  }

  const refused = sends.filter((s) => !s.ok);
  note('writes', refused.length ? `${refused.length} of ${sends.length} refused: ${refused.map((s) => s.label.split('.')[0]).join(', ')}` : `all ${sends.length} written`);
  ok = summary();
} catch (err) {
  log(`ABORTED: ${err instanceof Error ? err.message : String(err)}`);
  summary();
} finally {
  for (const c of cleanup.reverse()) await c().catch(() => undefined);
}
process.exit(ok ? 0 : 1);
