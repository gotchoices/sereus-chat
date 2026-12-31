/**
 * CadreService — the app's one cadre node, built by the Sereus kit.
 *
 * The node is `@serfab/cadre-rn`'s phone node (`createPhoneNode`): identity in the
 * keychain, the node-local stores durable and party-scoped, LevelDB storage per scope,
 * owner genesis, and the last start (party id, relays, Noise mode) remembered. This file
 * keeps the interface the rest of the app has always called, over that node, so the
 * kit could be adopted without touching the data layer (docs/STATUS.md, Phase 2a). In
 * the app-family structure it becomes the app's host (`apps/mobile/src/host/`).
 *
 * What chat adds over the kit's defaults, all in `configure` below: its strand filter,
 * unsigned schemas, and the strand-reactivity switch.
 *
 * References:
 *   sereus/packages/cadre-rn/src/phone-node (the kit)
 *   sereus/packages/reference-app-rn/src/cadre-phone.ts (its worked example)
 */

import {
  resolveStunServers,
  type CadreNode,
  type CadreNodeEvents,
  type ControlDatabase,
  type RelayReservationState,
  type StrandInstance,
} from '@serfab/cadre-core';
import {
  createPhoneNode,
  type PhoneNodeOptions,
  type PhoneNodeStatus,
} from '@serfab/cadre-rn/phone-node';
// NATIVE NOISE CRYPTO — the kit's: `react-native-quick-crypto` for Noise's per-frame
// primitives. Metro resolves libp2p-noise's browser build, whose crypto is pure JS; on
// Hermes that saturates the loop long enough for libp2p's connection monitor to tear
// down its own connections (gotchoices/sereus#13). The kit hands it to the control node
// and every strand node.
import {
  buildNoiseCrypto,
  DEFAULT_NOISE_CRYPTO_MODE,
  type NoiseCryptoMode,
} from '@serfab/cadre-rn/noise-crypto';
import { createBackgroundRunner, phoneNodeLifecycle } from '@serfab/cadre-rn/lifecycle';
import { LevelDB, LevelDBWriteBatch } from '@optimystic/rn-leveldb';
import { AppState } from 'react-native';

import { keychainSecureStore } from './keychain';
// TODO(extraction): the one chat-aware import; becomes host configuration in Phase 5.
import { CHAT_SAPP_ID } from '@chat/core';
import { DATA_FORMAT } from '../data/data-format';
import { NODE_STORAGE_NAMES, STORAGE_KEYS } from '../data/persisted-names';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { OWNER_GENESIS_TIMEOUT_MS } from './async';
import { PERF_LOG, STRAND_REACTIVITY, WEBRTC, WEBRTC_CHANNEL_LOG } from '../data/config';
import { formatLoopLag, startLoopLag } from '@chat/core/diagnostics';
import { makeMachineCode } from '@chat/core/sereus';
import { buildMachineCodeUrl } from '@chat/core';
import { webSockets } from '@libp2p/websockets';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { webRTC } from '@libp2p/webrtc';
import { installWebRTCDiagnostics, logNatMapping } from './webrtc-diagnostics';

let natChecked = false;
/** The relays' STUN servers, counted in the log (`[ice]`), and this network's NAT checked once. */
function stunServers(relayAddrs: readonly string[]) {
  const servers = resolveStunServers([...relayAddrs]);
  console.info(`[ice] STUN servers: ${servers.length} (from ${relayAddrs.length} relay(s))`);
  if (!natChecked) {
    natChecked = true;
    void logNatMapping(servers as never).catch(err => console.warn('[ice] NAT check failed', err));
  }
  return servers;
}

type EventHandler<T> = (payload: T) => void;

/**
 * The app's phone node. One per app: the kit refuses a second over the same storage.
 */
/** How writes are acknowledged: saved here first (`offline`), or by the other members (`online`). */
export type SendMode = 'offline' | 'online';

if (WEBRTC) installWebRTCDiagnostics({ channels: WEBRTC_CHANNEL_LOG });

