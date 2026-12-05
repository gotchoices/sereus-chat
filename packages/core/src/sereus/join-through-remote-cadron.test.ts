/**
 * A join answered by a real cadron on a server across the internet, the inviter off: what
 * `join-through-cadre-member.test.ts` proves on loopback, against a deployed cadre-host node.
 * Opt-in: it runs only when given the code of a node waiting to be claimed, so `yarn test` skips it.
 *
 * WHY IT EXISTS. Loopback and single-LAN tests cannot see how a server's nodes advertise
 * themselves: every address works there. On a VPS this test found gotchoices/sereus#71: the
 * cadron admits the joiner, then hands it only loopback and private strand-node addresses, and the
 * joiner's copy stays `starting` forever. Run it after a stack change that touches addressing, a
 * cadre-host upgrade, or a change of server. Fixed in sereus 2.0.0 (the cadre-host node must be on
 * 2.0 too); `join-from-another-network.test.ts` is the same case in one process, in `yarn test`.
 *
 * HOW TO RUN.
 *   1. On the server (cadre-host installed), start a node waiting to be claimed and save its code
 *      where the test can read it. The code is a credential: keep it out of logs and chats.
 *        ssh <server> 'node ~/cadre-host/node_modules/@serfab/cadre-host/dist/bin/host.js join --no-qr --no-wait' \
 *          | grep -o 'sereus-join:[^ ]*' > /tmp/node-code.txt
 *   2. Here:
 *        REMOTE_NODE_CODE_FILE=/tmp/node-code.txt yarn workspace @chat/core test:remote-cadron
 *      Add DEBUG='sereus:cadre:formation*,sereus:cadre:peer-dial,sereus:cadre:strand*' for the
 *      stack's side. The `[accept] seed:` lines are the strand addresses the cadron handed out.
 *   3. Remove the node: `host.js node remove <hn_…>` (each run claims a fresh one; a claimed node
 *      cannot be claimed again, `host.js node reset <hn_…>` makes a fresh one in its place).
 *
 * A small server holds one cadre node beside cadre-host: a 1 GB VPS ran out of memory with a
 * second one. Check `free -m` first; the heavy parts of this test run here, not there.
 *
 * Alice, a phone-like party (no listen address, reachable through the relay), claims the node,
 * makes a private invitation (its addresses planned by cadre-client: the cadron's public ones),
 * waits until it is ready to hand out, and stops. Carol, another phone-like party, joins and must
 * then send a message: the join and the first sync, both through the cadron alone. Carol runs
 * with `dev`, so the join logs the strand addresses the cadron handed her and its attach progress.
 *
 * Env: RELAY_ADDR (default relay.sereus.org), SYNC_MS (how long Carol may take to send, default
 * 5 minutes), VISIBILITY (`private`, a closed strand, the default; or `public`, an open one). Never
 * prints the node code or the invitation.
 */
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestParty, until, type TestParty } from '../testing/node-host.js';
import { createDurabilityTracker } from '@serfab/cadre-client/sereus';

const CODE_FILE = process.env.REMOTE_NODE_CODE_FILE;
const RELAY = process.env.RELAY_ADDR ?? '/dns4/relay.sereus.org/tcp/4011/ws/p2p/12D3KooWMD7E7UH4rkCqiFE69n7FNqrKo1Xx3yDUU8JvwtaH39bD';
const SYNC_MS = Number(process.env.SYNC_MS ?? 300_000);
const VISIBILITY = process.env.VISIBILITY === 'public' ? 'public' : 'private';
/**
 * ADMISSION_RETRY=1: Carol's host turns on chat's workaround for gotchoices/sereus#72
 * (`ChatHost.admissionRetry`, cadre-client's `retryStrandAdmission`), as the apps do. Unset, the
 * join shows #72: a closed strand waits for the presenter's 15-minute sweep.
 */
const ADMISSION_RETRY = process.env.ADMISSION_RETRY === '1';
/** How long Alice stays online after the invitation is ready to hand out, before stopping (ms). */
const INVITER_LINGER_MS = Number(process.env.INVITER_LINGER_MS ?? 0);

