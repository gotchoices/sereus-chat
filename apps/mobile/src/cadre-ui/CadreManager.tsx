/**
 * CadreManager — drop-in screen for managing a Sereus cadre: the machines that act for
 * this person, and the owner key that binds them.
 *
 * App-agnostic: it reaches data only through the `CadreView` it is given (a `cadre` model
 * and its change signal, from `@serfab/cadre-client`), so it has no host-app imports. An
 * app passes its own model when that has both members, or a cadre client. See ./SPEC.md.
 *
 * Adding a machine is sereus's claiming model (1.14): the machine shows a node code
 * (`sereus-join:…`) while it waits; this device reads it, asks, and claims it. The code
 * carries a one-time claim secret, so it is never logged or shown back.
 *
 * Theming: pass `theme={...}` to override any subset of color tokens; missing tokens
 * fall back to `DEFAULT_THEME` in `./theme.ts`.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {
  cadreStore,
  cadronPresence,
  MAX_BOOTSTRAP_ADDRS,
  shortPeerId,
  suggestedName,
  writable,
  type CadreMachine,
  type CadreStatus,
  type CadreView,
  type CadronPreferences,
  type InvitationsView,
  type NodeCodePreview,
  type NotifierStatus,
  type NotifierView,
} from '@serfab/cadre-client';
import SecretDisplayModal from './SecretDisplayModal';
import CadronNameModal from './CadronNameModal';
import CadronDetailModal from './CadronDetailModal';
import NodeCodeModal from './NodeCodeModal';
import NotifierSetupModal, { NOTIFIER_STRINGS } from './NotifierSetupModal';
import {
  CadreThemeContext,
  resolveTheme,
  useCadreTheme,
  type CadreManagerTheme,
} from './theme';

// ── i18n-friendly strings (centralised for future override) ────────────────
const STRINGS = {
  networkId: 'NETWORK ID',
  ownerKey: 'OWNER KEY',
  machines: 'MY MACHINES',
  copied: 'Copied',
  loading: 'Loading…',
  retry: 'Try again',
  statusRunning: 'Running',
  statusStopped: 'Not running',
  statusOwner: 'owner key on file',
  statusNoOwner: 'owner key not ready',
  statusMachines: (n: number) => `${n} machine${n === 1 ? '' : 's'}`,
  ownerHint: 'Machines you add are bound to this key. Back it up to keep control of them if you lose this device.',
  ownerNotReady: 'Not ready yet — this device is still setting up its network.',
  backUp: 'Back up',
  backUpConfirmTitle: 'Show your owner key?',
  backUpConfirmBody: 'Anyone who sees this key can take control of your machines. Show it only somewhere private.',
  show: 'Show',
  exportTitle: 'Owner key',
  exportHint: 'This is your owner private key. Anyone with it controls your machines. Write it down or store it somewhere secure and offline.',
  thisDevice: 'This device',
  a11yOpenDetail: 'Shows everything known about this machine',
  machine: 'Machine',
  alwaysOn: 'Always on',
  presence: {
    connected: 'Connected',
    // "Seen", not "running": a cadron's record stays recent for up to 15 minutes after it stops.
    recent: 'Seen recently',
    quiet: 'Not seen lately',
    unknown: 'Not seen yet',
  } as const,
  heard: (ago: string) => `seen ${ago}`,
  notVerified: 'Not verified',
  noMachines: 'Only this device so far. Add a machine that stays on, so your messages keep moving while your phone sleeps.',
  addMachine: 'Add a machine',
  addScan: 'Scan its code',
  addPaste: 'Paste its code',
  addServer: 'A server that shows a code',
  addBrowser: 'A browser or computer',
  machineCodeTitle: 'Code for another machine',
  machineCodeHint: 'Scan this with the new machine\'s camera, or copy the text into it. It becomes one of your machines, able to read and write everything you can. It works once, for a day. Whoever has it can become one of your machines: hand it over yourself.',
  confirmTitle: 'Add this machine?',
  // Which machine, and which cadre: the host name and short id match what the machine's own host
  // shows; the network id and owner key match this screen and the person's other devices.
  confirmBody: (p: NodeCodePreview) =>
    `${machineLabel(p)} will join your network${p.partyId ? ` ${p.partyId}` : ''}`
    + (p.ownerFingerprint ? `, owned by your key ${p.ownerFingerprint}` : '')
    + '.\n\n'
    + (p.reach === 'home-network'
      ? 'It can only be reached on its own network: be on the same Wi-Fi as it.'
      : 'It can be reached from anywhere.'),
  add: 'Add',
  adding: (label: string) => `Adding ${label}. This can take a minute.`,
  added: 'Machine added',
  addedBody: (label: string) => `${label} is now one of your machines.`,
  addedRename: 'Rename',
  removed: 'Machine removed',
  removedBody: (also: string) => `It no longer acts for you.${also ? ` Also: ${also}.` : ''}`,
  alreadyRemoved: 'That machine was already removed.',
  planUnknown: 'What else this removal closes could not be checked.',
  prefsFailed: 'Could not save that change',
  a11yAdd: 'Add a machine',
  a11yRename: 'Rename this machine',
  a11yStar: (on: boolean) => (on ? 'Stop preferring this machine for invitations' : 'Prefer this machine for invitations'),
  a11yRemove: 'Remove this machine',
  a11yFewer: 'Fewer addresses per invitation',
  a11yMore: 'More addresses per invitation',
  addFailed: 'Could not add the machine',
  removeTitle: 'Remove this machine?',
  removeBody: 'It will no longer act for you. To bring it back, it will need a new code.',
  removeFailed: 'Could not remove the machine',
  removeAlso: (invitations: number, strands: number) => [
    invitations ? `${invitations} invitation${invitations === 1 ? '' : 's'} it could rejoin with ${invitations === 1 ? 'is' : 'are'} closed` : null,
    strands ? `${strands} private strand${strands === 1 ? ' gets' : 's get'} a new key it cannot read` : null,
  ].filter(Boolean).join('; '),
  removeRefused: 'This machine cannot be removed here',
  cancel: 'Cancel',
  remove: 'Remove',
  badCode: 'That code cannot be used',
  invitations: 'INVITATIONS',
  preferred: 'Preferred for invitations',
  addrsPerInvitation: 'Addresses per invitation',
  notifications: 'NOTIFICATIONS',
  notifyOffHint: 'Be told when something arrives, through a notification app of yours, while this device sleeps. Only on this device.',
  notifyOn: 'Notices on for this device',
  notifySetUp: 'Set up',
  notifyChange: 'Change',
  notifyOff: 'Turn off',
  notifyOffTitle: 'Turn off notices for this device?',
  notifyOffBody: 'Nothing more will be sent to it. Your other devices are not affected.',
  notifyLast: (ago: string | null) => (ago ? `Last notice ${ago}` : 'No notice sent yet'),
  notifyNoMachine: 'No machine of yours that stays awake is up, so no notice can be sent now.',
  notifyNeedsMachine: 'Notices need a machine of yours that stays on. Add one above.',
  notifyFailed: (message: string) => `The last notice could not be sent: ${message}`,
  notifyOfferTitle: 'You can now be told when something arrives',
  notifyOfferBody: 'This machine stays on, so it can let you know through a notification app of yours while this device sleeps.',
  notNow: 'Not now',
  addrsHint: (n: number) => `An invitation names ${n === 1 ? 'one address' : `${n} addresses`} of your machines: `
    + 'preferred ones first (the star), then others that stay on. Fewer make a shorter link and a simpler QR code.',
};

const HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };

/** "server.example.com (…28c4yw9L)", or "Machine …28c4yw9L" with no host name: what the person can match. */
function machineLabel(m: { peerId: string; addresses: readonly string[] }): string {
  const host = suggestedName(m);
  return host ? `${host} (${shortPeerId(m.peerId)})` : `${STRINGS.machine} ${shortPeerId(m.peerId)}`;
}

