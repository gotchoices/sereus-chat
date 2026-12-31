/**
 * The browser's `ChatHost` for the core's Sereus model: `@serfab/cadre-core/edge-node`'s edge node
 * over IndexedDB (the browser counterpart of the phone's `createPhoneNode`), configured as the phone's
 * is, and chat's slots beside Sereus's own records (`node-local.ts`).
 *
 * After Score's web app (src/lib/sereus/host.ts) and sereus's reference-app-web.
 */
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { webRTC, webRTCDirect } from '@libp2p/webrtc';
import { webSockets } from '@libp2p/websockets';
import { CHAT_SAPP_ID } from '@chat/core';
import type { ChatHost, NodeHost } from '@chat/core/sereus';
import { edgeNodeHost } from '@serfab/cadre-client/sereus';
import { resolveStunServers } from '@serfab/cadre-core';
import { createEdgeNode, DEFAULT_EDGE_NODE_NAMES, webrtcListenAddrs, type EdgeNodeOptions } from '@serfab/cadre-core/edge-node';
import { browserKeyStore, browserNodeLocalKv, browserSlot } from './node-local';
import { browserFiles } from './files';
import { closeStores, deleteStore, openJournal, openNodeStorage } from './storage';

/**
 * The relay a new browser starts with: the build's (`VITE_RELAY_ADDR`). A tab can reach nobody without
 * one, and a page served over https only through a relay's secure address (`webrtc-direct` with its
 * certificate hash, or `wss`), which a person can't be expected to type. So whoever serves the app
 * names its relay: `publish` names the sereus relay for sereus.org; a copy served elsewhere names its
 * own. A person can change it in Settings.
 */
const BUILD_RELAYS = import.meta.env.VITE_RELAY_ADDR ? [import.meta.env.VITE_RELAY_ADDR as string] : [];

const nodeLocal = browserNodeLocalKv();
const keyStore = browserKeyStore();

export const edge = createEdgeNode({
  keyStore,
  storage: {
    id: 'chat-web',
    nodeStorage: scope => openNodeStorage(scope),
    offlineJournal: scope => openJournal(scope),
    destroyScope: scope => deleteStore(scope),
    nodeLocal: () => nodeLocal,
    close: () => closeStores(),
  },
  // As the phone has them with WebRTC on (apps/mobile/src/host/CadreService.ts): meet through the
  // relay, then go direct where ICE finds a path. `webRTCDirect` reaches a relay or cadron by its
  // certificate hash, which a page served over https needs for a machine with no secure WebSocket.
  transports: relays => [
    webSockets(), circuitRelayTransport(),
    webRTC({ rtcConfiguration: { iceServers: resolveStunServers([...relays]) } }), webRTCDirect(),
  ] as never,
  // Listening on `/webrtc` (with a relay) is what lets a relayed connection upgrade.
  listenAddrs: webrtcListenAddrs,
  // Plain ws://, loopback and private addresses are fine to dial: Noise and the pinned peer id decide
  // who answers (as the phone kit allows).
  allowPrivateDial: true,
  dataVersion: '1',
  // What chat adds over the defaults, as on the phone: only chat's strands, and unsigned schemas
  // (chat's sApp config carries no signature yet).
  configure: config => ({ ...config, strandFilter: { mode: 'sAppId', sAppId: CHAT_SAPP_ID }, requireSignedSchemas: false }),
});

const cadre = edgeNodeHost(edge, { ownerKeyStore: keyStore });
const rebuilt = new Set<() => void | Promise<void>>();
let starting: Promise<void> | null = null;

/** Run the model's re-reads whenever a different node starts running: new relays, or another cadre joined. */
let lastNode = edge.node;
edge.onStatus(status => {
  if (status.state !== 'running' || edge.node === lastNode) return;
  const replaced = lastNode !== null;
  lastNode = edge.node;
  if (replaced) for (const hook of rebuilt) void hook();
});

async function start(): Promise<void> {
  const saved = await edge.loadSavedStart();
  // Starting afresh over a record that can't be read would lose the person's place for good.
  if (!saved && await nodeLocal.get(DEFAULT_EDGE_NODE_NAMES.savedStartKey)) throw new Error("This browser's saved data could not be read");
  const options: EdgeNodeOptions = {
    ...(saved?.options ?? { partyId: crypto.randomUUID(), bootstrapAddrs: [], relayAddrs: BUILD_RELAYS, origin: 'founded', ownerKeyLabel: 'browser' }),
    // As the phone defaults: a write is saved here first and sent in the background.
    strandOfflineMode: 'offline',
  };
  await edge.start(options);
}

const node: NodeHost = {
  get node() { return edge.node; },
  on: cadre.node.on,
  getRelayAddrs: cadre.node.getRelayAddrs,
  applyRelays: cadre.node.applyRelays,
  partyId: cadre.node.partyId,
  ownerEnrolled: cadre.node.ownerEnrolled,
  relayStatus: cadre.node.relayStatus,
  onReachabilityChange: cadre.node.onReachabilityChange,
  ensureStarted() {
    if (edge.node?.isRunning) return Promise.resolve();
    starting ??= start().finally(() => { starting = null; });
    return starting;
  },
  onRebuilt(callback) {
    rebuilt.add(callback);
    return () => { rebuilt.delete(callback); };
  },
};

export const chatHost: ChatHost = {
  node,
  slot: browserSlot,
  ownerKeyStore: keyStore,
  dev: import.meta.env.DEV,
  // Attachment bytes (docs/blobs.md): picked files read in pieces, copies kept in IndexedDB.
  files: browserFiles,
};
