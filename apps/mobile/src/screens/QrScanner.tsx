import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, Platform, Vibration } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useT } from '../i18n';
import { Camera, useCameraDevice, useCodeScanner } from 'react-native-vision-camera';
import { EmptyState } from '../components';
import { nodeCodeFromUrl, parseInviteToken } from '@chat/core';
import { useTheme, typography, spacing, radius } from '../theme';

/**
 * Scan a QR code: an invitation (the https App Link or the chat:// fallback) or a machine's node
 * code (`sereus-join:…`). `mode: 'node'` (from the cadre manager's "Scan its code") looks for a
 * node code only and shows no text box.
 *
 * A hit is unmistakable: the phone vibrates, a banner says what was found, and the app moves on by
 * itself (a node code back to the cadre manager's confirmation, an invitation to its acceptance
 * screen). A node code carries the node's claim secret: it is never shown on screen or logged.
 */
export default function QrScanner() {
  const t = useT();
  const theme = useTheme();
  const navigation: any = useNavigation();
  const route: any = useRoute();
  const nodeMode = route?.params?.mode === 'node';
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<'node' | 'invite' | null>(null);
  const [permission, setPermission] = useState<'authorized' | 'denied' | 'not-determined'>('not-determined');
  const device = useCameraDevice('back');
  const isSimulator = Platform.OS === 'ios' ? !(Platform.constants as any)?.isDevice : false;
  const handledRef = useRef<string | null>(null);

  /** Go on with a node code or an invitation, if `text` holds one. */
  const proceed = (text: string): boolean => {
    const nodeCode = nodeCodeFromUrl(text);
    const token = nodeMode ? null : parseInviteToken(text);
    if (!nodeCode && !token) return false;
    Vibration.vibrate(60);
    setFound(nodeCode ? 'node' : 'invite');
    // A moment for the banner to be seen, then on.
    setTimeout(() => {
      // popTo: back to the cadre manager when the scan started there, else opens it.
      if (nodeCode) navigation.popTo('CadreManager', { nodeCode });
      else if (token) navigation.navigate('InvitationAcceptance', { token });
    }, 450);
    return true;
  };

  const codeScanner = useCodeScanner({
    codeTypes: ['qr'],
    onCodeScanned: (codes) => {
      if (!codes?.length || found) return;
      const first = codes[0];
      const scanned = (first as any)?.value ?? (first as any)?.displayValue ?? '';
      if (!scanned || handledRef.current === scanned) return;
      handledRef.current = scanned;
      proceed(scanned);
    },
  });

  useEffect(() => {
    let mounted = true;
    (async () => {
      const status = await Camera.requestCameraPermission();
      // vision-camera reports 'granted'; our state uses the older wording.
      const mapped = status === 'granted' ? 'authorized' : status === 'denied' ? 'denied' : 'not-determined';
      if (mounted) setPermission(mapped as 'authorized' | 'denied' | 'not-determined');
    })();
    return () => { mounted = false; };
  }, []);

  // Typed or pasted text (invitation mode only): never a node code's secret on screen, so a
  // pasted node code goes on at once rather than sitting in the box.
  const token = useMemo(() => parseInviteToken(typed), [typed]);
  const cameraReady = permission === 'authorized' && device && !isSimulator;

  return (
    <View style={[styles.container, { backgroundColor: cameraReady ? '#000000' : theme.background }]}>
      {cameraReady ? (
        <>
          {/* The camera fills the screen below the header, with everything else drawn over it. Its
              native preview is never clipped (see the note on the styles), and filling the screen
              means its centre is the screen's centre, where the guide is. */}
          <Camera style={StyleSheet.absoluteFill} device={device} isActive={!found} codeScanner={codeScanner} />
          <View style={styles.guideLayer} pointerEvents="none">
            <View style={[styles.guide, { borderColor: found ? theme.success : '#ffffff' }]} />
          </View>
        </>
      ) : null}

      <View style={[styles.panel, cameraReady && styles.panelOverCamera]}>
        <Text style={[styles.title, { color: cameraReady ? '#ffffff' : theme.textPrimary }]}>
          {nodeMode ? t('QrScanner.titleNode') : t('QrScanner.title')}
        </Text>
        <Text style={[typography.small, { color: cameraReady ? '#dddddd' : theme.textSecondary }]}>
          {nodeMode ? t('QrScanner.hintNode') : t('QrScanner.hintInvite')}
        </Text>
      </View>

      {!cameraReady ? (
        <View
          style={[styles.preview, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}
          accessibilityLabel={t('QrScanner.cameraUnavailable')}
        >
          <EmptyState icon="camera-outline" title={t('QrScanner.cameraUnavailable')} hint={t('QrScanner.simulatorNote')} />
        </View>
      ) : <View style={styles.grow} />}

      <View style={[styles.panel, cameraReady && styles.panelOverCamera]}>
        {found ? (
          <View style={[styles.found, { backgroundColor: theme.success }]} accessibilityLiveRegion="polite" testID="qr-found">
            <Text style={[typography.body, styles.foundText]}>
              {found === 'node' ? t('QrScanner.foundNode') : t('QrScanner.foundInvite')}
            </Text>
          </View>
        ) : null}
        {!nodeMode && !found ? (
          <>
            <Text style={[styles.label, { color: cameraReady ? '#dddddd' : theme.textSecondary }]}>{t('QrScanner.pasteLabel')}</Text>
            <TextInput
              style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.border, color: theme.textPrimary }]}
              placeholder={t('QrScanner.pastePlaceholder')}
              placeholderTextColor={theme.textMuted}
              value={typed}
              onChangeText={text => { if (!nodeCodeFromUrl(text)) setTyped(text); else { setTyped(''); proceed(text); } }}
              autoCapitalize="none"
              autoCorrect={false}
              testID="qr-paste-input"
            />
            <TouchableOpacity
              style={[styles.openBtn, { backgroundColor: theme.accent }, !token && styles.openBtnDisabled]}
              disabled={!token}
              onPress={() => { proceed(typed); }}
              accessibilityRole="button"
              accessibilityLabel={t('QrScanner.openA11y')}
              testID="qr-open"
            >
              <Text style={[styles.openText, { color: theme.accentText }]}>{t('QrScanner.open')}</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </View>
    </View>
  );
}

