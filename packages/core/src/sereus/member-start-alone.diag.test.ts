/**
 * Diagnostic (not part of the suite's claims): what the inviter's cadre member does with a new
 * strand when the inviter stops while the member is still starting it, and whether a join it
 * answers then succeeds. Isolates the intermittent failures of join-through-cadre-member,
 * join-from-another-network and file-transient (`join-host-busy`).
 *
 *   STOP=held    stop Alice as soon as a commit of the strand is held by another machine
 *                (what a phone can see), whatever the member's state
 *   STOP=active  stop Alice only once the member runs the strand with its database (control)
 *   STOP=instant stop Alice from inside the event that says a commit is held elsewhere, with no
 *                polling delay: the member has then only what that commit carried
 *   STOP=ready   stop Alice as soon as the app's own readiness says the invitation is ready to
 *                hand out (cadre-client `invitations.readiness`, the invitation screen's tick)
 *   STOP=window  the repro: make invitations until one is held elsewhere while the member is
 *                still starting or syncing it, and stop Alice at that moment
 *   STOP=sweep   the invariant, for the stack suite: see the second describe below
 *   FOLLOW_MS    how long to follow the member's strand state after Alice stops (default 60 s)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestParty, startRelay, until, type TestParty } from '../testing/node-host.js';
import { claimCadreMember, type CadreMember } from '../testing/cadre-member.js';

const STOP = (['active', 'window', 'instant', 'ready', 'sweep'] as const).find((m) => m === process.env.STOP) ?? 'held';
const FOLLOW_MS = Number(process.env.FOLLOW_MS ?? 60_000);
const note = (line: string) => process.stderr.write(`[member-alone ${STOP}] ${line}\n`);

function value<T>(result: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }): T {
  if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`);
  return result.value;
}

/**
 * STOP=sweep — the invariant the first-sync gate exists for (gotchoices/sereus#101): a machine
 * never runs a strand without a table the founder wrote. For each stop moment in SWEEP_MS
 * (milliseconds after a commit of the new strand is held elsewhere), a fresh Alice and member:
 * Alice stops at that moment, and the member, left alone, must either stay `syncing` (honest: it
 * lacks data and says so) or, once `active`, hold the founder's `Strand.Manager` row. An active
 * member with no Manager row is the bug: its gate opened on an empty read. Fails on the first
 * attempt that shows it; whether an attempt lands in that window is timing, so a pass is weaker
 * evidence than a fail.
 */
describe.skipIf(process.env.STOP !== 'sweep')('the first-sync gate never opens without a table the founder wrote', () => {
  // The window (Header held, Manager not) has shown up within ~150 ms of the commit being held, in
  // a few tens of percent of attempts; every 10 ms over it, stopping at the first hit.
  const offsets = (process.env.SWEEP_MS ?? Array.from({ length: 15 }, (_, i) => i * 10).join(',')).split(',').map(Number);
  it(`stop moments ${offsets.join(', ')} ms after the commit is held`, async () => {
    const outcomes: string[] = [];
    for (const offset of offsets) {
      const relay = await startRelay();
      const a = await createTestParty('alice', { relayAddr: relay.addr });
      let m: CadreMember | undefined;
      try {
        await a.boot();
        await until(() => a.node.getMultiaddrs().length > 0, 'Alice reachable');
        m = await claimCadreMember(relay.addr, a, () => {});
        let target = '';
        let stopping: Promise<void> | null = null;
        const onHeld = (id: string) => {
          if (id === target && !stopping) stopping = new Promise<void>((r) => setTimeout(r, offset)).then(() => a.stop());
        };
        a.node.on('strand:commit-durability', (d) => { if (d.heldElsewhere) onHeld(d.strandId); });
        a.node.on('strand:commit-held', (d) => { onHeld(d.strandId); });
        const inv = value(await a.model.invitations.create({ grantsInviteRight: false, visibility: 'private' }));
        target = inv.strandId!;
        await until(() => stopping !== null, 'a commit held elsewhere', 180_000);
        await stopping;
        // The member alone: wait for it to settle either way.
        const member = m;
        let status = 'absent';
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          const inst = member.node.getStrands().get(target);
          status = `${inst?.status ?? 'absent'}${inst?.database ? '+db' : ''}`;
          if (status === 'active+db') break;
          await new Promise((r) => setTimeout(r, 250));
        }
        // Active means the gate opened. Then the Manager row must be readable: an empty read, or a
        // read that throws because the collection is not held here, is the strand running without it.
        let managers = -1;
        let unreadable = '';
        const inst = member.node.getStrands().get(target);
        if (inst?.database) {
          managers = 0;
          try {
            for await (const _ of inst.database.getDatabase().eval('select 1 from Strand.Manager')) managers++;
          } catch (err) {
            unreadable = (err as Error).message.replace(/^.*?(Block \S+ is unavailable[^:]*).*$/s, '$1');
          }
        }
        const outcome = status !== 'active+db' ? `${status} (honest)`
          : managers > 0 ? 'active, Manager held'
          : `ACTIVE WITHOUT Manager (${unreadable ? `unreadable: ${unreadable}` : 'empty'})`;
        outcomes.push(`+${offset} ms: ${outcome}`);
        note(`sweep +${offset} ms: ${outcome}`);
        if (status === 'active+db' && managers === 0) break;
      } finally {
        await Promise.allSettled([a.stop(), m?.stop()]);
        await relay.stop();
      }
    }
    note(`sweep: ${outcomes.join('; ')}`);
    expect(outcomes.filter((o) => o.includes('WITHOUT')), 'a member running the strand without its Strand.Manager row').toEqual([]);
  }, 1_800_000);
});