const phone = createPhoneNode({
  // WebRTC (`WEBRTC`): meet through the relay, then go direct where ICE finds a path, with the
  // relays' STUN servers (each sereus relay runs one). The kit's default is the first two only.
  ...(WEBRTC ? {
    transports: (relayAddrs: readonly string[]) => [
      webSockets(),
      circuitRelayTransport(),
      webRTC({ rtcConfiguration: { iceServers: stunServers(relayAddrs) } }),
    ] as never,   // the transports' component types differ in detail; libp2p accepts them
    // Listening on `/webrtc` (with a relay) is what lets a relayed connection upgrade: the phone
    // then advertises `<relay>/p2p-circuit/webrtc/p2p/<id>`, which other WebRTC peers dial,
    // signalling through the relay. The kit's browser default; a phone's is `[]`.
    listenAddrs: (relayAddrs: readonly string[]) => (relayAddrs.length ? ['/webrtc'] : []),
  } : {}),
  secureStore: keychainSecureStore,
  leveldb: {
    openFn: (name, createIfMissing, errorIfExists) => new LevelDB(name, createIfMissing, errorIfExists),
    WriteBatch: LevelDBWriteBatch,
    // Deletes a closed database: the kit uses it to remove a cadre's data from the phone
    // (removed from the cadre, or a cadre left behind on joining another).
    destroy: (name: string) => LevelDB.destroyDB(name),
  },
  names: NODE_STORAGE_NAMES,
  dataVersion: DATA_FORMAT,
  noiseCrypto: { build: buildNoiseCrypto, defaultMode: DEFAULT_NOISE_CRYPTO_MODE },
  // Chat's bound, as before the kit (the kit's default is 60 s).
  ownerGenesisTimeoutMs: OWNER_GENESIS_TIMEOUT_MS,
  // Transports and the connection gater are the kit's defaults, which are what chat
  // built by hand: WebSockets plus circuit relay, no listening, and dialing allowed to
  // private and plain-`ws` addresses (an emulator's 10.0.2.2, a relay on the house
  // Wi-Fi). The pinned `/p2p/<peerId>` decides which machine answers, not the gater.
  configure: config => ({
    ...config,
    // Only strands tagged with our sApp. The kit admits every strand the control
    // network lists.
    strandFilter: { mode: 'sAppId', sAppId: CHAT_SAPP_ID },
    // Our sApp config carries `signature: ''` and its `id` is a name, not an author
    // key, so it cannot be verified and fail-closed checking would refuse every
    // strand. Turn back on once the schema is signed.
    requireSignedSchemas: false,
    // Change notification for strand tables (sereus 1.12). See STRAND_REACTIVITY.
    ...(STRAND_REACTIVITY ? { strandReactivity: { enabled: true } } : {}),
  }),
});

/**
 * The kit's lifecycle runner (Phase 2c). When the app goes to the background it
 * hibernates every non-realtime strand (`hibernateAll`) and keeps the control node up for
 * as long as the OS allows; on the way back it restarts the node from its saved start if
 * the process lost it, and waits (bounded) for the control network to reconnect.
 * Started once, after the first successful start: it assumes a node exists.
 */
const runner = createBackgroundRunner({ ...phoneNodeLifecycle(phone), appState: AppState });
/** Who to tell when the app is back in front with its node up (the model's `awaken`). */
const foregroundListeners = new Set<() => void>();
/** Who to tell when the app leaves the front (the model's rotation stops). */
const backgroundListeners = new Set<() => void>();

/**
 * Leaving the foreground, abort this device's direct (WebRTC) connections at once (an experiment,
 * with `WEBRTC`; to propose to sereus's background runner). The app's timers pause soon after and
 * the OS later freezes it, while the native peer connection stays up: the other side then keeps a
 * link nothing here serves, sends into it, and drops it only at its 30 s ping deadline (seen
 * 2026-12-29/30). An abort resets the streams and closes the peer connection now; the other side's
 * channels close at once and its connection within ICE's consent timeout (up to ~17 s), and it can
 * upgrade again when this device returns. Synchronous, so it runs before the pause.
 */
function abortDirectConnections(): void {
  const node = phone.node;
  if (!node) return;
  const nodes = [node.getControlNode(), ...[...node.getStrands().values()].map(s => s.libp2pNode)];
  let aborted = 0;
  for (const n of nodes) {
    for (const c of n?.getConnections() ?? []) {
      if (!c.remoteAddr.toString().includes('/webrtc')) continue;
      try { c.abort(new Error('app left the foreground')); aborted++; } catch { /* already closing */ }
    }
  }
  if (aborted) console.info(`[conn] left the foreground: aborted ${aborted} direct connection(s)`);
}

