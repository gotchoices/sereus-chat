/**
 * webrtc-diagnostics.ts — `[ice]` log lines for every WebRTC peer connection (the ones libp2p's
 * WebRTC transport makes included): which candidates each side offers (host = a LAN address,
 * srflx = a public address learned through STUN, relay = TURN), how ICE progresses, and on
 * success or failure which candidate pair it used. Says whether a direct connection failed for
 * want of STUN, of a hole punch, or of anything at all. Addresses are not logged, only kinds.
 *
 * Installed once, when `WEBRTC` is on (CadreService). Wraps `dispatchEvent` on
 * react-native-webrtc's RTCPeerConnection and `addIceCandidate`, both on the prototype.
 *
 * With `channels` (config `WEBRTC_CHANNEL_LOG`), also `[dc]` and `[js]` lines. libp2p opens a data
 * channel per stream (every ping, every sync request), and direct links between phones died when
 * one channel's stream hung (react-native-webrtc#1878, 2026-12-30). `[dc]`, every 5 s per peer
 * connection: channels made, opened and closed, those open now, any stuck `connecting` or with
 * unsent bytes for 5 s, the highest id, how long since a message was received or sent, and
 * messages the native side sent for a channel JavaScript had not been told of. Also one line per
 * channel that opens or answers slowly, gets stuck, or reuses an id still in use. `[js]`: the
 * event loop late by over a second.
 */
import { NativeEventEmitter, NativeModules } from 'react-native';
import { RTCPeerConnection } from 'react-native-webrtc';

/**
 * The native event stream itself, beside react-native-webrtc's own listeners (same order): a
 * message whose channel (`reactTag`) has not been announced yet — by `peerConnectionDidOpenDataChannel`
 * for a channel the other side opened, or by `createDataChannel` for this side's — has no JS channel
 * to land on and is dropped. Counted as orphans; channels the other side opened that close having
 * received nothing are counted as silent. (Phone-to-phone direct links lose a new stream's first
 * data now and then: the other side resets it at its 10 s negotiation timeout, 2026-12-30.)
 */
const announced = new Set<string>();
const remoteOpened = new Set<string>();
const rxByTag = new Map<string, number>();
const native = { orphans: 0, orphanTags: [] as string[], silent: 0, remoteClosed: 0 };
let nativeWatch = false;
function watchNativeEvents(): void {
  if (nativeWatch) return;
  nativeWatch = true;
  const emitter = new NativeEventEmitter(NativeModules.WebRTCModule);
  emitter.addListener('peerConnectionDidOpenDataChannel', (ev: { dataChannel?: { reactTag?: string } }) => {
    const tag = ev.dataChannel?.reactTag;
    if (tag) { announced.add(tag); remoteOpened.add(tag); }
  });
  emitter.addListener('dataChannelReceiveMessage', (ev: { reactTag?: string }) => {
    const tag = ev.reactTag ?? '?';
    if (!announced.has(tag)) {
      native.orphans++;
      if (native.orphanTags.length < 5) native.orphanTags.push(tag);
    }
    rxByTag.set(tag, (rxByTag.get(tag) ?? 0) + 1);
  });
  emitter.addListener('dataChannelStateChanged', (ev: { reactTag?: string; state?: string }) => {
    const tag = ev.reactTag ?? '?';
    if (ev.state !== 'closed') return;
    if (remoteOpened.has(tag)) {
      native.remoteClosed++;
      if (!rxByTag.get(tag)) native.silent++;
      remoteOpened.delete(tag);
    }
    rxByTag.delete(tag);
  });
}

type Candidate = { candidate?: string } | null | undefined;
type Pc = {
  iceConnectionState: string;
  getStats(): Promise<Map<string, Record<string, unknown>>>;
};

let installed = false;
/** The NAT check's own peer connection, kept out of the `[ice]` lines. */
const quiet = new WeakSet<object>();
let nextId = 0;
const ids = new WeakMap<object, number>();
const idOf = (pc: object) => ids.get(pc) ?? (ids.set(pc, ++nextId), nextId);

/** "host udp v4 private" from an SDP candidate line, without the address. */
function describe(c: Candidate): string {
  const line = c?.candidate ?? '';
  if (!line) return 'end-of-candidates';
  const f = line.replace(/^candidate:/, '').split(' ');
  // foundation component protocol priority address port "typ" type …
  const [, , proto, , addr] = f;
  const type = f[f.indexOf('typ') + 1] ?? '?';
  const family = addr?.includes(':') ? 'v6' : addr?.endsWith('.local') ? 'mdns' : 'v4';
  const scope = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fe80:|fd|fc)/i.test(addr ?? '') ? ' private' : '';
  return `${type} ${proto?.toLowerCase()} ${family}${scope}`;
}

