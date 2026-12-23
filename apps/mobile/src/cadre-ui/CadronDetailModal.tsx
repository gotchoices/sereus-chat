/**
 * CadronDetailModal — one cadron in full (story 42, step 10): everything this device knows about
 * one of the person's machines, opened by touching its card. The list stays a summary; this is for
 * when the person, or somebody helping them, needs more.
 *
 * Today it shows what `CadreMachine` already carries (`@serfab/cadre-client` 2.5): its identity,
 * status, and each address it published with where it reaches from. When the model offers
 * `cadre.detail` (cadre-client's next release), it also shows how the cadron came into the cadre,
 * the connection this device holds to it, what it announced about itself, and which strands it
 * serves. The modal looks for that call, so the sections appear once the release is installed.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {
  ADDRESS_KIND_RANK,
  addressKind,
  cadronPresence,
  isPublicAddress,
  reachesAnywhere,
  shortPeerId,
  suggestedName,
  type CadreMachine,
  type CadreView,
  type CadronAddressKind,
} from '@serfab/cadre-client';
import { useCadreTheme, type CadreManagerTheme } from './theme';

/**
 * TODO(cadre-client > 2.5.0): `CadronDetail` and `CadreModel.detail` ship in the next release
 * (sereus branch `cadron-detail`). Then import the type from `@serfab/cadre-client`, drop this
 * local copy, and call `model.cadre.detail?.(peerId)` directly instead of through `detailCall`.
 */
type CadronDetailLike = {
  /** Most useful first (from cadre-client after 2.5.0). */
  addresses: Array<{ address: string; reach: 'anywhere' | 'home-network'; relayed: boolean }>;
  admission: { kind: 'owner'; ownerFingerprint: string; byThisDevice: boolean } | { kind: 'invitation'; issuerFingerprint: string | null } | null;
  connections: Array<{ address: string; path: 'direct' | 'relayed'; transport: string; direction: 'inbound' | 'outbound'; since: number | null }>;
  identity: { agent: string | null; relays: boolean; protocols: string[] } | null;
  strands: { serves: string[]; reads: string[]; total: number } | null;
};
type DetailResult = { ok: true; value: CadronDetailLike } | { ok: false; error: { message: string } };

/** One address as the card shows it: what it is, and where it sorts. */
type AddressView = { address: string; label: string; rank: number; anywhere: boolean };

/**
 * `addressKind` judges only what a phone can dial (WebSocket, WebRTC, relay). A plain TCP address
 * is for other machines; its host is still worth judging, so it is labelled by that and sorted
 * after everything a phone can use.
 */
function describeAddress(address: string): AddressView {
  const kind = addressKind(address);
  if (kind) return { address, label: STRINGS.kind[kind], rank: ADDRESS_KIND_RANK[kind], anywhere: reachesAnywhere(kind) };
  const loopback = /\/ip4\/127\.|\/ip6\/::1\//.test(address);
  const where = loopback ? 'loopback' : isPublicAddress(address) ? 'public' : 'private';
  if (/\/tcp\/\d+(\/p2p\/|$)/.test(address)) {
    return { address, label: STRINGS.tcp[where], rank: 5 + ['public', 'private', 'loopback'].indexOf(where), anywhere: false };
  }
  return { address, label: STRINGS.unknownKind, rank: 8, anywhere: false };
}

const isName = (address: string) => /^\/dns[46a]?\//.test(address);

/**
 * Most useful first: reachable from anywhere, relayed, WebRTC, home network, the machine itself, then
 * TCP. Within a rank a name comes before a bare IP: it is what the person set up, and outlives the IP.
 */
function byUsefulness(addresses: readonly string[]): AddressView[] {
  return [...new Set(addresses)].map(describeAddress)
    .sort((a, b) => a.rank - b.rank || Number(isName(b.address)) - Number(isName(a.address)));
}

/** One row per distinct connection (libp2p can hold two to the same address), with how many. */
function distinctConnections(list: CadronDetailLike['connections']): Array<CadronDetailLike['connections'][number] & { count: number }> {
  const byKey = new Map<string, CadronDetailLike['connections'][number] & { count: number }>();
  for (const c of list) {
    const key = `${c.address}|${c.direction}|${c.path}`;
    const seen = byKey.get(key);
    if (seen) seen.count += 1; else byKey.set(key, { ...c, count: 1 });
  }
  return [...byKey.values()];
}

