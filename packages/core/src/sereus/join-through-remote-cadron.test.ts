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
 * After Carol, Alice opens the app again (the same keys and storage): she must have Carol's
 * messages from the cadron, reply, and Carol must receive the reply.
 *
 * Env: RELAY_ADDR (default relay.sereus.org), SYNC_MS (how long Carol may take to send, default
 * 5 minutes), VISIBILITY (`private`, a closed strand, the default; or `public`, an open one),
 * CADRON_RESTART_CMD (a shell command that restarts the cadron and returns once it is back up;
 * when set, the cadron is restarted after Alice goes and again after Carol's first message, and
 * Carol must then send a second one), CONTROL_BLOCKS_FILE (write Alice's control blocks there as she
 * goes, to name a block a cadron later reports unavailable). Never prints the node code or the invitation.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { controlStorageScope } from '@serfab/cadre-core';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestParty, until, type SavedParty, type TestParty } from '../testing/node-host.js';

const CODE_FILE = process.env.REMOTE_NODE_CODE_FILE;
const RELAY = process.env.RELAY_ADDR ?? '/dns4/relay.sereus.org/tcp/4011/ws/p2p/12D3KooWMD7E7UH4rkCqiFE69n7FNqrKo1Xx3yDUU8JvwtaH39bD';
const SYNC_MS = Number(process.env.SYNC_MS ?? 300_000);
const VISIBILITY = process.env.VISIBILITY === 'public' ? 'public' : 'private';
const RESTART_CMD = process.env.CADRON_RESTART_CMD;
/** Where to write Alice's control blocks (id, collection, type, rev) as she goes: maps a block a cadron later lacks. */
const CONTROL_BLOCKS_FILE = process.env.CONTROL_BLOCKS_FILE;

