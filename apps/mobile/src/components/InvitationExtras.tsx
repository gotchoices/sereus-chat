/**
 * InvitationExtras — what the invitation screen shows beside a minted invitation:
 *   - whether it is ready to hand out (a machine of the person's own can answer it while this
 *     phone sleeps), live;
 *   - "What's in this invitation": the machines it tells the other person to connect to, each as
 *     the Cadre screen shows it, every address a checkbox: the ones it names checked, the others
 *     it could name (a second address, this phone's relayed one) unchecked. A change re-encodes
 *     this invitation (`invitations.readdress`): a new link and QR code, same terms;
 *   - the QR code, which a tap opens full screen at the largest size the screen allows.
 *
 * All of it comes from the model's `cadrons` (`@serfab/cadre-client`'s invitations model).
 */
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { invitationReadinessStore, type CadronPresence, type InvitationText } from '@serfab/cadre-client';
import type { Invitation } from '@chat/core';
import { useModel } from '../data/bind';
import { useErrorText, useT } from '../i18n';
import { useTheme, typography, spacing, radius } from '../theme';

/** Readiness, live, for a minted invitation. */
export function InvitationReadiness({ invitation }: { invitation: Invitation }) {
  const model = useModel();
  const theme = useTheme();
  const t = useT();
  // sereus 2.1: the machines the invitation names are asked whether they can answer it now.
  const store = useMemo(() => invitationReadinessStore(
    { invitations: model.cadrons, changes: { invitations: model.changes.cadrons } }, invitation.token,
  ), [model, invitation.token]);
  const readiness = useSyncExternalStore(store.subscribe, store.get, store.get);
  const { state, missing } = readiness;
  const still = missing.map(gap => t(`invite.readyGap_${gap}` as never)).join(', ');
  const [icon, color, text] = state === 'ready'
    ? ['checkmark-circle', theme.success, t('invite.readyYes')]
    : state === 'waiting'
      ? ['time-outline', theme.textMuted, still ? t('invite.readyWaitingFor').replace('{{list}}', still) : t('invite.readyWaiting')]
      : state === 'spent'
        ? ['close-circle-outline', theme.textMuted, t('invite.readySpent')]
        : ['alert-circle-outline', theme.textMuted, t('invite.readyNoCadron')];
  return (
    <View style={styles.row} testID={`invite-readiness-${state}`}>
      <Ionicons name={icon} size={18} color={color} />
      <Text style={[typography.small, styles.grow, { color: theme.textPrimary }]}>{text}</Text>
    </View>
  );
}

/** "in 7 days", "in 5 hours": the expiry as the person thinks of it. */
function untilText(t: ReturnType<typeof useT>, iso: string): string {
  const hours = Math.round((Date.parse(iso) - Date.now()) / 3_600_000);
  if (hours >= 48) return t('invite.detailsInDays').replace('{{n}}', String(Math.round(hours / 24)));
  if (hours >= 2) return t('invite.detailsInHours').replace('{{n}}', String(hours));
  return t('invite.detailsSoon');
}

/**
 * "What's in this invitation": revealed on request. `onChange`: the person checked or unchecked
 * an address; the screen shows the re-encoded invitation from then on.
 */
