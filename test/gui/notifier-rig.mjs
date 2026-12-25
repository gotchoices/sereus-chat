/**
 * Regression: notices that something arrived (story 44, sereus `docs/design/notifier.md`), end
 * to end on one device. Nobody needs to watch.
 *
 *   node test/gui/notifier-rig.mjs [device]          default 6a61c968 (the S7)
 *   APK=<path>   install it first (the app's data is wiped either way)
 *   QUICK=1      only the core checks (2–4 below)
 *   LOG=<path>   also write the run's lines there (and the recipient cadron's, as <path>.recipient)
 *   REPEAT_6=<n> run check 6 (bring the app forward, leave, a message) n times
 *   CADRON_DEBUG=<namespaces>  the recipient cadron's DEBUG (default: extension host, strand activity)
 *   PHONE_LOG=<path>  the app's log (logcat, ReactNativeJS) for the run
 *   SECOND=1     the device claims a second always-on cadron running the notifier: every notice
 *                must come once (from either), and check 8 stops the one that sent and expects
 *                the other to send (sereus#99: one machine of the party does it)
 *   SEREUS=<dir> / CADRE / NOTIFIER  where the cadrons' cadre-cli and notifier come from (lib/rig.mjs)
 *
 * The cast, all but the device on this machine:
 *   - the device: the person, with a fresh cadre whose cadron ("recipient") runs the notifier
 *     package from the ser/sereus clone; notices go to a "web address" service: a fresh ntfy.sh
 *     topic, read back over HTTPS, so every notice is seen with its time;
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
 *   8. (SECOND) The cadron that sent the last notice is stopped: the other sends the next one.
 *   Diagnostic: every send's result (a refused write is the strand's, not the notifier's).
 *
 * Needs the app installed (APK=…), Maestro, serchat built, and the sereus clone built on the
 * notifier branch (cadre-cli and cadre-notifier).
 */
import { join } from 'node:path';
import {
  check, claimCadron, Device, log, logTo, note, NOTIFIER_NODE, ntfyCapture, setUpDevice, sleep, startCadron, startSerchat, summary, until,
} from './lib/rig.mjs';

const DEVICE = process.argv[2] ?? '6a61c968';
const QUICK = !!process.env.QUICK;
const SECOND = !!process.env.SECOND;
/** With two cadrons, how long after a notice to keep counting for a duplicate. */
const DUPLICATE_MS = 20_000;
/** With two cadrons and the one that sent stopped, how long the other may take. */
const STOPPED_MS = 180_000;
if (process.env.LOG) logTo(process.env.LOG);
/** How soon a notice must come once a message is written while away. */
const NOTICE_MS = 30_000;
/** How long to watch for a notice that must not come. */
const QUIET_MS = 30_000;
/** How soon the cadron must hear the device come back. */
const PRESENCE_MS = 15_000;
/** How long after turning off before nothing more may be sent (the deletion is a queued write). */
const TURN_OFF_SETTLE_MS = Number(process.env.TURN_OFF_SETTLE_MS ?? 240_000);
/** After leaving, longer than the cadron's own-write window (15 s). */
const AWAY_MS = 25_000;