async function selectedPair(pc: Pc): Promise<string> {
  try {
    const stats = await pc.getStats();
    const all = [...stats.values()];
    const pairs = all.filter(s => s.type === 'candidate-pair');
    const pair = pairs.find(p => p.nominated && p.state === 'succeeded') ?? pairs.find(p => p.state === 'succeeded');
    const kinds = pairs.reduce<Record<string, number>>((acc, p) => { acc[String(p.state)] = (acc[String(p.state)] ?? 0) + 1; return acc; }, {});
    const summary = `pairs ${JSON.stringify(kinds)}`;
    if (!pair) return `no working pair; ${summary}`;
    const cand = (id: unknown) => all.find(s => s.id === id);
    const l = cand(pair.localCandidateId), r = cand(pair.remoteCandidateId);
    return `using local ${String(l?.candidateType)} ${String(l?.protocol)} ↔ remote ${String(r?.candidateType)} ${String(r?.protocol)}; ${summary}`;
  } catch (err) {
    return `stats unavailable (${err instanceof Error ? err.message : String(err)})`;
  }
}

/** One peer connection's data channels, for the `[dc]` lines. */
type Dc = { readyState: string; id: number; bufferedAmount: number; label: string };
type DcStats = {
  made: number; opened: number; closed: number; errors: number; maxId: number;
  live: Map<Dc, ChannelInfo>;
  lastRx: number; lastTx: number; pcClosed: boolean;
  /** close() called → `close` event, for channels closed in this 5 s window (ms). */
  closeMs: number[];
};
/** One channel's timeline: made, opened (local ones), first message received. */
type ChannelInfo = { since: number; bufferedSince: number | null; local: boolean; openedAt: number | null; firstRxAt: number | null; stuckLogged?: boolean };
/** When this side called close() on a channel, for the close-latency figures. */
const closeCalledAt = new WeakMap<object, number>();
const dcStats = new Map<number, DcStats>();
const dcOwner = new WeakMap<object, number>();
let dcTimer: ReturnType<typeof setInterval> | null = null;
/** A channel open or first reply slower than this is logged on its own. */
const SLOW_MS = 1000;

/**
 * `[js]` lines: the event loop late by over a second. A phone whose JS stalls answers nothing
 * meanwhile, and its peer may judge the connection dead.
 */
function watchEventLoop(): void {
  const every = 200;
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last - every > 1000) console.info(`[js] event loop stalled ${now - last - every} ms`);
    last = now;
  }, every);
}

function trackChannel(pcId: number, ch: Dc, local: boolean): void {
  const st = dcStats.get(pcId) ?? (dcStats.set(pcId, { made: 0, opened: 0, closed: 0, errors: 0, maxId: -1, live: new Map(), lastRx: 0, lastTx: 0, pcClosed: false, closeMs: [] }), dcStats.get(pcId)!);
  st.made++;
  // libp2p opens a channel per stream, so ids are reused within milliseconds. A new channel on an
  // id whose previous channel here has not closed yet (its SCTP stream reset still running) is
  // the suspect in streams that never open on the other side (2026-12-30).
  const now = Date.now();
  for (const [prev, pi] of st.live) {
    if (prev !== ch && prev.id === ch.id && prev.readyState !== 'closed') {
      console.info(`[dc] pc${pcId} ${local ? 'local' : 'remote'} channel ${ch.id} (${ch.readyState}) made while the previous channel ${ch.id} is ${prev.readyState} (${pi.local ? 'local' : 'remote'}, ${now - pi.since} ms old)`);
    }
  }
  // An outgoing channel can already be open when created: libwebrtc opens it on sending its OPEN.
  st.live.set(ch, { since: now, bufferedSince: null, local, openedAt: !local || ch.readyState === 'open' ? now : null, firstRxAt: null });
  dcOwner.set(ch, pcId);
  wrapChannelPrototype(ch);
  dcTimer ??= setInterval(reportChannels, 5000);
}