/**
 * The claim in progress, kept outside the screen: a claim can take two minutes, and leaving and
 * reopening the screen must still show it (and keep "+" disabled) until it ends.
 */
const claimInProgress = writable<string | null>(null);

export interface CadreManagerProps {
  /** The cadre to show: an app's model (if it has `cadre` and `changes.cadre`) or a cadre client. */
  model: CadreView;
  theme?: Partial<CadreManagerTheme>;
  /** A node code that arrived from outside (the host's scanner, a link): reviewed when it changes. */
  nodeCode?: string;
  /** Called once `nodeCode` has been taken, so the host can clear it. */
  onNodeCodeHandled?: () => void;
  /** Opens the host app's scanner; "Scan its code" is offered only when given. */
  onScan?: () => void;
  /**
   * How invitations name the cadrons (`@serfab/cadre-client`'s invitations view). Given, each
   * machine can be named and starred as preferred, and the number of addresses an invitation
   * names can be set.
   */
  invitations?: InvitationsView;
  /**
   * Notices for this device (`@serfab/cadre-client`'s notifier view, story 44). Given, the screen
   * has a Notifications section, and offers to set notices up once, after a machine is added.
   */
  notifier?: NotifierView;
  /**
   * Make a code for another machine that cannot show one, such as a browser (an owner grant over the
   * host's node), with a link that carries it for a camera to read (shown as a QR code). Given, "Add
   * a machine" offers it.
   */
  makeMachineCode?: () => Promise<{ text: string; link?: string }>;
  /** Open the notices setup now (the host's own offer, accepted elsewhere); cleared by `onNotifierSetupHandled`. */
  openNotifierSetup?: boolean;
  onNotifierSetupHandled?: () => void;
}