function value<T>(result: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }): T {
  if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`);
  return result.value;
}
const t0 = Date.now();
const note = (line: string) => process.stderr.write(`[remote cadron +${Math.round((Date.now() - t0) / 1000)}s] ${line}\n`);

describe.skipIf(!CODE_FILE)('a join answered by a cadron on a server, the inviter off', () => {
  let alice: TestParty | undefined, carol: TestParty | undefined;
  afterAll(async () => { await Promise.allSettled([alice?.stop(), carol?.stop()]); });

  it('Carol joins and sends a message with only the remote cadron up', async () => {
    alice = await createTestParty('alice', { relayAddr: RELAY });
    await alice.boot();
    await until(() => alice!.node.getMultiaddrs().length > 0, 'Alice reachable through the relay', 120_000);
    note('Alice is up, reachable through the relay');

    const claimed = await alice.model.cadre.claimNode(readFileSync(CODE_FILE!, 'utf8').trim());
    if (!claimed.ok) throw new Error(`claim: ${claimed.error.kind}: ${claimed.error.message}`);
    const status = value(await alice.model.cadre.status());
    const cadron = status.machines.find(m => !m.thisDevice);
    if (!cadron) throw new Error('the claimed cadron is not on Alice\'s list');
    note(`Alice claimed the cadron ${cadron.peerId}`);

    await until(async () => {
      const plan = await alice!.model.cadrons.bootstrapPlan();
      return plan.ok && plan.value.entries.some(e => e.peerId === cadron.peerId);
    }, "the cadron in Alice's plan", 180_000);

    // A second tracker over Alice's node, for the log: what the app's readiness is reading.
    const probe = createDurabilityTracker(alice.host as never, { pollMs: 1_000 });
    const inv = value(await alice.model.invitations.create({ grantsInviteRight: false, visibility: VISIBILITY }));
    note(VISIBILITY === 'public' ? 'an open strand' : 'a closed strand');
    const strandId = inv.strandId!;
    note(`invitation into strand ${strandId}; it names ${alice.node.decodeInvitation(inv.token).bootstrap.join(', ')}`);
    // The app's own "ready to hand out" (`@serfab/cadre-client` readiness): since the durability
    // workaround (sereus#76), every commit of the new strand and the invitation's control rows held
    // by the cadre.
    const tReady = Date.now();
    await until(() => alice!.model.cadrons.readiness(strandId, { newStrand: inv.newStrand === true }) === 'ready',
      'the invitation ready to hand out', 600_000);
    note(`ready to hand out after ${Date.now() - tReady} ms; strand ${JSON.stringify(probe.strand(strandId))}, `
      + `control ${JSON.stringify(probe.control())}`);
    probe.stop();
    if (INVITER_LINGER_MS > 0) {
      note(`Alice stays on ${INVITER_LINGER_MS} ms more`);
      await new Promise<void>(r => setTimeout(r, INVITER_LINGER_MS));
    }

    await alice.stop();
    alice = undefined;
    note('Alice is off');

    carol = await createTestParty('carol', { relayAddr: RELAY, dev: true, admissionRetry: ADMISSION_RETRY });
    if (ADMISSION_RETRY) note('Carol runs the sereus#72 admission workaround');
    await carol.boot();
    await until(() => carol!.node.getMultiaddrs().length > 0, 'Carol reachable through the relay', 120_000);
    note('Carol is up, reachable through the relay; joining');
    const tJoin = Date.now();
    const joined = await carol.model.invitations.accept(inv.token);
    if (!joined.ok) note(`the join failed: ${joined.error.kind}: ${joined.error.message}`);
    expect(joined.ok).toBe(true);
    note(`Carol joined in ${Date.now() - tJoin} ms${joined.ok && joined.value.opening ? ' (still opening)' : ''}`);

    const tSync = Date.now();
    let last = '';
    try {
      await until(async () => {
        const inst = carol!.node.getStrands().get(strandId);
        const state = `status=${inst?.status ?? 'not-tracked'} database=${!!inst?.database} peers=${inst?.connectedPeers ?? '?'}`;
        if (state !== last) { note(`Carol's copy: ${state}`); last = state; }
        return (await carol!.model.messages.send(strandId, { content: 'hello from Carol', replyToId: null })).ok;
      }, "Carol's first message", SYNC_MS);
    } finally {
      note(`after ${Date.now() - tSync} ms Carol's copy is ${last}`);
    }
    note('Carol sent a message with Alice off: the cadron served the join and the first sync');
  }, 900_000 + SYNC_MS);
});
