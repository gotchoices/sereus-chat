/**
 * Regression: invitations and joining, both ways, and a join answered while the inviter's phone
 * is away (stories 03, 04 and the cadron invitation path).
 *
 *   node test/gui/invite-join.mjs [device]          default 6a61c968 (the S7)
 *
 * The cast: the device (the person) with a cadron; serchat (the friend) with a cadron of its own,
 * so every strand here has four machines and a write never waits for an absent phone.
 *
 * Checks:
 *   1. The friend invites; the device joins; a message each way arrives.
 *   2. The device invites; the friend joins while the device is in the app; a message each way.
 *   3. The device invites and leaves the app; the friend joins, answered by the device's cadron;
 *      the friend's message is on the device when it comes back.
 */
import { check, Device, log, logTo, setUpDevice, sleep, startCadron, startSerchat, summary, until } from './lib/rig.mjs';

const DEVICE = process.argv[2] ?? '6a61c968';
if (process.env.LOG) logTo(process.env.LOG);
const dev = new Device(DEVICE);
const stamp = Date.now().toString(36);
/** How long a message may take to show on the other side. */
const ARRIVE_MS = 90_000;
const cleanup = [];
let ok = false;

const secs = (from, to) => `${((to - from) / 1000).toFixed(1)} s`;

/** The friend sees `text` (its bridge records first sight on an armed strand). */
async function friendSees(friend, text, ms) {
  const at = await until(() => friend.seen(text), ms, 1000);
  return at ? Number(at) || Date.now() : null;
}

try {
  const mine = await startCadron({ name: 'person' });
  cleanup.push(() => mine.stop());
  const theirs = await startCadron({ name: 'friend' });
  cleanup.push(() => theirs.stop());
  const friend = await startSerchat({ name: 'Friend', cadron: theirs });
  cleanup.push(() => friend.stop());
  await setUpDevice(dev, { name: 'Person', cadron: mine });
  log('device and friend set up, each with a cadron');

  // ── 1. the friend invites ──
  {
    const { strandId, token } = await friend.invite();
    const t0 = Date.now();
    const joined = dev.flow('rn-join.yaml', { LINK: `chat://invite/${token}` }) === 0;
    check('1a. the device joins the friend\'s strand', joined, joined ? secs(t0, Date.now()) : 'the join flow failed');
    if (joined) {
      const mine1 = `device-says-${stamp}`;
      const t1 = Date.now();
      await dev.say(strandId, mine1);
      const seen = await friendSees(friend, mine1, ARRIVE_MS);
      check('1b. the device\'s message reaches the friend', seen, seen ? secs(t1, Date.now()) : `not within ${ARRIVE_MS / 1000} s`);
      const theirs1 = `friend-says-${stamp}`;
      const t2 = Date.now();
      const sent = await friend.send(strandId, theirs1);
      const shown = sent.ok && await dev.sees(strandId, theirs1, ARRIVE_MS);
      check('1c. the friend\'s message shows on the device', shown, !sent.ok ? `not written: ${sent.error}` : shown ? secs(t2, shown) : `not within ${ARRIVE_MS / 1000} s`);
    }
  }

  // ── 2. the device invites, the friend joins while the device looks ──
  {
    const link = await dev.makeInvitation();
    const t0 = Date.now();
    let strandId = null;
    try { strandId = await friend.accept(link); } catch (err) { log(`accept failed: ${err instanceof Error ? err.message : err}`); }
    check('2a. the friend joins the device\'s strand', strandId, strandId ? secs(t0, Date.now()) : 'the join failed');
    if (strandId) {
      await friend.arm(strandId);
      const theirs2 = `friend-joined-${stamp}`;
      const t1 = Date.now();
      const sent = await friend.send(strandId, theirs2);
      const shown = sent.ok && await dev.sees(strandId, theirs2, ARRIVE_MS);
      check('2b. the friend\'s message shows on the device', shown, !sent.ok ? `not written: ${sent.error}` : shown ? secs(t1, shown) : `not within ${ARRIVE_MS / 1000} s`);
      const mine2 = `device-answers-${stamp}`;
      const t2 = Date.now();
      await dev.say(strandId, mine2);
      const seen = await friendSees(friend, mine2, ARRIVE_MS);
      check('2c. the device\'s answer reaches the friend', seen, seen ? secs(t2, Date.now()) : `not within ${ARRIVE_MS / 1000} s`);
    }
  }

  // ── 3. the device invites and leaves; its cadron answers ──
  {
    const link = await dev.makeInvitation();
    dev.home();
    log('the device left the app; waiting 60 s before the friend joins');
    await sleep(60_000);
    const t0 = Date.now();
    let strandId = null;
    try { strandId = await friend.accept(link); } catch (err) { log(`accept failed: ${err instanceof Error ? err.message : err}`); }
    check('3a. the friend joins while the device is away (answered by its cadron)', strandId, strandId ? secs(t0, Date.now()) : 'the join failed');
    if (strandId) {
      await friend.arm(strandId);
      const theirs3 = `while-away-${stamp}`;
      const sent = await friend.send(strandId, theirs3);
      check('3b. the friend writes while the device is away', sent.ok, sent.ok ? `${sent.ms} ms` : sent.error);
      await sleep(10_000);
      const t1 = Date.now();
      dev.front();
      const shown = sent.ok && await dev.sees(strandId, theirs3, 180_000);
      check('3c. back in the app, the device has it', shown, shown ? `${secs(t1, shown)} after coming back` : 'not within 180 s');
    }
  }

  ok = summary();
} catch (err) {
  log(`ABORTED: ${err instanceof Error ? err.message : String(err)}`);
  summary();
} finally {
  for (const c of cleanup.reverse()) await c().catch(() => undefined);
}
process.exit(ok ? 0 : 1);