/**
 * `[conn] aborted` lines (with `WEBRTC`): who aborts a direct connection, and why. libp2p's
 * Connection class is shared by every node here, so its prototype's `abort` is wrapped once, on
 * the first connection seen. Optimystic aborts a connection whose stream open stays pending 3 s
 * (`DeadConnectionError`), which ended healthy phone-to-phone links (2026-12-30).
 */
let abortsWrapped = false;
function logDirectAborts(conn: object): void {
  if (abortsWrapped) return;
  abortsWrapped = true;
  const proto = Object.getPrototypeOf(conn) as { abort(err: Error): void };
  const abort = proto.abort;
  proto.abort = function (this: { remoteAddr: { toString(): string }; direction?: string; timeline?: { open?: number }; streams?: unknown[]; status?: string }, err: Error) {
    if (this.status === 'open' && this.remoteAddr.toString().includes('/webrtc')) {
      const age = this.timeline?.open ? `${((Date.now() - this.timeline.open) / 1000).toFixed(1)} s old` : 'age ?';
      const why = `${err?.name}: ${err?.message}`.replace(/12D3Koo\w+/g, id => id.slice(0, 16));
      console.info(`[conn] aborted a direct connection (${this.direction}, ${age}, ${this.streams?.length ?? '?'} streams): ${why}`);
    }
    return abort.call(this, err);
  };
}

// Only on leaving the foreground. The runner also notifies when only `resuming` or `degraded`
// changes, as it does on the way back, and the direct link formed meanwhile is wanted.
let lastRunnerState: string = runner.state;
runner.onStateChange(state => {
  if (WEBRTC && state === 'background-connected' && lastRunnerState === 'foreground') abortDirectConnections();
  lastRunnerState = state;
  console.info(
    `[CadreService] lifecycle: ${state}${runner.resuming ? ' (resuming)' : ''}${runner.degraded ? ' (degraded)' : ''}`,
  );
  // The runner hibernated every strand on the way out; the model decides which to wake, and
  // in what order (the core's `strands.awaken`: not all at once, 2026-11-17). The kit wakes
  // a hibernated strand only on a push (`serviceWake`), and a read or send wakes its own.
  if (state === 'foreground' && !runner.resuming) foregroundListeners.forEach(fn => fn());
  else if (state !== 'foreground') backgroundListeners.forEach(fn => fn());
});

class CadreServiceImpl {
  /** Run `fn` whenever the app returns to the foreground with its node up. */
  onForeground(fn: () => void): () => void {
    foregroundListeners.add(fn);
    return () => { foregroundListeners.delete(fn); };
  }

  /** Run `fn` whenever the app leaves the foreground. */
  onBackground(fn: () => void): () => void {
    backgroundListeners.add(fn);
    return () => { backgroundListeners.delete(fn); };
  }

  /**
   * The options the node last started with, or will start with: loaded from the kit's
   * saved start on first use, then whatever the last start used. Kept here as well as
   * on the kit, which reports options only while running, so relays and the party id
   * stay known while the node is stopped (a diagnostic stops it; a rebuild passes
   * through stopped).
   */
  private options: PhoneNodeOptions | null = null;
  /** Relays chosen while the node is not running; the next start uses them. */
  private pendingRelays: string[] | null = null;
  /** Noise mode chosen while the node is not running; the next start uses it. */
  private pendingNoiseMode: NoiseCryptoMode | null = null;
  /** How writes are acknowledged (see `setSendMode`); read once from storage, then kept here. */
  private sendModeValue: SendMode | null = null;
  private _startError: string | null = null;
  private _startPromise: Promise<void> | null = null;

  /** `on()` registrations, so `off()` can find the kit's unsubscribe for a handler. */
  private readonly subscriptions: Array<{ event: string; handler: unknown; unsubscribe: () => void }> = [];
  /** Callbacks run after a rebuild-driven restart — see `onRebuilt`. */
  private readonly rebuildHooks: Array<() => void | Promise<void>> = [];
  /** The address set most recently observed. See `watchReachability`. */
  private lastSeenAddrs: string[] = [];
  private reachabilityListener: (() => void) | null = null;
  /** Told when this device's addresses change or its node starts or stops. */
  private readonly reachabilityWatchers = new Set<() => void>();