export default function CadreManager({ theme: themeOverrides, ...props }: CadreManagerProps) {
  const theme = useMemo(() => resolveTheme(themeOverrides), [themeOverrides]);
  return (
    <CadreThemeContext.Provider value={theme}>
      <CadreManagerInner {...props} />
    </CadreThemeContext.Provider>
  );
}

function CadreManagerInner({ model, nodeCode, onNodeCodeHandled, onScan, makeMachineCode, invitations, notifier, openNotifierSetup, onNotifierSetupHandled }: Omit<CadreManagerProps, 'theme'>) {
  const theme = useCadreTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const store = useMemo(() => cadreStore(model), [model]);
  const load = useSyncExternalStore(store.subscribe as (cb: () => void) => () => void, store.get, store.get);
  const status: CadreStatus | undefined = load.value;

  const [pasteVisible, setPasteVisible] = useState(false);
  const claiming = useSyncExternalStore(claimInProgress.subscribe as (cb: () => void) => () => void, claimInProgress.get, claimInProgress.get);
  const [codeModal, setCodeModal] = useState<{ visible: boolean; value: string | null; link?: string; error: string | null }>(
    { visible: false, value: null, error: null });
  const [exportModal, setExportModal] = useState<{ visible: boolean; value: string | null; error: string | null }>(
    { visible: false, value: null, error: null },
  );
  const [naming, setNaming] = useState<CadreMachine | null>(null);
  /** The cadron whose detail card is open (story 42, step 10). */
  const [opened, setOpened] = useState<CadreMachine | null>(null);
  const [prefs, setPrefs] = useState<CadronPreferences | null>(null);
  useEffect(() => {
    if (!invitations) return;
    const read = () => { void invitations.invitations.preferences().then(setPrefs); };
    read();
    return invitations.changes.invitations(read);
  }, [invitations]);
  // The latest preferences, updated as each change is made, so two quick changes (two stars) each
  // start from the other's result rather than from the last render's.
  const prefsRef = useRef<CadronPreferences | null>(null);
  useEffect(() => { prefsRef.current = prefs; }, [prefs]);
  const changePrefs = useCallback((change: (p: CadronPreferences) => Partial<CadronPreferences>) => {
    const current = prefsRef.current;
    if (!invitations || !current) return;
    const changes = change(current);
    prefsRef.current = { ...current, ...changes };
    setPrefs(prefsRef.current);
    void invitations.invitations.setPreferences(changes).then(r => {
      if (r.ok) return;
      Alert.alert(STRINGS.prefsFailed, r.error.message);
      void invitations.invitations.preferences().then(p => { prefsRef.current = p; setPrefs(p); });
    });
  }, [invitations]);
  const togglePreferred = useCallback((machine: CadreMachine) => {
    changePrefs(p => ({
      preferred: p.preferred.includes(machine.peerId) ? p.preferred.filter(id => id !== machine.peerId) : [...p.preferred, machine.peerId],
    }));
  }, [changePrefs]);
  const rename = useCallback((peerId: string, name: string) => {
    changePrefs(p => {
      const names = { ...p.names };
      if (name) names[peerId] = name; else delete names[peerId];
      return { names };
    });
  }, [changePrefs]);

  const [notify, setNotify] = useState<NotifierStatus | null>(null);
  const [notifySetup, setNotifySetup] = useState(false);
  useEffect(() => {
    if (!notifier) return;
    const read = () => { void notifier.notifier.status().then(r => { if (r.ok) setNotify(r.value); }); };
    read();
    const offNotifier = notifier.changes.notifier(read);
    const offCadre = model.changes.cadre(read); // whether a machine that stays on is up
    return () => { offNotifier(); offCadre(); };
  }, [notifier, model]);
  useEffect(() => {
    if (!openNotifierSetup || !notifier) return;
    setNotifySetup(true);
    onNotifierSetupHandled?.();
  }, [openNotifierSetup, notifier, onNotifierSetupHandled]);
  /** Once, after the first machine that can send notices is added (story 44). */
  const offerNotices = useCallback(async () => {
    if (!notifier || !(await notifier.notifier.shouldOffer('machine-added'))) return;
    await notifier.notifier.offered('machine-added');
    Alert.alert(STRINGS.notifyOfferTitle, STRINGS.notifyOfferBody, [
      { text: STRINGS.notNow, style: 'cancel' },
      { text: STRINGS.notifySetUp, onPress: () => setNotifySetup(true) },
    ]);
  }, [notifier]);
  const turnOff = useCallback(() => {
    if (!notifier) return;
    Alert.alert(STRINGS.notifyOffTitle, STRINGS.notifyOffBody, [
      { text: STRINGS.cancel, style: 'cancel' },
      { text: STRINGS.notifyOff, style: 'destructive', onPress: () => { void notifier.notifier.clear(); } },
    ]);
  }, [notifier]);

  const copy = useCallback((text: string) => {
    Clipboard.setString(text);
    Alert.alert(STRINGS.copied);
  }, []);

  const claim = useCallback(async (code: string, preview: NodeCodePreview) => {
    const label = machineLabel(preview);
    claimInProgress.set(label);
    const result = await model.cadre.claimNode(code);
    claimInProgress.set(null);
    store.reload();
    if (result.ok) {
      // Named after its host straight away; the person can change it.
      const host = suggestedName(preview);
      if (host) rename(preview.peerId, host);
      Alert.alert(STRINGS.added, STRINGS.addedBody(label), [
        { text: 'OK', onPress: () => { void offerNotices(); } },
        ...(invitations ? [{
          text: STRINGS.addedRename,
          onPress: () => setNaming({ peerId: preview.peerId, thisDevice: false, addresses: preview.addresses, alwaysOn: null, lastSeenAt: null, connected: false, name: host }),
        }] : []),
      ], { onDismiss: () => { void offerNotices(); } });
      return;
    }
    const { message, retryable } = result.error;
    Alert.alert(STRINGS.addFailed, message, retryable
      ? [{ text: STRINGS.cancel, style: 'cancel' }, { text: STRINGS.retry, onPress: () => { void claim(code, preview); } }]
      : undefined);
  }, [model, store, rename, invitations]);

  /** Read a code and ask before claiming: `null` when it was usable, else what is wrong with it. */
  const review = useCallback(async (code: string): Promise<string | null> => {
    const read = await model.cadre.inspectNodeCode(code);
    if (!read.ok) return read.error.message;
    const preview = read.value;
    // After the paste dialog has closed: an alert raised while a modal is dismissing can be lost on iOS.
    setTimeout(() => Alert.alert(STRINGS.confirmTitle, STRINGS.confirmBody(preview), [
      { text: STRINGS.cancel, style: 'cancel' },
      { text: STRINGS.add, onPress: () => { void claim(code, preview); } },
    ]), 350);
    return null;
  }, [model, claim]);

  // A code handed in by the host (scanner or link): review it once.
  // Reset when the host clears it, so the same code scanned again (after a cancel or a failure) is
  // reviewed again.
  const handledCode = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!nodeCode) { handledCode.current = undefined; return; }
    if (handledCode.current === nodeCode) return;
    handledCode.current = nodeCode;
    onNodeCodeHandled?.();
    void review(nodeCode).then(problem => { if (problem) Alert.alert(STRINGS.badCode, problem); });
  }, [nodeCode, onNodeCodeHandled, review]);

  const showMachineCode = useCallback(async () => {
    if (!makeMachineCode) return;
    setCodeModal({ visible: true, value: null, error: null });
    try {
      const made = await makeMachineCode();
      setCodeModal({ visible: true, value: made.text, link: made.link, error: null });
    } catch (err) {
      setCodeModal({ visible: true, value: null, error: err instanceof Error ? err.message : String(err) });
    }
  }, [makeMachineCode]);

  // A machine that shows a code (a server, a cadron): scan or paste it.
  const addCodedMachine = useCallback(() => {
    if (!onScan) { setPasteVisible(true); return; }
    Alert.alert(STRINGS.addMachine, undefined, [
      { text: STRINGS.addScan, onPress: onScan },
      { text: STRINGS.addPaste, onPress: () => setPasteVisible(true) },
      { text: STRINGS.cancel, style: 'cancel' },
    ]);
  }, [onScan]);

  // Android shows at most three buttons in an alert, so the kind of machine is asked first.
  const onAddMachine = useCallback(() => {
    if (!makeMachineCode) { addCodedMachine(); return; }
    Alert.alert(STRINGS.addMachine, undefined, [
      { text: STRINGS.addServer, onPress: addCodedMachine },
      { text: STRINGS.addBrowser, onPress: () => { void showMachineCode(); } },
      { text: STRINGS.cancel, style: 'cancel' },
    ]);
  }, [makeMachineCode, addCodedMachine, showMachineCode]);

  const onRemove = useCallback(async (machine: CadreMachine) => {
    // Confirm with what the removal will do (cadre-client's plan); the removal itself is complete:
    // the record, the invitations it could rejoin with, and the party's key in each closed strand.
    const plan = await model.cadre.planRemoval(machine.peerId);
    if (plan.ok && plan.value.refusal) {
      Alert.alert(STRINGS.removeRefused, plan.value.refusal === 'self'
        ? 'It is this device.' : 'This device holds no owner key, so it cannot remove a machine.');
      return;
    }
    if (plan.ok && plan.value.alreadyRemoved) {
      Alert.alert(STRINGS.alreadyRemoved);
      store.reload();
      return;
    }
    const also = plan.ok ? STRINGS.removeAlso(plan.value.invitations, plan.value.closedStrands.length) : '';
    const detail = plan.ok ? (also ? `\n\nAlso: ${also}.` : '') : `\n\n${STRINGS.planUnknown}`;
    Alert.alert(STRINGS.removeTitle, STRINGS.removeBody + detail, [
      { text: STRINGS.cancel, style: 'cancel' },
      {
        text: STRINGS.remove,
        style: 'destructive',
        onPress: async () => {
          const result = await model.cadre.removeMachine(machine.peerId);
          store.reload();
          if (!result.ok) { Alert.alert(STRINGS.removeFailed, result.error.message); return; }
          Alert.alert(STRINGS.removed, STRINGS.removedBody(
            STRINGS.removeAlso(result.value.withdrawnInvitations, result.value.closedStrands.length)));
        },
      },
    ]);
  }, [model, store]);

  const onBackUp = useCallback(() => {
    Alert.alert(STRINGS.backUpConfirmTitle, STRINGS.backUpConfirmBody, [
      { text: STRINGS.cancel, style: 'cancel' },
      {
        text: STRINGS.show,
        onPress: async () => {
          setExportModal({ visible: true, value: null, error: null });
          const result = await model.cadre.exportOwnerKey();
          setExportModal(result.ok
            ? { visible: true, value: result.value, error: null }
            : { visible: true, value: null, error: result.error.message });
        },
      },
    ]);
  }, [model]);

  // ─────────────────────────────────────────────────────────────────────────

  if (!status) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.muted}>{load.state === 'failed' ? load.error.message : STRINGS.loading}</Text>
        {load.state === 'failed' && (
          <TouchableOpacity onPress={() => store.reload()} hitSlop={HIT_SLOP}>
            <Text style={[styles.link, { marginTop: 8 }]}>{STRINGS.retry}</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  const others = status.machines.filter(m => !m.thisDevice).length;

  return (
    <View style={styles.container}>
      {/* Status strip */}
      <View style={styles.statusStrip}>
        <View style={[styles.dot, { backgroundColor: status.running ? theme.online : theme.danger }]} />
        <Text style={styles.statusText} numberOfLines={1}>
          {(status.running ? STRINGS.statusRunning : STRINGS.statusStopped)
            + ' · ' + (status.ownerEnrolled ? STRINGS.statusOwner : STRINGS.statusNoOwner)
            + ' · ' + STRINGS.statusMachines(status.machines.length)}
        </Text>
      </View>

      {/* Network ID */}
      <SectionHeader label={STRINGS.networkId} />
      <TouchableOpacity
        style={styles.card}
        onPress={() => status.partyId && copy(status.partyId)}
        testID="cadre-partyid"
      >
        <Ionicons name="finger-print-outline" size={20} color={theme.textPrimary} />
        <Text style={[styles.cardTitle, styles.monoLike, styles.grow]} numberOfLines={1} ellipsizeMode="middle">
          {status.partyId ?? '—'}
        </Text>
        <Ionicons name="copy-outline" size={18} color={theme.textMuted} />
      </TouchableOpacity>

      {/* Owner key */}
      <SectionHeader label={STRINGS.ownerKey} />
      <View style={styles.card} testID="cadre-owner-key">
        <Ionicons name="key-outline" size={20} color={theme.textPrimary} />
        <View style={styles.grow}>
          {status.ownerEnrolled && status.ownerFingerprint ? (
            <>
              <Text style={[styles.cardTitle, styles.monoLike]}>{status.ownerFingerprint}</Text>
              <Text style={styles.cardSubtitle}>{STRINGS.ownerHint}</Text>
            </>
          ) : (
            <Text style={styles.cardSubtitle}>{STRINGS.ownerNotReady}</Text>
          )}
        </View>
        {status.ownerEnrolled && (
          <TouchableOpacity onPress={onBackUp} hitSlop={HIT_SLOP} testID="cadre-owner-backup">
            <Text style={styles.link}>{STRINGS.backUp}</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Machines */}
      <SectionHeader
        label={`${STRINGS.machines} (${status.machines.length})`}
        onAdd={onAddMachine}
        addDisabled={!status.ownerEnrolled || claiming !== null}
      />
      {status.machines.map(machine => (
        <MachineRow
          key={machine.peerId}
          machine={machine}
          onOpen={setOpened}
          onRemove={onRemove}
          onTogglePreferred={invitations && prefs ? togglePreferred : undefined}
          onRename={invitations && prefs ? setNaming : undefined}
        />
      ))}
      {others === 0 && claiming === null && (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyHint}>{STRINGS.noMachines}</Text>
        </View>
      )}
      {claiming !== null && (
        <View style={styles.card} testID="cadre-claiming">
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.cardSubtitle, styles.grow]}>{STRINGS.adding(claiming)}</Text>
        </View>
      )}

      {/* Invitations: how many addresses one names */}
      {invitations && prefs && (
        <>
          <SectionHeader label={STRINGS.invitations} />
          <View style={styles.card} testID="cadron-invitation-addrs">
            <Ionicons name="qr-code-outline" size={20} color={theme.textPrimary} />
            <View style={styles.grow}>
              <Text style={styles.cardTitle}>{STRINGS.addrsPerInvitation}</Text>
              <Text style={styles.cardSubtitle}>{STRINGS.addrsHint(prefs.maxAddrs)}</Text>
            </View>
            <TouchableOpacity
              onPress={() => changePrefs(p => ({ maxAddrs: p.maxAddrs - 1 }))}
              accessibilityRole="button"
              accessibilityLabel={STRINGS.a11yFewer}
              disabled={prefs.maxAddrs <= 1}
              hitSlop={HIT_SLOP}
              style={{ opacity: prefs.maxAddrs <= 1 ? 0.3 : 1 }}
              testID="cadron-addrs-fewer"
            >
              <Ionicons name="remove-circle-outline" size={24} color={theme.accent} />
            </TouchableOpacity>
            <Text style={[styles.cardTitle, { minWidth: 22, textAlign: 'center' }]} testID="cadron-addrs-count">{prefs.maxAddrs}</Text>
            <TouchableOpacity
              onPress={() => changePrefs(p => ({ maxAddrs: p.maxAddrs + 1 }))}
              accessibilityRole="button"
              accessibilityLabel={STRINGS.a11yMore}
              disabled={prefs.maxAddrs >= MAX_BOOTSTRAP_ADDRS}
              hitSlop={HIT_SLOP}
              style={{ opacity: prefs.maxAddrs >= MAX_BOOTSTRAP_ADDRS ? 0.3 : 1 }}
              testID="cadron-addrs-more"
            >
              <Ionicons name="add-circle-outline" size={24} color={theme.accent} />
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* Notices for this device (story 44) */}
      {notifier && notify && (
        <>
          <SectionHeader label={STRINGS.notifications} />
          <View style={styles.card} testID="cadre-notifier">
            <Ionicons name={notify.enabled ? 'notifications-outline' : 'notifications-off-outline'} size={20} color={theme.textPrimary} />
            <View style={styles.grow}>
              <Text style={styles.cardTitle}>{notify.enabled ? STRINGS.notifyOn : NOTIFIER_STRINGS.title}</Text>
              <Text style={styles.cardSubtitle}>
                {notify.enabled
                  ? `${notify.description ?? ''}\n${STRINGS.notifyLast(notify.lastSentAt ? ago(notify.lastSentAt) : null)}`
                  : STRINGS.notifyOffHint}
              </Text>
              {notify.machineAwake === false && (
                <Text style={[styles.cardSubtitle, { color: theme.danger }]} testID="cadre-notifier-no-machine">
                  {(status?.machines.length ?? 0) > 1 ? STRINGS.notifyNoMachine : STRINGS.notifyNeedsMachine}
                </Text>
              )}
              {notify.enabled && notify.lastFailure && (
                <Text style={[styles.cardSubtitle, { color: theme.danger }]}>{STRINGS.notifyFailed(notify.lastFailure.message)}</Text>
              )}
              <View style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
                <TouchableOpacity onPress={() => setNotifySetup(true)} hitSlop={HIT_SLOP} testID="cadre-notifier-setup">
                  <Text style={{ color: theme.accent, fontWeight: '600' }}>{notify.enabled ? STRINGS.notifyChange : STRINGS.notifySetUp}</Text>
                </TouchableOpacity>
                {notify.enabled && (
                  <TouchableOpacity onPress={turnOff} hitSlop={HIT_SLOP} testID="cadre-notifier-off">
                    <Text style={{ color: theme.danger, fontWeight: '600' }}>{STRINGS.notifyOff}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        </>
      )}
      {notifier && (
        <NotifierSetupModal visible={notifySetup} notifier={notifier.notifier} onClose={() => setNotifySetup(false)} />
      )}

      <CadronDetailModal
        visible={opened !== null}
        // The list's latest copy of it, so the card follows a refresh while it is open.
        machine={opened ? status.machines.find(m => m.peerId === opened.peerId) ?? opened : null}
        model={model}
        onClose={() => setOpened(null)}
        onCopy={copy}
      />

      <CadronNameModal
        visible={naming !== null}
        initial={naming?.name ?? (naming ? suggestedName(naming) ?? '' : '')}
        subject={naming ? machineLabel(naming) : ''}
        onClose={() => setNaming(null)}
        onSave={name => { if (naming) rename(naming.peerId, name); }}
      />

      <SecretDisplayModal
        visible={exportModal.visible}
        title={STRINGS.exportTitle}
        hint={STRINGS.exportHint}
        value={exportModal.value}
        error={exportModal.error}
        emphasis="sensitive"
        onClose={() => setExportModal({ visible: false, value: null, error: null })}
      />

      <SecretDisplayModal
        visible={codeModal.visible}
        title={STRINGS.machineCodeTitle}
        hint={STRINGS.machineCodeHint}
        value={codeModal.value}
        qrValue={codeModal.link}
        error={codeModal.error}
        emphasis="sensitive"
        onClose={() => setCodeModal({ visible: false, value: null, error: null })}
      />

      <NodeCodeModal visible={pasteVisible} onClose={() => setPasteVisible(false)} onSubmit={review} />
    </View>
  );
}

// ── Subcomponents ─────────────────────────────────────────────────────────

function SectionHeader({
  label,
  onAdd,
  addDisabled,
}: {
  label: string;
  onAdd?: () => void;
  addDisabled?: boolean;
}) {
  const theme = useCadreTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionHeaderText}>{label}</Text>
      {onAdd && (
        <TouchableOpacity
          onPress={onAdd}
          disabled={addDisabled}
          hitSlop={HIT_SLOP}
          style={{ opacity: addDisabled ? 0.4 : 1 }}
          accessibilityRole="button"
          accessibilityLabel={STRINGS.a11yAdd}
          accessibilityState={{ disabled: !!addDisabled }}
          testID={`cadre-add-${label.toLowerCase().replace(/\s+\(\d+\)$/, '').replace(/\s+/g, '-')}`}
        >
          <Ionicons name="add-circle-outline" size={22} color={theme.accent} />
        </TouchableOpacity>
      )}
    </View>
  );
}