/** The model's `cadre.detail`, when this cadre-client has it. */
function detailCall(model: CadreView): ((peerId: string) => Promise<DetailResult>) | null {
  const fn = (model.cadre as { detail?: (peerId: string) => Promise<DetailResult> }).detail;
  return typeof fn === 'function' ? fn.bind(model.cadre) : null;
}

const STRINGS = {
  thisDevice: 'This device',
  machine: 'Machine',
  status: 'STATUS',
  identity: 'IDENTITY',
  addresses: 'WHERE IT CAN BE REACHED',
  joined: 'HOW IT JOINED',
  connection: 'CONNECTION NOW',
  announced: 'WHAT IT ANNOUNCED',
  strands: 'STRANDS',
  presence: {
    connected: 'Connected to this device now',
    recent: 'Seen recently',
    quiet: 'Not seen lately',
    unknown: 'Not seen yet',
  } as const,
  alwaysOn: 'Says it stays on',
  notAlwaysOn: 'Does not say it stays on',
  trusted: 'Verified as one of your machines',
  notVerified: 'Not verified: its record has not passed this device\'s check',
  pendingTrust: 'Not checked yet: its record has not reached this device',
  preferred: 'Named first in your invitations',
  lastSeen: (at: number) => `Last heard from ${new Date(at).toLocaleString()}`,
  peerId: 'Peer id',
  identityKey: 'Identity key',
  tapToCopy: 'tap to copy',
  noAddresses: 'It has not published an address this device has seen.',
  selfNoAddresses: 'A phone has no address of its own. People reach it through a relay, or through your machines that stay on.',
  moreAddresses: (n: number) => `Show ${n} more address${n === 1 ? '' : 'es'}`,
  fewerAddresses: 'Show fewer',
  tcp: {
    public: 'TCP, for other machines (not phones): a public address',
    private: 'TCP, for other machines (not phones): home network only',
    loopback: 'TCP, for other machines (not phones): that machine itself',
  },
  kind: {
    relay: 'Through a relay',
    webrtc: 'WebRTC, signalled through a relay',
    name: 'A public name: reachable from anywhere',
    public: 'A public address: reachable from anywhere',
    private: 'A home-network address: only on its own network',
    loopback: 'Only on that machine itself',
  } satisfies Record<CadronAddressKind, string>,
  unknownKind: 'An address this app cannot judge',
  byYourKey: (fp: string) => `Added by your owner key ${fp}, on this device`,
  byOwnerKey: (fp: string) => `Added by owner key ${fp}`,
  byInvitation: (fp: string | null) => `Joined by invitation${fp ? `, issued by owner key ${fp}` : ''}`,
  admissionUnknown: 'Its record does not say.',
  notConnected: 'This device holds no connection to it right now.',
  transport: { websocket: 'WebSocket', webrtc: 'WebRTC', 'webrtc-direct': 'WebRTC (direct)', 'circuit-relay': 'relay', tcp: 'TCP' } as Record<string, string>,
  connectionLine: (c: CadronDetailLike['connections'][number] & { count: number }) =>
    `${c.path === 'direct' ? 'Direct' : 'Through a relay'} · ${STRINGS.transport[c.transport] ?? c.transport} · ${c.direction === 'outbound' ? 'this device dialed it' : 'it dialed this device'}`
    + (c.since ? ` · since ${new Date(c.since).toLocaleTimeString()}` : '')
    + (c.count > 1 ? ` (${c.count} connections)` : ''),
  software: (agent: string | null) => `Software: ${agent ?? 'not stated'}`,
  relays: (yes: boolean) => (yes ? 'Offers a relay: other machines can reach your network through it' : 'Does not offer a relay'),
  protocols: (n: number) => `${n} protocol${n === 1 ? '' : 's'} announced`,
  notIdentified: 'Nothing announced yet: it is identified over a live connection.',
  strandsLine: (s: NonNullable<CadronDetailLike['strands']>) => s.total === 0 ? 'You have no strands yet.' :
    `Holds ${s.serves.length} of your ${s.total} strand${s.total === 1 ? '' : 's'}`
    + (s.reads.length ? `; takes part in ${s.reads.length} more without storing them` : ''),
  strandsUnknown: 'Could not read which strands it holds just now.',
  loadingMore: 'Reading more about it…',
  moreFailed: 'Could not read more about it just now.',
};