export function InvitationDetails({ invitation, onChange }: { invitation: Invitation; onChange(next: Invitation): void }) {
  const model = useModel();
  const theme = useTheme();
  const t = useT();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<InvitationText | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void model.cadrons.describe(invitation.token, invitation.qrPayload).then(r => { if (live && r.ok) setText(r.value); });
    return () => { live = false; };
  }, [open, model, invitation.token, invitation.qrPayload]);

  const dot = (p: CadronPresence | null) => p === 'connected' ? theme.success
    : p === 'recent' ? theme.warning : p === 'quiet' ? theme.textMuted : p === 'unknown' ? theme.border : 'transparent';

  // Check or uncheck one address: the same invitation, naming the new list.
  const toggle = async (addr: string, include: boolean) => {
    if (!text || busy) return;
    const now = text.addresses.map(a => a.addr);
    const next = include ? [...now, addr] : now.filter(a => a !== addr);
    if (next.length === 0) { Alert.alert(t('invite.detailsKeepOne')); return; }
    setBusy(true);
    const r = await model.invitations.readdress(invitation, next);
    setBusy(false);
    if (r.ok) onChange(r.value);
    else Alert.alert(t('invite.detailsChangeFailed'), errorText(r.error));
  };

  const count = text
    ? (text.maxAddrs
      ? t('invite.detailsCount').replace('{{n}}', String(text.addresses.length)).replace('{{max}}', String(text.maxAddrs))
      : '')
      + (text.maxAddrs && text.addresses.length < text.maxAddrs && text.cadronAddrsLeftOut === 0 ? ' ' + t('invite.detailsNoMore') : '')
    : '';

  return (
    <View>
      <Pressable onPress={() => setOpen(o => !o)} style={styles.row} accessibilityRole="button" testID="invite-details-toggle">
        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={16} color={theme.accent} />
        <Text style={[typography.small, { color: theme.accent }]}>{open ? t('invite.detailsHide') : t('invite.details')}</Text>
      </Pressable>
      {open && text ? (
        <View style={[styles.details, { borderColor: theme.border }]} testID="invite-details">
          <Text style={[typography.small, { color: theme.textSecondary }]}>{t('invite.detailsAddrs')}</Text>
          {text.cadrons.map(c => (
            <View key={c.peerId} style={styles.cadron} testID={`invite-details-cadron-${c.thisDevice ? 'this' : c.peerId}`}>
              <View style={styles.row}>
                <View style={[styles.dot, { backgroundColor: dot(c.presence) }]} />
                <Ionicons name={c.thisDevice ? 'phone-portrait-outline' : 'server-outline'} size={16} color={theme.textPrimary} />
                <Text style={[typography.body, styles.grow, { color: theme.textPrimary }]}>
                  {c.thisDevice ? t('invite.detailsThisDevice') : c.label}
                </Text>
              </View>
              <Text style={[typography.small, styles.indent, { color: c.yours === false ? theme.danger : theme.textMuted }]}>
                {[c.thisDevice ? null : c.yours === false ? t('invite.detailsNotYours') : t('invite.detailsYours'),
                  c.alwaysOn ? t('invite.detailsAlwaysOn') : null,
                  c.presence ? t(`invite.detailsPresence_${c.presence}` as never) : null].filter(Boolean).join(' · ')}
              </Text>
              {c.addresses.map(a => (
                <Pressable key={a.addr} onPress={() => { void toggle(a.addr, !a.included); }} disabled={busy}
                  style={[styles.addr, styles.indent]} accessibilityRole="checkbox" accessibilityState={{ checked: a.included, disabled: busy }}
                  testID={`invite-addr-${a.included ? 'on' : 'off'}`}>
                  <Ionicons name={a.included ? 'checkbox' : 'square-outline'} size={20} color={a.included ? theme.accent : theme.textMuted} />
                  <View style={styles.grow}>
                    <Text style={[typography.small, { color: a.reachesAnywhere ? theme.textPrimary : theme.textMuted }]}>
                      {t(`invite.detailsKind_${a.kind ?? 'none'}` as never) + (a.via === 'wss' ? ', ' + t('invite.detailsSecure') : '')}
                    </Text>
                    <Text style={[typography.small, { color: theme.textMuted }]}>
                      {a.via === 'relay'
                        ? t('invite.detailsRelay').replace('{{host}}', a.host)
                        : t('invite.detailsDirect').replace('{{host}}', a.host).replace('{{port}}', String(a.port ?? '?'))}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ))}
          {count ? <Text style={[typography.small, { color: theme.textMuted }]} testID="invite-details-count">{count}</Text> : null}
          <Text style={[typography.small, { color: theme.textMuted }]}>{t('invite.detailsChangeHint')}</Text>
          <Text style={[typography.small, { color: theme.textMuted, marginTop: spacing[1] }]}>
            {t('invite.detailsExpires').replace('{{until}}', untilText(t, text.expiresAt)).replace('{{when}}', new Date(text.expiresAt).toLocaleString())}
          </Text>
          <Text style={[typography.small, { color: theme.textMuted }]}>
            {(text.qrVersion ? t('invite.detailsSize').replace('{{version}}', String(text.qrVersion)) : t('invite.detailsSizeTooBig'))
              .replace('{{chars}}', String(text.linkLength))}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** The QR code at its usual size; a tap opens it full screen, dark on white for any scanner. */
export function InvitationQr({ value, size = 180 }: { value: string; size?: number }) {
  const theme = useTheme();
  const t = useT();
  const { width, height } = useWindowDimensions();
  const [full, setFull] = useState(false);
  const big = Math.floor(Math.min(width, height) * 0.9);
  return (
    <>
      <Pressable onPress={() => setFull(true)} accessibilityRole="imagebutton" accessibilityLabel={t('invite.qrTapToEnlarge')}
        style={styles.qrSmall} testID="invite-qr">
        <QRCode value={value} size={size} backgroundColor={theme.surfaceAlt} color={theme.textPrimary} />
        <Text style={[typography.small, { color: theme.textMuted, marginTop: spacing[1] }]}>{t('invite.qrTapToEnlarge')}</Text>
      </Pressable>
      <Modal visible={full} animationType="fade" onRequestClose={() => setFull(false)} supportedOrientations={['portrait', 'landscape']}>
        <Pressable style={styles.qrFull} onPress={() => setFull(false)} accessibilityLabel={t('invite.qrClose')} testID="invite-qr-full">
          <QRCode value={value} size={big} backgroundColor="#ffffff" color="#000000" />
          <Text style={[typography.small, { color: '#555555', marginTop: spacing[3] }]}>{t('invite.qrClose')}</Text>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingVertical: spacing[1] },
  grow: { flex: 1 },
  details: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[2], gap: spacing[1], borderRadius: radius.control },
  addr: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2], paddingVertical: spacing[1] },
  cadron: { gap: 2, paddingVertical: spacing[1] },
  dot: { width: 8, height: 8, borderRadius: 4 },
  indent: { marginLeft: 16 + spacing[2] },
  qrSmall: { alignItems: 'center', paddingVertical: spacing[2] },
  qrFull: { flex: 1, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
});