  /** Subscribe to reachability changes (addresses, reservation, node restarts). */
  onReachabilityChange(callback: () => void): () => void {
    this.reachabilityWatchers.add(callback);
    return () => { this.reachabilityWatchers.delete(callback); };
  }

  private notifyReachability(): void {
    for (const callback of this.reachabilityWatchers) {
      try { callback(); } catch (err) { console.warn('[CadreService] reachability watcher threw:', err); }
    }
  }

  constructor() {
    phone.onStatus(status => this.onStatus(status));
  }

  get isRunning(): boolean {
    return phone.node?.isRunning ?? false;
  }

  get partyId(): string | null {
    return phone.options?.partyId ?? this.options?.partyId ?? null;
  }

  get peerId(): string | undefined {
    return phone.node?.peerId?.toString();
  }

  get startError(): string | null {
    return this._startError;
  }

  get cadreNode(): CadreNode | null {
    return phone.node;
  }

  get controlDatabase(): ControlDatabase | null {
    return phone.node?.getControlDatabase() ?? null;
  }

  /** Live snapshot of strand instances managed by this node. */
  getStrands(): Map<string, StrandInstance> {
    return phone.node?.getStrands() ?? new Map();
  }

  /** Look up a single strand by id (null if not attached). */
  getStrand(strandId: string): StrandInstance | null {
    return phone.node?.getStrands().get(strandId) ?? null;
  }

  // -----------------------------------------------------------------------
  // Owner
  // -----------------------------------------------------------------------