const dev = new Device(DEVICE);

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
  cleanup.push(dev.keepAwake());
  if (process.env.APK) { log('installing the app'); dev.install(process.env.APK); }

  // ── The cast ──
  // Notices go to a fresh ntfy.sh topic, read back over HTTPS (sereus 2.5 sends only to public
  // https hosts, so a local capture server cannot stand in).
  const cap = await ntfyCapture();
  cleanup.push(() => cap.close());
  const notifierCadron = (name) => startCadron({
    name,
    // `slotMs` is how long a machine waits for the one ranked above it (cadre-task, sereus#99); it
    // must cover replication between the cadrons, through the relay here. The package's default
    // (4 s) unless RIG_SLOT_MS says otherwise; under 2 s the cadron warns at start.
    extensions: [{ module: NOTIFIER_NODE, options: process.env.RIG_SLOT_MS ? { slotMs: Number(process.env.RIG_SLOT_MS) } : {} }],
    debug: process.env.CADRON_DEBUG ?? 'sereus:cadre:node-extension-host,sereus:cadre:strand-activity,sereus:cadre:task*',
  });
  const recipient = await notifierCadron('recipient');
  cleanup.push(() => recipient.stop());
  // The device's cadrons that run the notifier: one, or two with SECOND.
  const mine = [recipient];
  if (SECOND) {
    const second = await notifierCadron('recipient2');
    cleanup.push(() => second.stop());
    mine.push(second);
  }
  /** Which of the device's cadrons logged sending a notice since `at`. */
  const sentBy = (at) => mine.filter((c) => c.seen(/notice sent to /, at).length).map((c) => c.name);
  // Each notifier cadron's own account (its presence reports and decisions), beside the run's log:
  // <LOG>.recipient, and <LOG>.recipient2 with SECOND.
  if (process.env.LOG) {
    cleanup.push(async () => {
      const { writeFileSync } = await import('node:fs');
      for (const c of mine) writeFileSync(`${process.env.LOG}.${c.name}`, c.lines.map((l) => `${new Date(l.at).toISOString()} ${l.text}`).join('\n'));
    });
  }
  const senderCadron = await startCadron({ name: 'sender' });
  cleanup.push(() => senderCadron.stop());
  const friend = await startSerchat({ name: 'Friend', cadron: senderCadron });
  cleanup.push(() => friend.stop());
  log(`cadrons up (recipient ${recipient.peerId.slice(-8)}, sender ${senderCadron.peerId.slice(-8)}); serchat claimed the sender`);

  // ── The device: fresh, its cadron claimed ──
  await setUpDevice(dev, { name: 'Rig', cadron: recipient });
  for (const c of mine.slice(1)) await claimCadron(dev, c);
  log(`device set up; ${mine.length === 1 ? 'its cadron' : `its ${mine.length} cadrons`} claimed`);
  if (process.env.PHONE_LOG) {
    // Streamed, not dumped, and restarted when it ends: a Maestro flow clears the buffer.
    const { spawn } = await import('node:child_process');
    const { createWriteStream } = await import('node:fs');
    const { homedir } = await import('node:os');
    const { join } = await import('node:path');
    const adb = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
    const out = createWriteStream(process.env.PHONE_LOG);
    let cat = null;
    let stopped = false;
    const stream = () => {
      cat = spawn(adb, ['-s', DEVICE, 'logcat', '-v', 'time', 'ReactNativeJS:V', '*:S'], { stdio: ['ignore', 'pipe', 'ignore'] });
      cat.stdout.setEncoding('utf8').on('data', (d) => out.write(d.split('\n').filter((l) => !/sereus-join|https?:\/\/|chat:\/\/invite/.test(l)).join('\n')));
      cat.on('exit', () => { if (!stopped) setTimeout(stream, 500); });
    };
    stream();
    cleanup.push(async () => { stopped = true; cat?.kill(); out.end(); });
  }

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
    return { at, got, viaCadron: mine.some((c) => c.seen(/test notice for .*: sent/, at).length > 0) };
  };
  const first = await testNotice();
  check('1a. a test notice before notices are on arrives (from the device)', first.got, first.got ? `${((first.got.at - first.at) / 1000).toFixed(1)} s` : `none; screen: ${dev.texts().slice(0, 6).join(' | ')}`);
  dev.tapId('notifier-save');
  const saved = await dev.waitFor((xml) => /Notifications are on|could not|cannot|reached/i.test(xml), 120_000);
  if (!saved || !/Notifications are on/.test(saved)) throw new Error(`saving the notifier settings failed; screen: ${dev.texts(saved ?? undefined).slice(0, 8).join(' | ')}`);
  dev.tapText('OK');
  log('notices on (a web address: a fresh ntfy.sh topic)');
  // The cadron starts the package once the party's new extension row reaches it through the
  // control database (its activation pass also retries every 60 s): a precondition, timed.
  const savedAt = Date.now();
  const activeAt = await until(async () => ((await Promise.all(mine.map((c) => c.extensionState('notifier')))).every((st) => st === 'active') ? Date.now() : null), 300_000, 2000);
  note('cadron notifier active', activeAt ? `${((activeAt - savedAt) / 1000).toFixed(1)} s after notices were turned on` : 'not within 300 s');
  if (!activeAt) throw new Error('the cadron\'s notifier did not become active');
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
  const expectNotice = async (name, waitMs = NOTICE_MS) => {
    const s = await send(name);
    const got = await until(() => noticesSince(cap, s.at)[0], waitMs);
    // A missing notice the cadron tried to send says why (a service refusing it, say).
    const failed = got ? [] : mine.flatMap((c) => c.seen(/notice to .* failed: /, s.at)).map((l) => l.text.replace(/^.*failed: /, ''));
    let extra = '';
    let once = true;
    if (got && SECOND) {
      // Two cadrons run the notifier: one of them sends, once.
      await sleep(DUPLICATE_MS);
      const all = noticesSince(cap, s.at);
      once = all.length === 1;
      extra = `; ${all.length} notice(s) in ${DUPLICATE_MS / 1000 + (got.at - s.at) / 1000 | 0} s, sent by ${sentBy(s.at).join(' and ') || '(no log line)'}`;
    }
    check(name, s.ok && got && once, !s.ok ? 'the message was not written' : got ? `${((got.at - s.at) / 1000).toFixed(1)} s after the message${extra}` : `none within ${waitMs / 1000} s${failed.length ? `; the cadron's send failed: ${failed[0]}` : ''}`);
    return { ok: !!(s.ok && got && once), at: s.at };
  };
  const expectQuiet = async (name) => {
    const s = await send(name);
    await sleep(QUIET_MS);
    const got = noticesSince(cap, s.at);
    // Up to 3.0 a repeat is "notice skipped …: already-notified"; on cadre-task (sereus#99) it is
    // "notice for … already sent since its last visit".
    const why = mine.flatMap((c) => c.seen(/notice skipped .*: (\S+)|notice for .* already sent/, s.at))
      .map((l) => (/already sent/.test(l.text) ? 'already-notified' : l.text.match(/: (\S+)$/)?.[1])).filter(Boolean);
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
  const heard = await until(() => mine.map((c) => c.seen(/is in the app/, backAt)[0]).find(Boolean), PRESENCE_MS);
  check('4a. back in the app: the cadron hears it', heard, heard ? `${((heard.at - backAt) / 1000).toFixed(1)} s` : `not within ${PRESENCE_MS / 1000} s`);
  await sleep(5000);
  await expectQuiet('4b. in the app: no notice');

  if (!QUICK) {
    // ── 5. a message right after leaving: the person's own ──
    dev.home();
    await sleep(3000);
    await expectQuiet('5. within seconds of leaving: no notice (taken as the person\'s own)');

    // ── 6. away, later: a notice (REPEAT_6=n runs the cycle n times, to catch an intermittent miss) ──
    for (let i = 0; i < Number(process.env.REPEAT_6 ?? 1); i++) {
      dev.front();
      await sleep(8000);
      dev.home();
      await sleep(AWAY_MS);
      await expectNotice(`6${process.env.REPEAT_6 ? `.${i + 1}` : ''}. away again: a notice`);
    }

    // ── 8. (SECOND) the cadron that sent stops: the other sends ──
    if (SECOND) {
      dev.front();
      await sleep(8000);
      dev.home();
      await sleep(AWAY_MS);
      const before = await expectNotice('8a. away, both cadrons up: one notice');
      const sender = mine.find((c) => sentBy(before.at).includes(c.name));
      if (!sender) {
        check('8b. the cadron that sent is stopped: the other sends', false, 'no cadron logged sending 8a');
      } else {
        await sender.stop();
        log(`stopped ${sender.name}, which sent 8a`);
        dev.front();
        await sleep(8000);
        dev.home();
        await sleep(AWAY_MS);
        // The stopped machine is still a member, ranked as before: the other waits out its turn.
        const after = await expectNotice(`8b. ${sender.name} stopped: the other sends (within ${STOPPED_MS / 1000} s)`, STOPPED_MS);
        note('8b sender', sentBy(after.at).join(' and ') || '(no log line)');
      }
    }

    // ── 7. turned off: none ──
    dev.front();
    dev.open('chat://machines');
    await dev.waitFor((xml) => /My network/.test(xml), 30_000);
    await dev.scrollToTap('cadre-notifier-off');
    await sleep(1500);
    dev.tapText('Turn off');
    await dev.waitFor((xml) => /cadre-notifier-setup/.test(xml) && !/cadre-notifier-off/.test(xml), 60_000);
    // Turning off is a queued write to the cadre's tables, and the cadron sends until the deletion
    // reaches it: accepted (sereus docs/cadre/notifier.md, limits). On the S7 that took over 2
    // minutes, so the check waits TURN_OFF_SETTLE_MS before asking that nothing more is sent.
    await sleep(TURN_OFF_SETTLE_MS);
    dev.home();
    await sleep(AWAY_MS);
    await expectQuiet(`7. turned off (${TURN_OFF_SETTLE_MS / 1000} s ago): no notice`);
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