let channelProtoWrapped = false;
function wrapChannelPrototype(ch: object): void {
  if (channelProtoWrapped) return;
  channelProtoWrapped = true;
  const proto = Object.getPrototypeOf(ch) as { dispatchEvent(ev: { type: string }): boolean; send(d: unknown): void };
  const dispatch = proto.dispatchEvent;
  proto.dispatchEvent = function (this: Dc, ev) {
    const st = dcStats.get(dcOwner.get(this) ?? -1);
    if (st) {
      const info = st.live.get(this);
      const now = Date.now();
      if (ev.type === 'message') {
        st.lastRx = now;
        // A stream's first reply (its protocol negotiation) later than Optimystic's 3 s
        // dead-connection delay gets the whole connection aborted (2026-12-30).
        if (info && info.firstRxAt === null) {
          info.firstRxAt = now;
          const from = info.openedAt ?? info.since;
          if (now - from > SLOW_MS) console.info(`[dc] pc${dcOwner.get(this)} ${info.local ? 'local' : 'remote'} channel ${this.id}: first message ${now - from} ms after ${info.openedAt !== null ? 'open' : 'creation'}`);
        }
      } else if (ev.type === 'open') {
        st.opened++; if (this.id > st.maxId) st.maxId = this.id;
        if (info && info.openedAt === null) {
          info.openedAt = now;
          if (now - info.since > SLOW_MS) console.info(`[dc] pc${dcOwner.get(this)} local channel ${this.id}: opened ${now - info.since} ms after creation`);
        }
      } else if (ev.type === 'close') {
        if (info && info.openedAt === null) console.info(`[dc] pc${dcOwner.get(this)} local channel ${this.id}: closed after ${now - info.since} ms, never opened`);
        else if (info && info.firstRxAt === null && info.local) console.info(`[dc] pc${dcOwner.get(this)} local channel ${this.id}: closed after ${now - info.since} ms, nothing received`);
        st.closed++; st.live.delete(this);
        const t = closeCalledAt.get(this);
        if (t !== undefined) st.closeMs.push(Date.now() - t);
      }
      else if (ev.type === 'error') { st.errors++; console.info(`[dc] pc${dcOwner.get(this)} channel ${this.id} error (${this.readyState})`); }
    }
    return dispatch.call(this, ev);
  };
  const closeFn = (proto as unknown as { close(): void }).close;
  (proto as unknown as { close(): void }).close = function (this: Dc) {
    if (!closeCalledAt.has(this)) closeCalledAt.set(this, Date.now());
    return closeFn.call(this);
  };
  const send = proto.send;
  proto.send = function (this: Dc, d: unknown) {
    const st = dcStats.get(dcOwner.get(this) ?? -1);
    if (st) st.lastTx = Date.now();
    return send.call(this, d);
  };
}

function reportChannels(): void {
  const now = Date.now();
  for (const [pcId, st] of dcStats) {
    let open = 0, connecting = 0, stuck = 0, unsent = 0;
    const stuckIds: number[] = [];
    for (const [ch, info] of st.live) {
      if (ch.readyState === 'open') open++;
      if (ch.readyState === 'connecting') {
        connecting++;
        if (now - info.since > 5000) {
          stuck++; stuckIds.push(ch.id);
          if (!info.stuckLogged) { info.stuckLogged = true; console.info(`[dc] pc${pcId} ${info.local ? 'local' : 'remote'} channel ${ch.id} stuck connecting, made ${now - info.since} ms ago`); }
        }
      }
      if (ch.bufferedAmount > 0) { info.bufferedSince ??= now; if (now - info.bufferedSince > 5000) unsent++; } else info.bufferedSince = null;
      if (ch.readyState === 'closed') st.live.delete(ch);
    }
    const ago = (t: number) => (t ? `${((now - t) / 1000).toFixed(1)}s` : 'never');
    const closes = st.closeMs.length ? `; close ${st.closeMs.length}× max ${Math.max(...st.closeMs)} ms median ${[...st.closeMs].sort((a, b) => a - b)[Math.floor(st.closeMs.length / 2)]} ms` : '';
    st.closeMs = [];
    console.info(`[dc] pc${pcId} made ${st.made} opened ${st.opened} closed ${st.closed} errors ${st.errors}; open ${open} connecting ${connecting}${stuck ? ` STUCK ${stuck} [${stuckIds.slice(0, 8).join(',')}]` : ''}${unsent ? ` UNSENT ${unsent}` : ''}; max id ${st.maxId}; rx ${ago(st.lastRx)} tx ${ago(st.lastTx)} ago${closes}; native: orphan msgs ${native.orphans}${native.orphanTags.length ? ` [${native.orphanTags.join(',')}]` : ''}, silent remote channels ${native.silent}/${native.remoteClosed}${st.pcClosed ? ' (pc closed)' : ''}`);
    if (st.pcClosed) dcStats.delete(pcId);
  }
}

