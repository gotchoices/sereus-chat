/**
 * NotifierSetupModal — set up notices for this device (story 44): pick a notification service,
 * hand it its address, send a test, save. Driven by `@serfab/cadre-client`'s provider
 * descriptors, so a service a later release adds needs no new screen:
 * - a service whose address this app makes (ntfy): a fresh address, handed to the service's app
 *   by "Open in …" (its subscribe link) or "Copy"; its own server and token optional;
 * - a service that gives the person an address (a web address): pasted in.
 *
 * The address is a secret (whoever has it can read the notices): it is shown for copying, never
 * logged.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Clipboard,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import type { NotifierModel, NotifierProvider, NotifierSettings } from '@serfab/cadre-client';
import { useCadreTheme, type CadreManagerTheme } from './theme';

export const NOTIFIER_STRINGS = {
  title: 'Notifications',
  choose: 'Which notification app do you use?',
  generatedHint: (name: string) => `This app makes an address for you. Hand it to ${name}, then send a test.`,
  suppliedHint: 'Paste the address your notification service gave you, then send a test.',
  carries: 'A notice says that something new has arrived, in which app, with a link to open it — never who it is from or what it says. Your notification service can see what a notice carries, so it carries nothing more.',
  thisDevice: 'This applies to this device only.',
  yourAddress: 'Your address',
  openIn: (name: string) => `Open in ${name}`,
  copy: 'Copy',
  copied: 'Copied',
  ownServer: 'Use my own server',
  getApp: (name: string) => `Get ${name}`,
  notInstalled: (name: string) => `${name} did not open. If it is not installed, get it first, then try again — or copy the address into it.`,
  test: 'Send a test',
  testing: 'Sending…',
  testSent: 'Test sent. Did it appear?',
  testSentBody: (name: string) => `If not, open ${name} and make sure it is allowed to show notifications, then send another.`,
  allowHint: (name: string) => `Open ${name} once and allow it to show notifications, or nothing it receives will appear.`,
  testFailed: 'The test did not go through',
  save: 'Save',
  saveUntested: 'Save without a test?',
  saveUntestedBody: 'A test shows the address works before you rely on it.',
  saveAnyway: 'Save anyway',
  saved: 'Notifications are on for this device',
  saveFailed: 'Could not save',
  back: 'Back',
  cancel: 'Cancel',
  providerHint: { generated: 'makes an address for you', supplied: 'you paste an address it gives you' },
};

interface Props {
  visible: boolean;
  notifier: NotifierModel;
  onClose: () => void;
}

export default function NotifierSetupModal({ visible, notifier, onClose }: Props) {
  const theme = useCadreTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const providers = useMemo(() => notifier.providers(), [notifier]);
  const [provider, setProvider] = useState<NotifierProvider | null>(null);
  const [input, setInput] = useState<Record<string, string>>({});
  const [own, setOwn] = useState(false);
  const [settings, setSettings] = useState<NotifierSettings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tested, setTested] = useState<'no' | 'busy' | 'ok'>('no');

  const reset = () => {
    setProvider(null); setInput({}); setOwn(false); setSettings(null); setProblem(null); setTested('no');
  };
  const close = () => { reset(); onClose(); };

  // A generated address is made once per choice (and again when the server changes), so the
  // address handed over is the one saved.
  useEffect(() => {
    if (!provider) return;
    const topic = settings && settings.provider === provider.id ? /\/([^/]+)$/.exec(settings.config)?.[1] : undefined;
    const r = notifier.prepare(provider.id, { ...input, ...(provider.secret === 'generated' && topic ? { topic } : {}) });
    if (r.ok) { setSettings(r.value); setProblem(null); } else { setSettings(null); setProblem(input.url || input.server ? r.error.message : null); }
    setTested('no');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, input.server, input.token, input.url, notifier]);

  const handover = settings ? notifier.handover(settings) : null;
  const ready = !!settings;

  const openIn = async () => {
    if (!handover?.subscribeLink || !provider) return;
    try { await Linking.openURL(handover.subscribeLink); } catch {
      const store = Platform.OS === 'ios' ? provider.getApp?.ios : provider.getApp?.android;
      Alert.alert(NOTIFIER_STRINGS.notInstalled(provider.name), undefined, [
        { text: NOTIFIER_STRINGS.cancel, style: 'cancel' },
        ...(store ? [{ text: NOTIFIER_STRINGS.getApp(provider.name), onPress: () => { void Linking.openURL(store); } }] : []),
      ]);
    }
  };

  const test = async () => {
    if (!settings) return;
    setTested('busy');
    const r = await notifier.test(settings);
    if (r.ok) { setTested('ok'); Alert.alert(NOTIFIER_STRINGS.testSent, provider ? NOTIFIER_STRINGS.testSentBody(provider.name) : undefined); } else { setTested('no'); Alert.alert(NOTIFIER_STRINGS.testFailed, r.error.message); }
  };

  const save = async (confirmed = false) => {
    if (!settings) return;
    if (tested !== 'ok' && !confirmed) {
      Alert.alert(NOTIFIER_STRINGS.saveUntested, NOTIFIER_STRINGS.saveUntestedBody, [
        { text: NOTIFIER_STRINGS.cancel, style: 'cancel' },
        { text: NOTIFIER_STRINGS.saveAnyway, onPress: () => { void save(true); } },
      ]);
      return;
    }
    const r = await notifier.save(settings);
    if (!r.ok) { Alert.alert(NOTIFIER_STRINGS.saveFailed, r.error.message); return; }
    Alert.alert(NOTIFIER_STRINGS.saved);
    close();
  };

  const field = (key: string) => provider?.fields.find(f => f.key === key);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{provider ? provider.name : NOTIFIER_STRINGS.title}</Text>
            <TouchableOpacity onPress={close} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole="button" accessibilityLabel={NOTIFIER_STRINGS.cancel}>
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {!provider ? (
              <>
                <Text style={styles.hint}>{NOTIFIER_STRINGS.choose}</Text>
                {providers.map(p => (
                  <TouchableOpacity key={p.id} style={styles.choice} onPress={() => setProvider(p)} testID={`notifier-provider-${p.id}`}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.choiceName}>{p.name}</Text>
                      <Text style={styles.choiceHint}>{NOTIFIER_STRINGS.providerHint[p.secret]}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                  </TouchableOpacity>
                ))}
                <Text style={styles.note}>{NOTIFIER_STRINGS.thisDevice}</Text>
              </>
            ) : (
              <>
                <Text style={styles.hint}>
                  {provider.secret === 'generated' ? NOTIFIER_STRINGS.generatedHint(provider.name) : NOTIFIER_STRINGS.suppliedHint}
                </Text>
                {provider.secret === 'supplied' && provider.fields.map(f => (
                  <TextInput
                    key={f.key}
                    style={styles.input}
                    placeholder={f.placeholder ?? f.label}
                    placeholderTextColor={theme.textMuted}
                    value={input[f.key] ?? ''}
                    onChangeText={(t) => setInput(prev => ({ ...prev, [f.key]: t }))}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={f.kind === 'secret'}
                    testID={`notifier-field-${f.key}`}
                  />
                ))}
                {provider.secret === 'generated' && handover && (
                  <View style={styles.address}>
                    <Text style={styles.label}>{NOTIFIER_STRINGS.yourAddress}</Text>
                    <Text style={styles.addressText} selectable testID="notifier-address">{handover.copyText}</Text>
                    <Text style={styles.allow}>{NOTIFIER_STRINGS.allowHint(provider.name)}</Text>
                    <View style={styles.row}>
                      {handover.subscribeLink && Platform.OS === 'android' && (
                        <TouchableOpacity style={styles.btnPrimary} onPress={openIn} testID="notifier-open-in">
                          <Text style={styles.btnPrimaryText}>{NOTIFIER_STRINGS.openIn(provider.name)}</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity style={styles.btnSecondary} onPress={() => { Clipboard.setString(handover.copyText); Alert.alert(NOTIFIER_STRINGS.copied); }} testID="notifier-copy">
                        <Text style={styles.btnSecondaryText}>{NOTIFIER_STRINGS.copy}</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
                {provider.secret === 'generated' && (
                  own ? (
                    ['server', 'token'].map(key => field(key) && (
                      <TextInput
                        key={key}
                        style={styles.input}
                        placeholder={field(key)!.placeholder ?? field(key)!.label}
                        placeholderTextColor={theme.textMuted}
                        value={input[key] ?? ''}
                        onChangeText={(t) => setInput(prev => ({ ...prev, [key]: t }))}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry={field(key)!.kind === 'secret'}
                        testID={`notifier-field-${key}`}
                      />
                    ))
                  ) : (
                    <TouchableOpacity onPress={() => setOwn(true)} testID="notifier-own-server">
                      <Text style={styles.link}>{NOTIFIER_STRINGS.ownServer}</Text>
                    </TouchableOpacity>
                  )
                )}
                {problem && <Text style={styles.error}>{problem}</Text>}
                <Text style={styles.note}>{NOTIFIER_STRINGS.carries}</Text>
                <View style={styles.actions}>
                  <TouchableOpacity style={styles.btnSecondary} onPress={reset}>
                    <Text style={styles.btnSecondaryText}>{NOTIFIER_STRINGS.back}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.btnSecondary, (!ready || tested === 'busy') && { opacity: 0.5 }]} onPress={test} disabled={!ready || tested === 'busy'} testID="notifier-test">
                    <Text style={styles.btnSecondaryText}>{tested === 'busy' ? NOTIFIER_STRINGS.testing : NOTIFIER_STRINGS.test}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.btnPrimary, !ready && { opacity: 0.5 }]} onPress={() => { void save(); }} disabled={!ready} testID="notifier-save">
                    <Text style={styles.btnPrimaryText}>{NOTIFIER_STRINGS.save}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(theme: CadreManagerTheme) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: theme.backdrop, alignItems: 'center', justifyContent: 'center', padding: 16 },
    card: { width: '100%', maxWidth: 480, maxHeight: '90%', backgroundColor: theme.surface, borderRadius: 12, padding: 16 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    title: { fontSize: 17, fontWeight: '700', color: theme.textPrimary },
    hint: { fontSize: 14, color: theme.textSecondary, marginBottom: 12 },
    note: { fontSize: 12, color: theme.textMuted, marginTop: 12 },
    choice: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    choiceName: { fontSize: 15, fontWeight: '600', color: theme.textPrimary },
    choiceHint: { fontSize: 12, color: theme.textSecondary, marginTop: 2 },
    address: { borderWidth: 1, borderColor: theme.border, borderRadius: 8, padding: 10, backgroundColor: theme.background, marginBottom: 8 },
    label: { fontSize: 11, fontWeight: '700', color: theme.sectionLabel, marginBottom: 4 },
    addressText: { fontFamily: 'monospace', fontSize: 13, color: theme.textPrimary, marginBottom: 8 },
    row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    allow: { fontSize: 12, color: theme.textSecondary, marginBottom: 8 },
    input: {
      borderWidth: 1, borderColor: theme.border, borderRadius: 8, padding: 10, fontSize: 13,
      color: theme.textPrimary, backgroundColor: theme.background, marginBottom: 8,
    },
    link: { color: theme.accent, fontSize: 13, fontWeight: '600', marginTop: 4 },
    error: { color: theme.danger, marginTop: 4, fontSize: 13 },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 12, flexWrap: 'wrap' },
    btnPrimary: { backgroundColor: theme.accent, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
    btnPrimaryText: { color: theme.accentText, fontWeight: '600' },
    btnSecondary: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
    btnSecondaryText: { color: theme.accent, fontWeight: '600' },
  });
}