const GUIDE = 240;

/*
 * THE PREVIEW IS NEVER CLIPPED. vision-camera's preview is a native surface, and on several Android
 * phones any clip of it (`overflow: 'hidden'`, rounded or not) makes it composite away: a Galaxy S7
 * processed frames while showing a blank rectangle. `resizeMode="contain"` is no way out either (the
 * session fails with `session/invalid-output-configuration` and renders black). Unclipped in a small
 * box, the preview spills out of it (on a Galaxy S21, over the title above and well below), so the
 * camera fills the screen and everything else is drawn over it. Do not put it back in a box, or
 * clip it, without re-testing on real phones; the emulator does not reproduce this.
 */
const styles = StyleSheet.create({
  container: { flex: 1 },
  grow: { flex: 1 },
  panel: { padding: spacing[4], gap: spacing[1] },
  panelOverCamera: { backgroundColor: 'rgba(0,0,0,0.55)' },
  title: { ...typography.title },
  guideLayer: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  guide: { width: GUIDE, height: GUIDE, borderWidth: 3, borderRadius: 12 },
  found: { borderRadius: radius.control, paddingVertical: spacing[2], paddingHorizontal: spacing[3] },
  foundText: { color: '#ffffff', fontWeight: '600' },
  preview: {
    height: 220,
    marginHorizontal: spacing[4],
    borderRadius: radius.card,
    borderWidth: 1,
    borderStyle: 'dashed',
    justifyContent: 'center',
  },
  label: { ...typography.small, marginBottom: spacing[1] },
  input: {
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[2],
    ...typography.body,
  },
  openBtn: {
    alignSelf: 'flex-start',
    marginTop: spacing[2],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
    borderRadius: radius.control,
  },
  openBtnDisabled: { opacity: 0.5 },
  openText: { ...typography.body, fontWeight: '600' },
});