  /**
   * True once owner genesis has run: this device's identity is an owner of its cadre,
   * so it can claim machines into it (the core's `cadre` area; sereus 1.14 claiming).
   */
  get ownerEnrolled(): boolean {
    const status = phone.status;
    return status.state === 'running' && status.owner === 'enrolled';
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  /**
   * Ensure the node is started. Idempotent — concurrent callers share the same
   * in-flight promise.
   */
  async ensureStarted(): Promise<void> {
    if (phone.node?.isRunning) return;
    if (this._startPromise) return this._startPromise;

    this._startPromise = this.doStart();
    try {
      await this._startPromise;
    } catch {
      throw new Error(this._startError ?? 'CadreService failed to start');
    } finally {
      this._startPromise = null;
    }
  }

  /**
   * Start with the options the node last ran with — the kit's saved start, so the
   * party id, relays and Noise mode survive a cold start — or, on first run, as a
   * fresh party. Relays or a Noise mode chosen while stopped override the saved ones.
   */
  private async doStart(): Promise<void> {
    this._startError = null;
    try {
      const base = await this.knownOptions();
      // What this start uses. A change made WHILE it runs (relays set during first-run
      // setup, say) is not in it: it is applied by a restart below, never dropped.
      const relaysUsed = this.pendingRelays;
      const noiseUsed = this.pendingNoiseMode;
      const options: PhoneNodeOptions = {
        ...base,
        relayAddrs: relaysUsed ?? base.relayAddrs,
        ...(noiseUsed ? { noiseCryptoMode: noiseUsed } : {}),
        // The app's own setting, not the kit's saved start: a start saved by an earlier
        // build reads as 'online', and this app defaults to offline mode.
        strandOfflineMode: await this.loadSendMode(),
      };
      console.info('[CadreService] starting node for party', options.partyId);
      await phone.start(options);
      this.options = phone.options ?? options;
      runner.start(); // idempotent
      if (this.pendingRelays === relaysUsed) this.pendingRelays = null;
      if (this.pendingNoiseMode === noiseUsed) this.pendingNoiseMode = null;
      const lateChange: Partial<PhoneNodeOptions> = {
        ...(this.pendingRelays ? { relayAddrs: this.pendingRelays } : {}),
        ...(this.pendingNoiseMode ? { noiseCryptoMode: this.pendingNoiseMode } : {}),
      };
      if (Object.keys(lateChange).length) {
        const relays = this.pendingRelays;
        const noise = this.pendingNoiseMode;
        await this.restartWith(lateChange, 'settings changed while the node was starting');
        if (this.pendingRelays === relays) this.pendingRelays = null;
        if (this.pendingNoiseMode === noise) this.pendingNoiseMode = null;
      }
    } catch (err) {
      this._startError = err instanceof Error ? err.message : String(err);
      console.error('[CadreService] start failed:', this._startError);
      throw err;
    }
  }

  /** The last known options, loading the kit's saved start the first time. */
  private async knownOptions(): Promise<PhoneNodeOptions> {
    if (this.options) return this.options;
    const saved = await phone.loadSavedStart();
    if (saved) {
      this.options = saved.options;
    } else {
      this.options = { partyId: generateUuid(), bootstrapAddrs: [], relayAddrs: [] };
      console.info('[CadreService] first run: new party', this.options.partyId);
    }
    return this.options;
  }

  /** Rebuild the running node with changed options, then let the data layer catch up. */
  private async restartWith(change: Partial<PhoneNodeOptions>, why: string): Promise<void> {
    const current = phone.options ?? (await this.knownOptions());
    console.info(`[CadreService] ${why} — restarting node`);
    await phone.restart({ ...current, ...change });
    this.options = phone.options;
    await this.runRebuildHooks();
  }

  /**
   * Choose how much of Noise's crypto runs natively (`off`, `symmetric`, `full`).
   * Read when the node is BUILT, so changing it on a running node rebuilds it — no
   * identity change; the identity is reloaded from the keychain. Saved with the start.
   */
  async setNoiseCryptoMode(mode: NoiseCryptoMode): Promise<void> {
    if (mode === this.noiseCryptoMode) return;
    if (!phone.node?.isRunning) {
      this.pendingNoiseMode = mode;
      return;
    }
    await this.restartWith({ noiseCryptoMode: mode }, `noise crypto mode -> ${mode}`);
  }

  /**
   * How writes are acknowledged. `offline` (the default): a send returns once saved on
   * this phone and is delivered in the background, its progress shown on the message.
   * `online`: a send waits until the other members take it, which shows the stack's
   * real cost on a phone (docs/async-writes.md §6). Developer setting only.
   */
  async loadSendMode(): Promise<SendMode> {
    if (this.sendModeValue) return this.sendModeValue;
    let saved: string | null = null;
    try { saved = await AsyncStorage.getItem(STORAGE_KEYS.sendMode); } catch { saved = null; }
    this.sendModeValue = saved === 'online' ? 'online' : 'offline';
    return this.sendModeValue;
  }

  get sendMode(): SendMode {
    return this.sendModeValue ?? 'offline';
  }

  /**
   * The one switch between the two modes, applied to every strand at once without a
   * restart (the kit's `setStrandOfflineMode`) and kept for later starts. Going online
   * while writes are still queued is refused: each online write would wait behind them,
   * holding the database, for up to five minutes (sereus strands.md, "Offline mode").
   */
  async setSendMode(mode: SendMode): Promise<void> {
    if (mode === (await this.loadSendMode())) return;
    const node = phone.node;
    if (mode === 'online' && node) {
      let queued = 0;
      for (const strand of node.getStrands().values()) queued += strand.database?.offline?.queueState().depth ?? 0;
      if (queued > 0) throw new Error(`${queued} write${queued === 1 ? ' is' : 's are'} still waiting to send. Switch once they have gone.`);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.sendMode, mode);
    this.sendModeValue = mode;
    if (node?.isRunning) await phone.setStrandOfflineMode(mode);
    console.info(`[CadreService] send mode -> ${mode}`);
  }

  /** What the node is built with, or will be at the next start. */
  get noiseCryptoMode(): NoiseCryptoMode {
    return this.pendingNoiseMode
      ?? phone.options?.noiseCryptoMode
      ?? this.options?.noiseCryptoMode
      ?? DEFAULT_NOISE_CRYPTO_MODE;
  }

  /**
   * The relays this machine is configured with: those of the running node, or the
   * ones the next start will use. They live in the kit's saved start, not in prefs —
   * one copy of the setting.
   */
  /** A code for another machine, such as a browser, to join this person's, and its link (web story 01). */
  async makeMachineCode(): Promise<{ text: string; link: string }> {
    await this.ensureStarted();
    const text = await makeMachineCode(phone);
    return { text, link: buildMachineCodeUrl(text) };
  }

  async getRelayAddrs(): Promise<string[]> {
    if (this.pendingRelays) return [...this.pendingRelays];
    if (phone.options) return [...phone.options.relayAddrs];
    return [...(await this.knownOptions()).relayAddrs];
  }

  /**
   * Point this machine at `addrs` as its relays, and make that true of the running node.
   *
   * Relays are named when the node is BUILT (`network.relayAddrs`): that is what gives
   * a circuit listener to the control node AND to every strand node, and a strand node
   * is what holds a conversation's data. `CadreNode.reserveRelays()` reaches the
   * control node only. So changing relays on a RUNNING node rebuilds it: a few seconds
   * of reconnecting, the same identity, nothing on disk touched. Rare, and the
   * alternative presents as a successful join whose conversation never arrives.
   *
   * Idempotent and fail-soft: an unchanged set does nothing, and a relay that is down
   * leaves the node running and merely unreachable.
   */
  async applyRelays(addrs: string[]): Promise<void> {
    const next = [...addrs];
    const current = await this.getRelayAddrs();
    const unchanged = next.length === current.length && next.every((a, i) => a === current[i]);
    if (unchanged) return;

    // Pending until a node has started with them, so `getRelayAddrs` reports the new
    // set at once, including while a rebuild is under way.
    this.pendingRelays = next;
    if (!phone.node?.isRunning) return;
    try {
      await this.restartWith(
        { relayAddrs: next },
        `relays changed (${next.length}) so strand nodes get them`,
      );
    } finally {
      if (this.pendingRelays === next) this.pendingRelays = null;
    }
  }

  /**
   * The node's live reachability, recomputed on every call — a reservation can be
   * lost after it was granted, so this is read, never cached.
   */
  getRelayReservationState(): RelayReservationState | null {
    return phone.node?.getRelayReservationState() ?? null;
  }

  /** Stop the node gracefully. Idempotent. */
  async stop(): Promise<void> {
    await phone.stop();
    this._startPromise = null;
  }

  // -----------------------------------------------------------------------
  // Status and reachability
  // -----------------------------------------------------------------------

  private connTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * Every 30 s, one `[conn]` line when it changed: this phone's connections over the control node
   * and every strand node, by kind (direct WebRTC, relayed, other). Shows whether WebRTC
   * upgrades relayed connections, and keeps showing it in release builds.
   */
  private logConnections(node: CadreNode): void {
    if (this.connTimer) clearInterval(this.connTimer);
    let last = '';
    this.connTimer = setInterval(() => {
      const kinds = { webrtc: 0, relayed: 0, limited: 0, other: 0 };
      const nodes = [node.getControlNode(), ...[...node.getStrands().values()].map(s => (s as { libp2pNode?: unknown }).libp2pNode)];
      for (const n of nodes) {
        for (const c of (n as { getConnections?(): Array<{ remoteAddr: { toString(): string }; limits?: unknown }> } | null)?.getConnections?.() ?? []) {
          if (WEBRTC) logDirectAborts(c);
          const addr = c.remoteAddr.toString();
          // `/webrtc` first: a WebRTC connection signalled through a relay carries `/p2p-circuit` too.
          if (addr.includes('/webrtc')) kinds.webrtc++;
          else if (addr.includes('/p2p-circuit')) {
            kinds.relayed++;
            // A relay's time or byte cap on the circuit: the relay closes it when reached.
            if (c.limits) kinds.limited++;
          } else kinds.other++;
        }
      }
      const line = `[conn] direct webrtc ${kinds.webrtc}, relayed ${kinds.relayed} (limited ${kinds.limited}), other ${kinds.other}`;
      if (line !== last) { console.info(line); last = line; }
    }, 30_000);
  }

  private onStatus(status: PhoneNodeStatus): void {
    this.notifyReachability();
    switch (status.state) {
      case 'running':
        console.info(
          `[CadreService] ✓ node running. Peer ID: ${status.node.peerId?.toString()} — owner genesis: ${status.owner}`,
        );
        this.watchReachability(status.node);
        this.logConnections(status.node);
        if (PERF_LOG) {
          // How busy the JS thread is, against how many strands are up (each runs its own node).
          this.loopNode = status.node;
          if (!this.stopLoopLag) {
            this.stopLoopLag = startLoopLag(r => {
              const strands = [...(this.loopNode?.getStrands().values() ?? [])];
              const live = strands.filter(s => s.status !== 'hibernating').length;
              console.info(`[loop] ${live}/${strands.length} strands up: ${formatLoopLag(r)}`);
            });
          }
        }
        break;
      case 'failed':
        this._startError = status.error.message;
        this.unwatchReachability();
        break;
      case 'removed':
        // An owner removed this device from its cadre. The kit has stopped the node and
        // deleted that cadre's data. Showing it and offering a way back is Phase 7b, step 8.
        console.warn('[CadreService] this device was removed from its cadre');
        this._startError = 'This device was removed from its network.';
        this.unwatchReachability();
        break;
      default:
        this.unwatchReachability();
    }
  }

  /** Stable comparison key for an address set; order from libp2p is not stable. */
  private static addrsKey(addrs: string[]): string {
    return [...addrs].sort().join('|');
  }

  /**
   * Log every change in this node's own addresses. A relay reservation being granted,
   * lost or moved shows up here (libp2p's `self:peer:update`), and it is the single
   * most useful signal we have about how the stack is doing on a phone. Address SETS
   * are compared, because the event also fires for changes that leave them unchanged.
   */
  private stopLoopLag: (() => void) | null = null;
  private loopNode: CadreNode | null = null;

  private watchReachability(node: CadreNode): void {
    this.unwatchReachability();
    const controlNode = node.getControlNode();
    if (!controlNode) return;

    const onSelfUpdate = () => {
      if (!node.isRunning) return;
      const current = node.getMultiaddrs();
      if (CadreServiceImpl.addrsKey(current) === CadreServiceImpl.addrsKey(this.lastSeenAddrs)) return;
      const previous = this.lastSeenAddrs;
      this.lastSeenAddrs = current;
      console.info(`[CadreService] reachability ${previous.length} → ${current.length} address(es)`);
      this.notifyReachability();
    };
    controlNode.addEventListener('self:peer:update', onSelfUpdate);
    this.reachabilityListener = () => controlNode.removeEventListener('self:peer:update', onSelfUpdate);
  }

  private unwatchReachability(): void {
    this.reachabilityListener?.();
    this.reachabilityListener = null;
    this.lastSeenAddrs = [];
  }

  // -----------------------------------------------------------------------
  // Events
  // -----------------------------------------------------------------------

  /**
   * Subscribe for the life of the app, not the life of one node. The kit re-attaches
   * every subscription to each node it builds, so a rebuild (relays, Noise mode) does
   * not silently drop `strand:discovered` — which once left a formed strand unattached
   * on the host while the joiner waited out its first-sync budget.
   */
  on<K extends keyof CadreNodeEvents>(event: K, handler: EventHandler<CadreNodeEvents[K]>): void {
    const unsubscribe = phone.on(event, handler);
    this.subscriptions.push({ event, handler, unsubscribe });
  }

  off<K extends keyof CadreNodeEvents>(event: K, handler: EventHandler<CadreNodeEvents[K]>): void {
    const i = this.subscriptions.findIndex(s => s.event === event && s.handler === handler);
    if (i < 0) return;
    this.subscriptions[i].unsubscribe();
    this.subscriptions.splice(i, 1);
  }

  /**
   * Run after a REBUILD-driven restart (not the first start), so the data layer can
   * re-read anything the old node was told while it was going away. The subscriptions
   * cover future events; this covers the window during the rebuild.
   */
  onRebuilt(cb: () => void | Promise<void>): () => void {
    this.rebuildHooks.push(cb);
    return () => {
      const i = this.rebuildHooks.indexOf(cb);
      if (i >= 0) this.rebuildHooks.splice(i, 1);
    };
  }

  private async runRebuildHooks(): Promise<void> {
    for (const cb of this.rebuildHooks) {
      try {
        await cb();
      } catch (err) {
        console.warn('[CadreService] rebuild hook failed:', err);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** UUID v4 from crypto.getRandomValues (polyfilled in index.js). */
function generateUuid(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (buf: Uint8Array) => void } }).crypto;
  if (typeof c?.getRandomValues !== 'function') {
    throw new Error('crypto.getRandomValues is unavailable; cannot mint a party id');
  }
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const cadreService = new CadreServiceImpl();
export default cadreService;
