/**
 * A join answered by a cadron that is reachable only by its public name, for a joiner on another
 * network: gotchoices/sereus#71 in one process. Expected to fail until #71 is fixed.
 *
 * On loopback every address a node advertises is dialable, so `join-through-cadre-member.test.ts`
 * cannot see how a server advertises itself. Here the joiner's connection gater models another
 * network: Carol may dial names (`/dns4/…`), never a raw interface address (`/ip4/…`, `/ip6/…`).
 * `localhost` stands in for the server's public name, and the relay is "public" too.
 *
 * The cadre member is shaped like a cadre-host node on a VPS: its control node declares its public
 * name with its fixed port (`appendAnnounceAddrs`, as cadre-host passes its DDNS name), and it holds
 * no relay reservation. Alice claims it, invites, waits until it is ready to hand out, and stops.
 * Carol joins through an invitation naming the member's public address, which formation reaches.
 * The strand addresses the member hands her are its strand node's interface addresses only, so she
 * can dial none of them, and her copy never syncs.
 *
 * The admission must pass. When the second test starts passing too, `it.fails` fails: #71 is fixed
 * upstream. Drop the `.fails`, and rerun `join-through-remote-cadron.test.ts` against a real server.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestParty, startRelay, until, type TestParty } from '../testing/node-host.js';
import { claimCadreMember, type CadreMember } from '../testing/cadre-member.js';

const PUBLIC_NAME = 'localhost';
/** How long Carol gets to send once she has joined; the member answers on loopback in seconds. */
const SYNC_MS = 45_000;

const t0 = Date.now();
const note = (line: string) => process.stderr.write(`[another network +${Math.round((Date.now() - t0) / 1000)}s] ${line}\n`);
const isInterfaceAddr = (addr: string) => /^\/ip[46]\//.test(addr);

describe('a join from another network, answered by a cadron reachable only by its public name', () => {
  let relay: Awaited<ReturnType<typeof startRelay>>;
  let relayAddr: string;
  let alice: TestParty | undefined, carol: TestParty | undefined;
  let member: CadreMember;

  beforeAll(async () => {
    relay = await startRelay();
    // The relay is on the public side as well: Carol reaches it by name.
    relayAddr = relay.addr.replace(/^\/ip4\/127\.0\.0\.1\//, `/dns4/${PUBLIC_NAME}/`);
    alice = await createTestParty('alice', { relayAddr });
    await alice.boot();
    await until(() => alice!.node.getMultiaddrs().length > 0, 'Alice reachable');
    member = await claimCadreMember(relayAddr, alice, note, { publicName: PUBLIC_NAME, relay: false });
  }, 300_000);
  afterAll(async () => {
    await Promise.allSettled([alice?.stop(), carol?.stop(), member?.stop()]);
    await relay?.stop();
  });

  let strandId = '';
  const refused = new Set<string>();

  // Must pass: formation reaches the member by its public name, and admits Carol.
  it('Carol is admitted with Alice off', async () => {
    const held = new Set<string>();
    alice!.node.on('strand:commit-durability', d => { if (d.heldElsewhere) held.add(d.strandId); });
    alice!.node.on('strand:commit-held', d => { held.add(d.strandId); });
    const inv = await alice!.model.invitations.create({ grantsInviteRight: false, visibility: 'private' });
    if (!inv.ok) throw new Error(`invitation: ${inv.error.kind}: ${inv.error.message}`);
    strandId = inv.value.strandId!;
    await until(() => held.has(strandId), 'a commit of the strand held by the member', 180_000);

    // The invitation names the member by its public address alone, as cadre-client's plan does for
    // a cadre-host cadron (`localhost` is a loopback name to that planner, so it is set here).
    const publicAddr = member.node.getMultiaddrs().map(a => a.toString()).find(a => a.startsWith(`/dns4/${PUBLIC_NAME}/`));
    expect(publicAddr, "the member's declared public address").toBeDefined();
    const token = alice!.node.encodeInvitation({ ...alice!.node.decodeInvitation(inv.value.token), bootstrap: [publicAddr!] });
    await alice!.stop();
    alice = undefined;
    note('ready to hand out; Alice is off');

    carol = await createTestParty('carol', {
      relayAddr,
      denyDial: addr => {
        const text = addr.toString();
        if (!isInterfaceAddr(text)) return false;
        refused.add(text.replace(/\/p2p\/.*$/, ''));
        return true;
      },
    });
    await carol.boot();
    await until(() => carol!.node.getMultiaddrs().length > 0, 'Carol reachable through the relay');

    // Not awaited: once admitted, chat's join waits a long while for the copy to open before it
    // reports `opening`. The question is only whether Carol can send soon after admission.
    let refusal: string | null = null;
    void carol.model.invitations.accept(token).then(r => { if (!r.ok) refusal = `${r.error.kind}: ${r.error.message}`; });
    await until(() => refusal !== null || carol!.node.getStrands().has(strandId), 'Carol admitted', 60_000);
    if (refusal) throw new Error(`the join was refused: ${refusal}`);
    note('Carol was admitted');
  }, 400_000);

  // gotchoices/sereus#71: the member hands Carol only its strand node's interface addresses.
  it.fails('Carol sends with Alice off', async () => {
    if (!carol || !strandId) throw new Error('needs the admission above');
    try {
      await until(async () => (await carol!.model.messages.send(strandId, { content: 'hello from Carol', replyToId: null })).ok,
        "Carol's first message", SYNC_MS);
    } catch (err) {
      const inst = carol!.node.getStrands().get(strandId);
      note(`Carol's copy: status=${inst?.status ?? 'not-tracked'} database=${!!inst?.database}`);
      note(`addresses Carol could not dial (another network's interfaces): ${[...refused].join(' ') || 'none'}`);
      throw err;
    }
    note('Carol sent a message with Alice off');
  }, 120_000);
});