export function installWebRTCDiagnostics({ channels }: { channels: boolean }): void {
  if (installed) return;
  installed = true;
  if (channels) watchEventLoop();
  const proto = RTCPeerConnection.prototype as unknown as {
    dispatchEvent(ev: { type: string; candidate?: Candidate }): boolean;
    addIceCandidate(c: Candidate): Promise<void>;
  };
  const dispatch = proto.dispatchEvent;
  proto.dispatchEvent = function (this: Pc, ev) {
    if (quiet.has(this)) return dispatch.call(this, ev);
    const id = idOf(this);
    if (ev.type === 'datachannel') {
      const ch = (ev as unknown as { channel?: Dc }).channel;
      if (ch && channels) trackChannel(id, ch, false);
    }
    if (ev.type === 'icecandidate') {
      console.info(`[ice] pc${id} local ${describe(ev.candidate)}`);
    } else if (ev.type === 'iceconnectionstatechange') {
      const state = this.iceConnectionState;
      console.info(`[ice] pc${id} ${state}`);
      if (state === 'connected' || state === 'failed') {
        void selectedPair(this).then(s => console.info(`[ice] pc${id} ${state}: ${s}`));
      }
    }
    return dispatch.call(this, ev);
  };
  // Who closes a peer connection: its caller's stack, a few frames, decoded afterwards with
  // the build's source map (metro-symbolicate). Connections were closing 20–80 s after
  // connecting (2026-11-14), and nothing in the logs said why.
  const close = (proto as unknown as { close(): void }).close;
  (proto as unknown as { close(): void }).close = function (this: Pc) {
    if (!quiet.has(this)) {
      const frames = (new Error().stack ?? '').split('\n').slice(2, 12).map(f => f.trim()).join(' | ');
      console.info(`[ice] pc${idOf(this)} close called (state ${this.iceConnectionState}) from: ${frames}`);
      const st = dcStats.get(idOf(this));
      if (st) { st.pcClosed = true; reportChannels(); }
    }
    return close.call(this);
  };
  // Channels this side opens (libp2p's outbound streams).
  if (channels) {
    watchNativeEvents();
    const create = (proto as unknown as { createDataChannel(label: string, init?: unknown): Dc }).createDataChannel;
    (proto as unknown as { createDataChannel(label: string, init?: unknown): Dc }).createDataChannel = function (this: Pc, label: string, init?: unknown) {
      const ch = create.call(this, label, init);
      const tag = (ch as unknown as { _reactTag?: string })._reactTag;
      if (tag) announced.add(tag);
      if (!quiet.has(this)) trackChannel(idOf(this), ch, true);
      return ch;
    };
  }
  const add = proto.addIceCandidate;
  proto.addIceCandidate = function (this: Pc, c) {
    console.info(`[ice] pc${idOf(this)} remote ${describe(c)}`);
    return add.call(this, c);
  };
}

/** Public STUN servers beside the relays' own, for the NAT check only. */
const EXTRA_STUN = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

/**
 * Logs this network's NAT mapping, the thing that decides whether a hole punch can work: one
 * local socket asks several STUN servers for its public address. The same public port from
 * all of them is a cone (endpoint-independent) NAT, which punches; a different port per
 * server is a symmetric NAT, which punches only against a lenient partner, and otherwise
 * needs TURN. No addresses are logged.
 */
export async function logNatMapping(stun: Array<{ urls: string | string[] }>): Promise<void> {
  const urls = [...stun.flatMap(s => (Array.isArray(s.urls) ? s.urls : [s.urls])), ...EXTRA_STUN];
  // One server per entry, so each answers for itself.
  const pc = new RTCPeerConnection({ iceServers: urls.map(u => ({ urls: u })) }) as unknown as {
    createDataChannel(label: string): unknown;
    createOffer(): Promise<unknown>;
    setLocalDescription(d: unknown): Promise<void>;
    addEventListener(type: string, fn: (ev: { candidate?: Candidate }) => void): void;
    close(): void;
  };
  quiet.add(pc);
  const byBase = new Map<string, Set<string>>();   // local socket → public ip:port seen
  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 8000);
      pc.addEventListener('icecandidate', (ev) => {
        const line = ev.candidate?.candidate;
        if (!line) { clearTimeout(timer); resolve(); return; }
        const f = line.replace(/^candidate:/, '').split(' ');
        if (f[f.indexOf('typ') + 1] !== 'srflx' || f[2]?.toLowerCase() !== 'udp') return;
        const base = `${f[f.indexOf('raddr') + 1]}:${f[f.indexOf('rport') + 1]}`;
        const set = byBase.get(base) ?? byBase.set(base, new Set()).get(base)!;
        set.add(`${f[4]}:${f[5]}`);
      });
      pc.createDataChannel('nat-check');
      void pc.createOffer().then(o => pc.setLocalDescription(o));
    });
  } finally {
    pc.close();
  }
  const sockets = [...byBase.values()];
  const most = Math.max(0, ...sockets.map(s => s.size));
  const verdict = !sockets.length ? 'no STUN answers (UDP blocked?)'
    : most > 1 ? `SYMMETRIC: one local socket got ${most} different public addresses from ${urls.length} STUN servers`
    : `cone (endpoint-independent): each local socket got one public address (${sockets.length} socket(s), ${urls.length} STUN servers)`;
  console.info(`[ice] NAT mapping: ${verdict}`);
}
