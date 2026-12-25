/**
 * A cadre member for tests: an always-on machine (`nodeClass: 'server'`, every strand of its
 * party as a replica) that a test party claims with its node code, as the phone claims a
 * cadre-cli node. Listens on loopback WebSocket and holds a reservation on the test relay.
 */
import { randomBytes } from 'node:crypto';
import { askFormationReadiness, CadreNode, encodeNodeClaimPayload, type CadreNodeConfig, type NodeClaimRecord } from '@serfab/cadre-core';
import { memoryNodeStorage, type OpenNodeStorage } from '@optimystic/db-p2p';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { until, type TestParty } from './node-host.js';

export interface CadreMember {
  /** The member's node now: claiming restarts it, so read it each time. */
  readonly node: CadreNode;
  /** Its own direct WebSocket addresses (no relay hop), each ending in `/p2p/<peerId>`. */
  directAddrs(): string[];
  stop(): Promise<void>;
}

/** How the member is set up beyond the defaults (a loopback listener and a reservation on the relay). */
export interface CadreMemberOptions {
  /**
   * The name it is publicly reachable by, declared as cadre-host 2.0 declares a host's DDNS name in
   * `public` network mode: `network.publicHosts` (`/dns4/<name>`, no port). Every node it runs, its
   * strand nodes included, advertises the name on the port it bound.
   */
  publicName?: string;
  /** Reserve on the relay (default true). A cadre-host node holds no reservation. */
  relay?: boolean;
}

/** Start a member, have `owner` claim it, and restart it into `owner`'s party, as cadre-cli does. */
export async function claimCadreMember(relayAddr: string, owner: TestParty, log: (text: string) => void = () => {}, opts: CadreMemberOptions = {}): Promise<CadreMember> {
  const secret = randomBytes(32).toString('base64url');
  const scopes = new Map<string, OpenNodeStorage>();
  const privateKey = await generateKeyPair('Ed25519');
  let claimed: NodeClaimRecord | null = null;
  const base = (): Omit<CadreNodeConfig, 'controlNetwork'> => ({
    privateKey,
    nodeClass: 'server',
    strandFilter: { mode: 'all' },
    storage: { open: async (scope: string) => scopes.get(scope) ?? scopes.set(scope, memoryNodeStorage()).get(scope)! },
    network: {
      transports: [webSockets(), circuitRelayTransport()] as never,
      listenAddrs: ['/ip4/127.0.0.1/tcp/0/ws'],
      relayAddrs: opts.relay === false ? [] : [relayAddr],
      ...(opts.publicName ? { publicHosts: [`/dns4/${opts.publicName}`] } : {}),
      connectionGater: { denyDialMultiaddr: () => false },
    },
    hibernation: { enabled: false },
    requireSignedSchemas: false,
  });
  let node = new CadreNode({
    ...base(),
    controlNetwork: { partyId: 'unclaimed', bootstrapNodes: [] },
    claim: { secret, record: async c => { claimed = c; } },
  } as CadreNodeConfig);
  await node.start();
  const directAddrs = () => node.getMultiaddrs().map(m => m.toString()).filter(a => a.includes('/ws') && !a.includes('p2p-circuit'));

  const code = encodeNodeClaimPayload({ peerId: node.peerId!.toString(), multiaddrs: directAddrs(), secret });
  const result = await owner.model.cadre.claimNode(code);
  if (!result.ok) throw new Error(`claimNode: ${result.error.kind}: ${result.error.message}`);
  log(`${owner.tag} claimed a cadre member`);
  const claim = claimed as NodeClaimRecord | null;
  if (!claim) throw new Error('the claim was not recorded');
  await node.stop();
  node = new CadreNode({
    ...base(),
    controlNetwork: { partyId: claim.partyId, bootstrapNodes: owner.node.getMultiaddrs().map(m => m.toString()) },
    trustedOwners: { pinnedKeys: [claim.ownerKey], pinnedSource: 'claim' },
  } as CadreNodeConfig);
  await node.start();
  log(`the cadre member restarted into ${owner.tag}'s party`);
  return {
    get node() { return node; },
    directAddrs,
    stop: () => node.stop(),
  };
}

/**
 * Until `member` says it could answer a redemption of `invitation` (an encoded token) now: the
 * question cadre-client's readiness asks each machine an invitation names (cadre-core
 * `askFormationReadiness`), so the moment an app shows "ready to hand out". The point at which an
 * inviter may go away and leave the member to answer.
 *
 * Not `strand:commit-held`: a commit held elsewhere comes before the member can run the strand on
 * its own, and an inviter that leaves then can leave it unable to answer (gotchoices/sereus#101).
 */
export async function untilAnswerable(inviter: TestParty, member: CadreMember, invitation: string, ms = 180_000): Promise<void> {
  const { token } = inviter.node.decodeInvitation(invitation);
  const control = inviter.node.getControlNode();
  if (!control) throw new Error('the inviter has no control node');
  const peer = { peerId: member.node.peerId!.toString() };
  await until(async () => (await askFormationReadiness(control, peer, token).catch(() => null))?.outcome === 'answerable',
    'the cadre member able to answer the invitation', ms);
}

/** Until the member's copy of `strandId` returns a row for `sql`: a write that has reached it. */
export async function untilMemberHolds(member: CadreMember, strandId: string, sql: string, params: unknown[], what: string, ms = 120_000): Promise<void> {
  await until(async () => {
    const db = member.node.getStrands().get(strandId)?.database;
    if (!db) return false;
    try {
      for await (const _row of db.getDatabase().eval(sql, params as never)) return true;
    } catch { /* not readable yet */ }
    return false;
  }, what, ms);
}