// Runs only when asked for (STOP=…), not as part of the suite.
describe.skipIf(!process.env.STOP || process.env.STOP === 'sweep')('the cadre member finishing a strand on its own', () => {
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
    // STOP=instant: the stop begins in the event itself, before any other work runs.
    let target: string | null = null;
    let stopping: Promise<void> | null = null;
    let stoppedFrom = '';
    const onHeld = (id: string) => {
      held.add(id);
      if (STOP === 'instant' && id === target && !stopping) {
        stoppedFrom = stateOf(id);
        stopping = alice.stop();
      }
    };
    alice.node.on('strand:commit-durability', (d) => { if (d.heldElsewhere) onHeld(d.strandId); });
    alice.node.on('strand:commit-held', (d) => { onHeld(d.strandId); });
    const stateOf = (id: string) => {
      const inst = member.node.getStrands().get(id);
      return `${inst?.status ?? 'absent'}${inst?.database ? '+db' : ''}`;
    };
    if (STOP === 'ready') {
      // chat's own invitation names the member only once the member is in Alice's plan.
      const memberId = member.node.peerId!.toString();
      await until(async () => {
        const plan = await alice.model.cadrons.bootstrapPlan();
        return plan.ok && plan.value.entries.some((e) => e.peerId === memberId);
      }, "the member in Alice's plan", 120_000);
    }
    let inv = value(await alice.model.invitations.create({ grantsInviteRight: false, visibility: 'private' }));
    let t0 = Date.now();
    target = inv.strandId!;
    if (STOP === 'instant' && held.has(target) && !stopping) { stoppedFrom = stateOf(target); stopping = alice.stop(); }
    if (STOP === 'ready') {
      // What a person sees: the invitation screen turns to "ready", and they close the app.
      const deadline = Date.now() + 180_000;
      let r = alice.model.cadrons.readiness(inv.token);
      while (r.state !== 'ready' && Date.now() < deadline) {
        await new Promise((res) => setTimeout(res, 50));
        r = alice.model.cadrons.readiness(inv.token);
      }
      note(`readiness ${r.state} ${Date.now() - t0} ms after the invitation${r.missing.length ? `; missing ${r.missing.join(', ')}` : ''}`);
      stoppedFrom = stateOf(target);
      stopping = alice.stop();
    }
    if (STOP !== 'ready') await until(() => held.has(inv.strandId!), 'a commit held elsewhere', 180_000);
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
    const atStop = STOP === 'instant' || STOP === 'ready' ? stoppedFrom : state();
    await (stopping ?? alice.stop());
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
    // STOP=ready redeems chat's own invitation, which names the member; the others rewrite it to.
    const onlyMember = STOP === 'ready' ? inv.token : alice.node.encodeInvitation({ ...decoded, bootstrap: member.directAddrs() });
    carol = await createTestParty('carol', { relayAddr: relay.addr });
    await carol.boot();
    const t1 = Date.now();
    const joined = await carol.model.invitations.accept(onlyMember);
    const e = joined.ok ? null : (joined.error as { kind: string; reason?: string; cause?: unknown });
    if (e) {
      // The whole chain: the refusal's own cause names the failed write or the missing runtime.
      const chain: string[] = [];
      for (let c: unknown = e.cause, i = 0; c && i < 6; c = (c as { cause?: unknown }).cause, i++) chain.push(String((c as Error).message ?? c));
      note(`cause chain: ${chain.join('  <=  ')}`);
    }
    // What the member holds now, with Alice gone: reads can only see its own store.
    const inst = member.node.getStrands().get(strandId);
    note(`member now: ${state()}`);
    if (inst?.database) {
      for (const table of ['Strand.Header', 'Strand.Manager', 'Strand.Member', 'Strand.Invite']) {
        try {
          let n = 0;
          for await (const _ of inst.database.getDatabase().eval(`select * from ${table}`)) n++;
          note(`member's ${table}: ${n} row(s)`);
        } catch (err) { note(`member's ${table}: read failed: ${(err as Error).message}`); }
      }
    }
    note(joined.ok
      ? `JOINED in ${Date.now() - t1} ms`
      : `JOIN FAILED in ${Date.now() - t1} ms: ${e!.kind} (reason ${e!.reason ?? '-'}; ${String((e!.cause as Error | undefined)?.message ?? e!.cause ?? '')})`);
    note(`RESULT stop=${STOP} member-at-stop=${atStop} member-after=${last} join=${joined.ok ? 'ok' : e!.reason ?? e!.kind}`);
    // The repro's claim: a join through a member that had not finished starting fails.
    if (STOP === 'window') expect(joined.ok, `the member was ${atStop} when Alice stopped`).toBe(false);
  }, 600_000);
});