function value<T>(result: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }): T {
  if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`);
  return result.value;
}
const t0 = Date.now();
const note = (line: string) => process.stderr.write(`[remote cadron +${Math.round((Date.now() - t0) / 1000)}s] ${line}\n`);

/** Restart the cadron through `CADRON_RESTART_CMD`, which returns once it is back. */
function restartCadron(when: string): void {
  note(`restarting the cadron ${when}`);
  const t = Date.now();
  const run = spawnSync('sh', ['-c', RESTART_CMD!], { encoding: 'utf8', timeout: 300_000 });
  if (run.status !== 0) throw new Error(`the cadron restart failed (${run.status}): ${run.stderr || run.stdout}`);
  note(`the cadron is back after ${Date.now() - t} ms${run.stdout.trim() ? `: ${run.stdout.trim()}` : ''}`);
}

/** Send until accepted, noting Carol's copy as it changes. */
async function sendUntilAccepted(carol: TestParty, strandId: string, content: string, label: string): Promise<void> {
  const tSync = Date.now();
  let last = '';
  try {
    await until(async () => {
      const inst = carol.node.getStrands().get(strandId);
      const state = `status=${inst?.status ?? 'not-tracked'} database=${!!inst?.database} peers=${inst?.connectedPeers ?? '?'}`;
      if (state !== last) { note(`Carol's copy: ${state}`); last = state; }
      return (await carol.model.messages.send(strandId, { content, replyToId: null })).ok;
    }, label, SYNC_MS);
  } finally {
    note(`after ${Date.now() - tSync} ms Carol's copy is ${last}`);
  }
}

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

    const inv = value(await alice.model.invitations.create({ grantsInviteRight: false, visibility: VISIBILITY }));
    note(VISIBILITY === 'public' ? 'an open strand' : 'a closed strand');
    const strandId = inv.strandId!;
    note(`invitation into strand ${strandId}; it names ${alice.node.decodeInvitation(inv.token).bootstrap.join(', ')}`);
    // The app's own "ready to hand out" (`@serfab/cadre-client` readiness, sereus 2.1): one of the
    // machines the invitation names reports it can answer a join through it now.
    const tReady = Date.now();
    let lastMissing: string | undefined;
    await until(() => {
      const r = alice!.model.cadrons.readiness(inv.token);
      const missing = r.missing.join(', ');
      if (r.state === 'waiting' && missing !== lastMissing) { lastMissing = missing; note(`waiting: the cadron still lacks ${missing || '(no answer yet)'}`); }
      return r.state === 'ready';
    }, 'the invitation ready to hand out', 600_000);
    note(`ready to hand out after ${Date.now() - tReady} ms`);

    const aliceSaved: SavedParty = alice.saved;
    if (CONTROL_BLOCKS_FILE) {
      const blocks = aliceSaved.scopes.get(controlStorageScope(aliceSaved.partyId))?.blocks;
      const lines: string[] = [];
      if (blocks?.listBlockIds) {
        for await (const id of blocks.listBlockIds()) {
          const latest = (await blocks.getMetadata(id))?.latest;
          const transform = latest ? await blocks.getTransaction(id, latest.actionId) as
            { insert?: { header?: { type?: string; collectionId?: string } } } | undefined : undefined;
          lines.push(JSON.stringify({ id, collection: transform?.insert?.header?.collectionId, type: transform?.insert?.header?.type, rev: latest?.rev }));
        }
      }
      writeFileSync(CONTROL_BLOCKS_FILE, lines.join('\n') + '\n');
      note(`Alice's ${lines.length} control blocks written`);
    }
    await alice.stop();
    alice = undefined;
    note('Alice is off');
    if (RESTART_CMD) restartCadron('before Carol joins');

    carol = await createTestParty('carol', { relayAddr: RELAY, dev: true });
    await carol.boot();
    await until(() => carol!.node.getMultiaddrs().length > 0, 'Carol reachable through the relay', 120_000);
    note('Carol is up, reachable through the relay; joining');
    const tJoin = Date.now();
    const joined = await carol.model.invitations.accept(inv.token);
    if (!joined.ok) note(`the join failed: ${joined.error.kind}: ${joined.error.message}`);
    expect(joined.ok).toBe(true);
    note(`Carol joined in ${Date.now() - tJoin} ms${joined.ok && joined.value.opening ? ' (still opening)' : ''}`);

    await sendUntilAccepted(carol, strandId, 'hello from Carol', "Carol's first message");
    note('Carol sent a message with Alice off: the cadron served the join and the first sync');

    if (RESTART_CMD) {
      restartCadron('after Carol\'s first message');
      await sendUntilAccepted(carol, strandId, 'Carol again, after the restart', "Carol's message after the restart");
      note('Carol sent again after the cadron restarted');
    }

    // Where Carol's own messages stand: `delivered` means another machine (the cadron) holds one.
    const marks = async () => {
      const list = await carol!.model.messages.list(strandId);
      return list.ok ? list.value.filter(m => m.delivery).map(m => `"${m.content}": ${m.delivery!.state}`).join('; ') : list.error.kind;
    };
    try {
      await until(async () => !(await marks()).match(/: (saving|waiting|sending|here)\b/), "Carol's messages delivered", 60_000);
    } catch { /* noted below */ }
    note(`Carol's messages: ${await marks()}`);

    // Alice opens the app again: she catches up from the cadron and answers.
    alice = await createTestParty('alice', { relayAddr: RELAY, from: aliceSaved });
    await alice.boot();
    note('Alice is back');
    const tBack = Date.now();
    const expected = RESTART_CMD ? ['hello from Carol', 'Carol again, after the restart'] : ['hello from Carol'];
    let aliceLast = '';
    await until(async () => {
      const list = await alice!.model.messages.list(strandId);
      const inst = alice!.node.getStrands().get(strandId);
      const state = `status=${inst?.status ?? 'not-tracked'} database=${!!inst?.database} peers=${inst?.connectedPeers ?? '?'} `
        + `messages=${list.ok ? JSON.stringify(list.value.map(m => m.content)) : list.error.kind}`;
      if (state !== aliceLast) { note(`Alice's copy: ${state}`); aliceLast = state; }
      return list.ok && expected.every(text => list.value.some(m => m.content === text));
    }, "Carol's messages on Alice's phone", SYNC_MS);
    note(`Alice has Carol's ${expected.length} message(s) ${Date.now() - tBack} ms after reopening`);
    const tReply = Date.now();
    await until(async () => (await alice!.model.messages.send(strandId, { content: 'hi Carol, Alice here', replyToId: null })).ok,
      "Alice's reply", SYNC_MS);
    note(`Alice replied ${Date.now() - tReply} ms later`);
    const tSeen = Date.now();
    await until(async () => {
      const list = await carol!.model.messages.list(strandId);
      return list.ok && list.value.some(m => m.content === 'hi Carol, Alice here');
    }, "Alice's reply on Carol's phone", SYNC_MS);
    note(`Carol has Alice's reply ${Date.now() - tSeen} ms after it was sent`);
  }, 900_000 + 5 * SYNC_MS + (RESTART_CMD ? 600_000 : 0));
});
