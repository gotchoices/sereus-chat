/**
 * Diagnostic (not part of the suite's claims): what the inviter's cadre member does with a new
 * strand when the inviter stops while the member is still starting it, and whether a join it
 * answers then succeeds. Isolates the intermittent failures of join-through-cadre-member,
 * join-from-another-network and file-transient (`join-host-busy`).
 *
 *   STOP=held    stop Alice as soon as a commit of the strand is held by another machine
 *                (what a phone can see), whatever the member's state
 *   STOP=active  stop Alice only once the member runs the strand with its database (control)
 *   STOP=window  the repro: make invitations until one is held elsewhere while the member is
 *                still starting or syncing it, and stop Alice at that moment
 *   FOLLOW_MS    how long to follow the member's strand state after Alice stops (default 60 s)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestParty, startRelay, until, type TestParty } from '../testing/node-host.js';
import { claimCadreMember, type CadreMember } from '../testing/cadre-member.js';

const STOP = process.env.STOP === 'active' ? 'active' : process.env.STOP === 'window' ? 'window' : 'held';
const FOLLOW_MS = Number(process.env.FOLLOW_MS ?? 60_000);
const note = (line: string) => process.stderr.write(`[member-alone ${STOP}] ${line}\n`);

function value<T>(result: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }): T {
  if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`);
  return result.value;
}

// Runs only when asked for (STOP=…), not as part of the suite.
describe.skipIf(!process.env.STOP)('the cadre member finishing a strand on its own', () => {
  let relay: Awaited<ReturnType<typeof startRelay>>;
  let alice: TestParty, carol: TestParty | undefined;
  let member: CadreMember;

  beforeAll(async () => {
    relay = await startRelay();
    alice = await createTestParty('alice', { relayAddr: relay.addr });
    await alice.boot();
    await until(() => alice.node.getMultiaddrs().length > 0, 'Alice reachable');
    member = await claimCadreMember(relay.addr, alice, note);
  }, 300_000);
  afterAll(async () => {
    await Promise.allSettled([alice?.stop(), carol?.stop(), member?.stop()]);
    await relay?.stop();
  });

  it(`Alice stops at "${STOP}"; the member's strand, then a join through it`, async () => {
    const held = new Set<string>();
    alice.node.on('strand:commit-durability', (d) => { if (d.heldElsewhere) held.add(d.strandId); });
    alice.node.on('strand:commit-held', (d) => { held.add(d.strandId); });
    const stateOf = (id: string) => {
      const inst = member.node.getStrands().get(id);
      return `${inst?.status ?? 'absent'}${inst?.database ? '+db' : ''}`;
    };
    let inv = value(await alice.model.invitations.create({ grantsInviteRight: false, visibility: 'private' }));
    let t0 = Date.now();
    await until(() => held.has(inv.strandId!), 'a commit held elsewhere', 180_000);
    if (STOP === 'window') {
      // The condition under test: held elsewhere (what a phone reads as ready to hand out) while
      // the member has not finished starting the strand. Try new invitations until one lands there.
      for (let i = 1; stateOf(inv.strandId!) === 'active+db'; i++) {
        if (i > 12) throw new Error('12 invitations, and the member was always running the strand when it was held');
        note(`invitation ${i}: the member already ran the strand when it was held; another`);
        inv = value(await alice.model.invitations.create({ grantsInviteRight: false, visibility: 'private' }));
        t0 = Date.now();
        await until(() => held.has(inv.strandId!), 'a commit held elsewhere', 180_000);
      }
    }
    const strandId = inv.strandId!;
    const state = () => stateOf(strandId);
    if (STOP === 'active') {
      await until(() => state() === 'active+db', 'the member running the strand', 180_000);
    }
    const atStop = state();
    await alice.stop();
    note(`Alice stopped ${Date.now() - t0} ms after the invitation; the member's strand was ${atStop}`);

    // Follow the member alone.
    let last = atStop;
    const tStop = Date.now();
    const transitions: string[] = [`${atStop}@0`];
    while (Date.now() - tStop < FOLLOW_MS) {
      const now = state();
      if (now !== last) { transitions.push(`${now}@${Date.now() - tStop}`); last = now; }
      if (now === 'active+db') break;
      await new Promise((r) => setTimeout(r, 250));
    }
    note(`the member alone: ${transitions.join(' -> ')}${last === 'active+db' ? '' : ` (still ${last} after ${FOLLOW_MS} ms)`}`);

    const decoded = alice.node.decodeInvitation(inv.token);
    const onlyMember = alice.node.encodeInvitation({ ...decoded, bootstrap: member.directAddrs() });
    carol = await createTestParty('carol', { relayAddr: relay.addr });
    await carol.boot();
    const t1 = Date.now();
    const joined = await carol.model.invitations.accept(onlyMember);
    const e = joined.ok ? null : (joined.error as { kind: string; reason?: string; cause?: unknown });
    note(joined.ok
      ? `JOINED in ${Date.now() - t1} ms`
      : `JOIN FAILED in ${Date.now() - t1} ms: ${e!.kind} (reason ${e!.reason ?? '-'}; ${String((e!.cause as Error | undefined)?.message ?? e!.cause ?? '')})`);
    note(`RESULT stop=${STOP} member-at-stop=${atStop} member-after=${last} join=${joined.ok ? 'ok' : e!.reason ?? e!.kind}`);
    // The repro's claim: a join through a member that had not finished starting fails.
    if (STOP === 'window') expect(joined.ok, `the member was ${atStop} when Alice stopped`).toBe(false);
  }, 600_000);
});
