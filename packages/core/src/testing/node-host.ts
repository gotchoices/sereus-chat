/**
 * A `ChatHost` in Node, for the contract suite and integration runs: a real cadre-core
 * node with in-memory block storage and in-memory slots (kept across a reopen, `from`), and an in-process circuit relay
 * for the relay-only topology phones live in.
 */
import { nodeFileAccess } from './node-files.js';
import { CadreNode, controlStorageScope, InMemoryKeyStore } from '@serfab/cadre-core';
import { runOwnerGenesis } from '@serfab/cadre-core/edge-node';
import { memoryNodeStorage, type OpenNodeStorage } from '@optimystic/db-p2p';
import { FileKVStore, fileNodeStorage } from '@optimystic/db-p2p-storage-fs';
import { FileBootstrapPeerStore } from '@serfab/cadre-core/bootstrap-peer-store-file';
import { FileEnrolledMachineStore } from '@serfab/cadre-core/enrolled-machine-store-file';
import { FileStrandNetworkStateStore } from '@serfab/cadre-core/strand-network-state-file';
import { FileTrustedOwnerStore } from '@serfab/cadre-core/trusted-owner-store-file';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayServer, circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { identify } from '@libp2p/identify';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { createLibp2p } from 'libp2p';
import { CHAT_SAPP_ID } from '../protocol/index.js';
import { createSereusModel, type SereusModel } from '../sereus/model.js';
import type { ChatHost, DurableSlot, NodeHost } from '../sereus/host.js';
import { newId } from '../sereus/operations.js';

/** A circuit relay in this process, listening on loopback WebSockets. */
export async function startRelay(): Promise<{ addr: string; stop(): Promise<void> }> {
  const relay = await createLibp2p({
    addresses: { listen: ['/ip4/127.0.0.1/tcp/0/ws'] },
    transports: [webSockets()],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    connectionGater: { denyDialMultiaddr: () => false },
    services: {
      identify: identify(),
      // Unlimited, as the app's relay runs: optimystic's services abort limited streams.
      relay: circuitRelayServer({ reservations: { applyDefaultLimit: false } }),
    },
  });
  const addr = relay.getMultiaddrs().map(a => a.toString()).find(a => a.includes('/ws'));
  if (!addr) throw new Error('relay has no WebSocket address');
  return { addr, stop: async () => { await relay.stop(); } };
}

export function memorySlots(): (name: string, key?: string) => DurableSlot {
  const values = new Map<string, string>();
  return (name, key) => {
    const id = key === undefined ? name : `${name}/${key}`;
    return {
      async load() { return values.get(id); },
      async save(text: string) { values.set(id, text); },
    };
  };
}

export interface TestParty extends SereusModel {
  tag: string;
  host: ChatHost;
  node: CadreNode;
  stop(): Promise<void>;
  /** What a reopen (`createTestParty(tag, { from })`) carries over: the app's saved state. */
  saved: SavedParty;
}

/** A party's state that outlives its node, as an app's storage outlives a relaunch. */
export interface SavedParty {
  privateKey: Awaited<ReturnType<typeof generateKeyPair>>;
  partyId: string;
  scopes: Map<string, OpenNodeStorage>;
  slot: ChatHost['slot'];
  ownerKeyStore: InMemoryKeyStore;
  filesDir: string;
  /** The node's own stores (trusted owners, bootstrap peers, machines, strand network state). */
  nodeDir: string;
}

/**
 * One party: its own node, slots and Sereus model. `relayAddr` set and `listen` false is
 * the phone's topology (no listen address; reachable only through the relay).
 */