function MachineRow({
  machine,
  onOpen,
  onRemove,
  onTogglePreferred,
  onRename,
}: {
  machine: CadreMachine;
  /** Touching the card opens its detail. */
  onOpen: (machine: CadreMachine) => void;
  onRemove: (machine: CadreMachine) => Promise<void>;
  /** Given: a star to name it first in invitations. */
  onTogglePreferred?: (machine: CadreMachine) => void;
  /** Given: a pencil to give it a name of the person's own. */
  onRename?: (machine: CadreMachine) => void;
}) {
  const theme = useCadreTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  // Connected to this device now; else running elsewhere by its recent record; else quiet.
  const presence = cadronPresence(machine);
  const host = suggestedName(machine);
  const title = machine.thisDevice ? STRINGS.thisDevice : machine.name || host || `${STRINGS.machine} ${shortPeerId(machine.peerId)}`;
  const presenceColor = presence === 'connected' ? theme.online
    : presence === 'recent' ? theme.recent
    : presence === 'quiet' ? theme.textMuted : theme.border;
  return (
    <TouchableOpacity style={styles.card} testID={`cadre-machine-${machine.peerId}`} onPress={() => onOpen(machine)}
      accessibilityRole="button" accessibilityHint={STRINGS.a11yOpenDetail} activeOpacity={0.7}>
      <Ionicons
        name={machine.thisDevice ? 'phone-portrait-outline' : 'server-outline'}
        size={20}
        color={theme.textPrimary}
      />
      <View style={styles.grow}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {title}
        </Text>
        {/* What it can be matched by on its own host: its host name and short id. Copying is in
            the detail view: here a tap anywhere on the card opens it. */}
        <Text style={[styles.cardSubtitle, styles.monoLike]} numberOfLines={1}>
          {/* The host name only when the title is not already it (a named cadron, or none at all). */}
          {[host && host !== title ? host : null, shortPeerId(machine.peerId)].filter(Boolean).join(' · ')}
        </Text>
        {!machine.thisDevice ? (
          <View style={styles.presenceRow}>
            <View style={[styles.presenceDot, { backgroundColor: presenceColor }]} testID={`cadron-presence-${presence}`} />
            <Text style={[styles.cardSubtitle, styles.grow]} numberOfLines={1}>
              {[machine.trusted === false ? STRINGS.notVerified : STRINGS.presence[presence], machine.preferred ? STRINGS.preferred : null, machine.alwaysOn ? STRINGS.alwaysOn : null,
                presence !== 'connected' && machine.lastSeenAt ? STRINGS.heard(ago(machine.lastSeenAt)) : null]
                .filter(Boolean).join(' · ')}
            </Text>
          </View>
        ) : null}
      </View>
      {!machine.thisDevice && onRename && (
        <TouchableOpacity onPress={() => onRename(machine)} hitSlop={HIT_SLOP} testID="cadron-rename"
          accessibilityRole="button" accessibilityLabel={STRINGS.a11yRename}>
          <Ionicons name="pencil-outline" size={20} color={theme.textMuted} />
        </TouchableOpacity>
      )}
      {!machine.thisDevice && onTogglePreferred && (
        <TouchableOpacity onPress={() => onTogglePreferred(machine)} hitSlop={HIT_SLOP} testID="cadron-preferred"
          accessibilityRole="button" accessibilityLabel={STRINGS.a11yStar(!!machine.preferred)}>
          <Ionicons name={machine.preferred ? 'star' : 'star-outline'} size={20} color={machine.preferred ? theme.accent : theme.textMuted} />
        </TouchableOpacity>
      )}
      {!machine.thisDevice && (
        <TouchableOpacity onPress={() => { void onRemove(machine); }} hitSlop={HIT_SLOP} testID="cadre-machine-remove"
          accessibilityRole="button" accessibilityLabel={STRINGS.a11yRemove}>
          <Ionicons name="trash-outline" size={20} color={theme.danger} />
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
}

/** How long ago, coarsely: the machine's own record says when it last re-published, not a live probe. */
function ago(at: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ── Styles (theme-driven) ─────────────────────────────────────────────────

function makeStyles(theme: CadreManagerTheme) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.background, padding: 16 },
    grow: { flex: 1, marginLeft: 12, minWidth: 0 },
    link: { color: theme.accent, fontWeight: '600' },
    center: { alignItems: 'center', justifyContent: 'center' },
    muted: { color: theme.textMuted },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 16,
      marginBottom: 8,
    },
    sectionHeaderText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: theme.sectionLabel,
      letterSpacing: 0.4,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 8,
      backgroundColor: theme.surface,
    },
    cardTitle: { fontSize: 15, fontWeight: '600', color: theme.textPrimary },
    cardSubtitle: { fontSize: 12, color: theme.textSecondary },
    // Slight tracking + monospace-leaning family for IDs/keys so the
    // ellipsizeMode='middle' truncation reads as intended.
    monoLike: { fontFamily: 'monospace', letterSpacing: 0.2 },
    dot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
    presenceRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    presenceDot: { width: 8, height: 8, borderRadius: 4 },
    statusStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: theme.background,
      borderWidth: 1,
      borderColor: theme.border,
    },
    statusText: { flex: 1, fontSize: 12, color: theme.textSecondary },
    emptyCard: {
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: theme.border,
      borderRadius: 10,
      padding: 14,
      marginBottom: 8,
      alignItems: 'center',
    },
    emptyHint: { fontSize: 12, color: theme.textMuted, textAlign: 'center' },
  });
}