interface Props {
  visible: boolean;
  /** The cadron to show, as the list has it. */
  machine: CadreMachine | null;
  model: CadreView;
  onClose: () => void;
  /** Copy a value (the host's clipboard), with its own confirmation. */
  onCopy: (value: string) => void;
}

export default function CadronDetailModal({ visible, machine, model, onClose, onCopy }: Props) {
  const theme = useCadreTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [allAddresses, setAllAddresses] = useState(false);
  const [more, setMore] = useState<{ state: 'idle' | 'loading' | 'failed' } | { state: 'ready'; value: CadronDetailLike }>({ state: 'idle' });

  // The rest, from cadre-client's `detail`, read each time the card opens: it changes as the
  // cadron connects and drops, and costs one read per strand, so it is never read for the list.
  useEffect(() => {
    const call = detailCall(model);
    if (!visible) setAllAddresses(false);
    if (!visible || !machine || !call) { setMore({ state: 'idle' }); return; }
    let live = true;
    setMore({ state: 'loading' });
    call(machine.peerId)
      .then(r => { if (live) setMore(r.ok ? { state: 'ready', value: r.value } : { state: 'failed' }); })
      .catch(() => { if (live) setMore({ state: 'failed' }); });
    return () => { live = false; };
  }, [visible, machine, model]);

  if (!machine) return null;
  const host = suggestedName(machine);
  const title = machine.thisDevice ? STRINGS.thisDevice : machine.name || host || `${STRINGS.machine} ${shortPeerId(machine.peerId)}`;
  const presence = cadronPresence(machine);
  const detail = more.state === 'ready' ? more.value : null;
  // Sorted here whatever cadre-client returned (3.0.0's `detail` does not sort).
  const addresses = byUsefulness(detail ? detail.addresses.map(a => a.address) : machine.addresses);
  // The ones that reach from anywhere, or all when none does; the rest behind "Show more".
  const primary = addresses.some(a => a.anywhere) ? addresses.filter(a => a.anywhere) : addresses;
  const shown = allAddresses ? addresses : primary;
  const hidden = addresses.length - primary.length;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card} testID="cadron-detail">
          <View style={styles.header}>
            <Ionicons name={machine.thisDevice ? 'phone-portrait-outline' : 'server-outline'} size={20} color={theme.textPrimary} />
            <Text style={[styles.title, styles.grow]} numberOfLines={1}>{title}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.body}>
            {!machine.thisDevice ? (
              <Section label={STRINGS.status} styles={styles}>
                <Line styles={styles}>{STRINGS.presence[presence]}</Line>
                {machine.lastSeenAt && presence !== 'connected' ? <Line styles={styles}>{STRINGS.lastSeen(machine.lastSeenAt)}</Line> : null}
                <Line styles={styles}>{machine.alwaysOn ? STRINGS.alwaysOn : STRINGS.notAlwaysOn}</Line>
                <Line styles={styles}>
                  {machine.trusted === false ? STRINGS.notVerified : machine.trusted == null ? STRINGS.pendingTrust : STRINGS.trusted}
                </Line>
                {machine.preferred ? <Line styles={styles}>{STRINGS.preferred}</Line> : null}
              </Section>
            ) : null}

            <Section label={STRINGS.identity} styles={styles}>
              <Copyable label={STRINGS.peerId} value={machine.peerId} onCopy={onCopy} styles={styles} />
              {machine.publicKey ? <Copyable label={STRINGS.identityKey} value={machine.publicKey} onCopy={onCopy} styles={styles} /> : null}
            </Section>

            <Section label={STRINGS.addresses} styles={styles}>
              {addresses.length === 0
                ? <Line styles={styles} muted>{machine.thisDevice ? STRINGS.selfNoAddresses : STRINGS.noAddresses}</Line>
                : null}
              {shown.map(({ address, label, anywhere }) => (
                <View key={address} style={styles.item}>
                  <Text style={[styles.line, anywhere ? null : styles.muted]}>{label}</Text>
                  <TouchableOpacity onPress={() => onCopy(address)} accessibilityRole="button" accessibilityLabel={`${address}, ${STRINGS.tapToCopy}`}>
                    <Text style={[styles.mono]} selectable>{address}</Text>
                  </TouchableOpacity>
                </View>
              ))}
              {hidden > 0 ? (
                <TouchableOpacity onPress={() => setAllAddresses(v => !v)} accessibilityRole="button" testID="cadron-more-addresses">
                  <Text style={styles.link}>{allAddresses ? STRINGS.fewerAddresses : STRINGS.moreAddresses(hidden)}</Text>
                </TouchableOpacity>
              ) : null}
            </Section>

            {more.state === 'loading' ? (
              <View style={styles.loading}>
                <ActivityIndicator color={theme.accent} />
                <Text style={[styles.line, styles.muted]}>{STRINGS.loadingMore}</Text>
              </View>
            ) : null}
            {more.state === 'failed' ? <Line styles={styles} muted>{STRINGS.moreFailed}</Line> : null}

            {detail && !machine.thisDevice ? (
              <Section label={STRINGS.joined} styles={styles}>
                <Line styles={styles}>
                  {!detail.admission ? STRINGS.admissionUnknown
                    : detail.admission.kind === 'invitation' ? STRINGS.byInvitation(detail.admission.issuerFingerprint)
                    : detail.admission.byThisDevice ? STRINGS.byYourKey(detail.admission.ownerFingerprint)
                    : STRINGS.byOwnerKey(detail.admission.ownerFingerprint)}
                </Line>
              </Section>
            ) : null}

            {detail && !machine.thisDevice ? (
              <Section label={STRINGS.connection} styles={styles}>
                {detail.connections.length === 0 ? <Line styles={styles} muted>{STRINGS.notConnected}</Line> : null}
                {distinctConnections(detail.connections).map(c => (
                  <View key={`${c.address}|${c.direction}|${c.path}`} style={styles.item}>
                    <Text style={styles.line}>{STRINGS.connectionLine(c)}</Text>
                    <Text style={styles.mono} selectable>{c.address}</Text>
                  </View>
                ))}
              </Section>
            ) : null}

            {detail && !machine.thisDevice ? (
              <Section label={STRINGS.announced} styles={styles}>
                {detail.identity ? (
                  <>
                    <Line styles={styles}>{STRINGS.software(detail.identity.agent)}</Line>
                    <Line styles={styles}>{STRINGS.relays(detail.identity.relays)}</Line>
                    <Line styles={styles} muted>{STRINGS.protocols(detail.identity.protocols.length)}</Line>
                  </>
                ) : <Line styles={styles} muted>{STRINGS.notIdentified}</Line>}
              </Section>
            ) : null}

            {detail ? (
              <Section label={STRINGS.strands} styles={styles}>
                <Line styles={styles} muted={!detail.strands}>
                  {detail.strands ? STRINGS.strandsLine(detail.strands) : STRINGS.strandsUnknown}
                </Line>
              </Section>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function Section({ label, children, styles }: { label: string; children: React.ReactNode; styles: Styles }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{label}</Text>
      {children}
    </View>
  );
}

function Line({ children, muted, styles }: { children: React.ReactNode; muted?: boolean; styles: Styles }) {
  return <Text style={[styles.line, muted ? styles.muted : null]}>{children}</Text>;
}

function Copyable({ label, value, onCopy, styles }: { label: string; value: string; onCopy: (v: string) => void; styles: Styles }) {
  return (
    <TouchableOpacity style={styles.item} onPress={() => onCopy(value)} accessibilityRole="button" accessibilityLabel={`${label}, ${STRINGS.tapToCopy}`}>
      <Text style={[styles.line, styles.muted]}>{label} · {STRINGS.tapToCopy}</Text>
      <Text style={styles.mono} selectable>{value}</Text>
    </TouchableOpacity>
  );
}

function makeStyles(theme: CadreManagerTheme) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: theme.backdrop, alignItems: 'center', justifyContent: 'center', padding: 16 },
    card: { width: '100%', maxWidth: 520, maxHeight: '90%', backgroundColor: theme.surface, borderRadius: 12, padding: 16 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
    title: { fontSize: 17, fontWeight: '700', color: theme.textPrimary },
    grow: { flex: 1, minWidth: 0 },
    body: { flexGrow: 0 },
    section: { marginTop: 12, gap: 4 },
    sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: theme.sectionLabel },
    item: { marginTop: 4 },
    line: { fontSize: 14, color: theme.textPrimary },
    muted: { color: theme.textMuted },
    mono: { fontSize: 12, fontFamily: 'monospace', color: theme.textSecondary },
    link: { fontSize: 14, color: theme.accent, marginTop: 6 },
    loading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  });
}