export async function createTestParty(tag: string, opts: {
  relayAddr?: string; listen?: boolean; backgroundFounding?: boolean;
  /** Strand offline mode, as the RN app runs it: a write returns once saved here. Journal in a temp directory
   *  (Optimystic refuses a memory journal: it would not survive a restart). */
  offline?: boolean;
  /** The attachment size limit (`ChatHost.maxAttachmentBytes`). */
  maxAttachmentBytes?: number;
  /** How strands come up and are visited (`ChatHost.strandStart`); unset, every strand. */
  strandStart?: ChatHost['strandStart'];
  /** `ChatHost.dev`: the join logs its formation seed and its attach progress. */
  dev?: boolean;
  /**
   * Which addresses this party may not dial (libp2p's `denyDialMultiaddr`); unset, none. A party
   * on another network than a server is one that cannot dial the server's interface addresses.
   */
  denyDial?: (addr: { toString(): string }) => boolean;
  /**
   * Reopen a stopped party, as an app relaunches: the same identity, owner key, storage, slots
   * and node stores. Its node's stores are file-backed from the first start for this reason.
   */
  from?: SavedParty;
}): Promise<TestParty> {
  const saved: SavedParty = opts.from ?? {
    privateKey: await generateKeyPair('Ed25519'),
    partyId: `${tag}-${newId()}`,
    scopes: new Map(),
    slot: memorySlots(),
    ownerKeyStore: new InMemoryKeyStore(),
    filesDir: mkdtempSync(join(tmpdir(), `chat-files-${tag}-`)),
    nodeDir: mkdtempSync(join(tmpdir(), `chat-node-${tag}-`)),
  };
  const { scopes, partyId, ownerKeyStore } = saved;
  const journals = new Map<string, FileKVStore>();
  const journalRoot = opts.offline ? mkdtempSync(join(tmpdir(), `chat-journal-${tag}-`)) : '';
  let owned = false;
  const relayAddrs = opts.relayAddr ? [opts.relayAddr] : [];
  const node = new CadreNode({
    privateKey: saved.privateKey,
    controlNetwork: { partyId, bootstrapNodes: [] },
    trustedOwners: { store: await FileTrustedOwnerStore.open(saved.nodeDir, partyId) },
    bootstrapPeers: { store: await FileBootstrapPeerStore.open(saved.nodeDir, partyId) },
    enrolledMachines: { store: await FileEnrolledMachineStore.open(saved.nodeDir, partyId) },
    strandNetworkState: { store: await FileStrandNetworkStateStore.open(saved.nodeDir, partyId) },
    nodeClass: 'device',
    strandFilter: { mode: 'sAppId', sAppId: CHAT_SAPP_ID },
    storage: {
      // Memoized per scope, so a strand that stops and starts again reads what it wrote. The
      // control scope is on disk: an extension (chat's private tables, the notifier) journals its
      // write queue there, and refuses a store that a crash would lose.
      open: async (scope: string) => {
        let storage = scopes.get(scope);
        if (!storage) {
          storage = scope === controlStorageScope(partyId)
            ? fileNodeStorage(join(saved.nodeDir, 'control-blocks'))
            : memoryNodeStorage();
          scopes.set(scope, storage);
        }
        return storage;
      },
    },
    network: {
      transports: [webSockets(), circuitRelayTransport()] as never,
      listenAddrs: opts.listen ? ['/ip4/127.0.0.1/tcp/0/ws'] : [],
      relayAddrs,
      requireRelay: false,
      connectionGater: { denyDialMultiaddr: opts.denyDial ?? (() => false) },
    },
    requireSignedSchemas: false,
    ...(opts.offline ? {
      strandOffline: {
        journal: (scope: string) => {
          let journal = journals.get(scope);
          if (!journal) journals.set(scope, (journal = new FileKVStore(join(journalRoot, scope))));
          return journal;
        },
        initialMode: 'offline' as const,
      },
    } : {}),
  });

  let started: Promise<void> | null = null;
  const nodeHost: NodeHost = {
    get node() { return node.isRunning ? node : null; },
    ensureStarted() {
      started ??= (async () => {
        await node.start();
        // Owner genesis, as the cadre kit runs it: the node must be an enrolled owner to
        // publish strands and invitations.
        const genesis = await runOwnerGenesis(node, { keyStore: ownerKeyStore, label: tag });
        if (genesis !== 'enrolled') throw new Error(`${tag}: owner genesis did not enrol (${String(genesis)})`);
        owned = true;
      })();
      return started;
    },
    on(event, handler) {
      node.on(event, handler);
      return () => node.off(event, handler);
    },
    onRebuilt() { return () => {}; },
    async getRelayAddrs() { return [...relayAddrs]; },
    async applyRelays() { throw new Error('the test host does not change relays'); },
    partyId: () => partyId,
    ownerEnrolled: () => owned,
    relayStatus: () => (node.isRunning ? node.getRelayReservationState()?.status ?? null : null),
    onReachabilityChange(callback) {
      const control = node.getControlNode();
      if (!control) return () => {};
      control.addEventListener('self:peer:update', callback);
      return () => control.removeEventListener('self:peer:update', callback);
    },
  };
  // Attachment bytes (docs/blobs.md): this party's cached copies in a temp directory of its own.
  const files = nodeFileAccess(saved.filesDir);
  const host: ChatHost = { node: nodeHost, slot: saved.slot, ownerKeyStore, backgroundFounding: opts.backgroundFounding,
    files, ...(opts.maxAttachmentBytes ? { maxAttachmentBytes: opts.maxAttachmentBytes } : {}),
    ...(opts.strandStart ? { strandStart: opts.strandStart } : {}),
    ...(opts.dev ? { dev: true } : {}),
  };
  const { model, boot, settle } = createSereusModel(host);
  return { tag, host, node, model, boot, settle, saved, stop: async () => {
    // Bounded: a file whose only copy never reached anyone (sereus#67) would hold a stop forever.
    await Promise.race([settle(), new Promise<void>(r => setTimeout(() => r(), 15_000))]);
    await node.stop();
    // The builder of a store closes it (Optimystic `IKVStore`/`IRawStorage`): flushes what it still holds.
    await Promise.allSettled([...journals.values()].map(j => j.close()));
    journals.clear();
  } };
}

/** Wait until `check` holds, polling; throws with `what` after `ms`. */
export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise<void>(r => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${what}`);
}
