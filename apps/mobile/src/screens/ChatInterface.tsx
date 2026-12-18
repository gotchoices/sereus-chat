/**
 * ChatInterface — one strand's conversation.
 * Spec: design/specs/mobile/screens/chat-interface.md
 *
 * Deliberately absent, and not to be added back:
 *   · delivery / read indicators — none is tracked
 *   · an outbox, or any wait on the other person's phone. A message shows
 *     "Sending…" only while its own write is in flight (story 04); a write
 *     agreed by the other members means their machines hold it.
 *   · link previews — nothing is fetched from a pasted URL
 *   · a manufactured "message deleted" placeholder
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, FlatList, Pressable, Image, StyleSheet, Alert, ActivityIndicator, AppState,
} from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Clipboard from '@react-native-clipboard/clipboard';
import { useFocusEffect, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { chatStore, isSending } from '@chat/core';
import { useModel, useStore } from '../data/bind';
import type { Message, Member, StrandState, Attachment, Delivery } from '@chat/core';
import { consumePendingAttachment, type ProvisionalAttachment } from '../data/attachmentDraft';
import { useErrorText, useT } from '../i18n';
import { useDataRevision } from '../mock/VariantContext';
import { ActionSheet,
  MessageBubble, EmptyState, Banner, IconButton, Avatar, StrandStatus,
} from '../components';
import { useTheme, typography, spacing, radius } from '../theme';
import { durabilityLabel } from '../components/DurabilityMark';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { openWith } from '../host/keep';
import { discardRecording, mayRecord, startRecording, stopRecording } from '../host/voice';
import { VoicePlayer } from '../components/VoicePlayer';

/** A size for the too-large dialog: whole megabytes, one decimal under ten. */
const megabytes = (bytes: number) => {
  const mb = bytes / 1024 / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

const EMPTY_MESSAGES: Message[] = [];
const EMPTY_MEMBERS: Member[] = [];
/**
 * A message time in ms. Times come in two forms (a read returns `…T06:17:40.23Z`, what this
 * device wrote comes back as `… 06:18:02.512`) and with varying digits, so never compare text.
 */
const isoTime = (t: string) => (t ? Date.parse(t.includes('T') ? t : `${t.replace(' ', 'T')}Z`) : Number.NEGATIVE_INFINITY);

const GROUP_GAP_MS = 5 * 60 * 1000;

const dayOf = (iso: string) => new Date(iso).toDateString();
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * An attachment in a bubble.  `fetching` and `unreachable` are distinct states
 * and neither is a broken image — a null uri never means the thing is absent
 * (design/specs/domain/overview.md).
 */
/** The icon for each kind of attachment, in a bubble's chip. */
const ATTACHMENT_ICONS: Record<string, string> = {
  image: 'image-outline', video: 'videocam-outline', voice: 'mic-outline', file: 'document-outline',
};
/** A rough size for a chip: KB under a megabyte, else MB. */
const attachmentSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** A length for a chip: m:ss. */
const playingTime = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function AttachmentView({ a, onPress, fetch }: { a: Attachment; onPress: () => void; fetch: () => void }) {
  const theme = useTheme();
  // A photo still arriving is fetched as soon as it is shown (docs/blobs.md): the copy lands in
  // this device's cache and the list re-reads it as local. Larger kinds wait for a tap.
  useEffect(() => {
    if (a.blob && a.locality !== 'local' && a.type === 'image') fetch();
  }, [a.blob, a.locality, a.type, fetch]);
  if (a.locality === 'local' && a.uri && a.type === 'voice') {
    return <VoicePlayer uri={a.uri} durationMs={a.durationMs} label={a.name ?? 'Voice message'} testID="attachment-voice" />;
  }
  if (a.locality === 'local' && a.uri && a.type === 'image') {
    return (
      <Pressable onPress={onPress}>
        <Image testID="attachment-image" accessibilityLabel={a.name ?? 'image'} source={{ uri: a.uri }} style={styles.attachImage} />
      </Pressable>
    );
  }
  // Story 21: what it is and roughly how big, before it is opened.
  const label =
    a.locality === 'fetching' ? 'Coming…'
      : a.locality === 'unreachable' ? 'Not reachable right now'
        : a.name ?? a.type;
  // A video's or a recording's length first (story 21: "how long"), else its size.
  const size = a.durationMs ? playingTime(a.durationMs) : a.byteSize ? attachmentSize(a.byteSize) : null;
  return (
    <Pressable onPress={onPress} accessibilityLabel={a.name ?? a.type}
      style={[styles.attachChip, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
      <Ionicons name={ATTACHMENT_ICONS[a.type] ?? 'document-outline'} size={18} color={theme.textMuted} />
      <Text style={[typography.small, styles.attachLabel, { color: theme.textMuted }]} numberOfLines={1}>{label}</Text>
      {size ? <Text style={[typography.small, { color: theme.textMuted }]}>{size}</Text> : null}
    </Pressable>
  );
}

type Row =
  | { kind: 'message'; msg: Message; showSender: boolean; showMeta: boolean }
  | { kind: 'day'; label: string }
  | { kind: 'unread' };

export default function ChatInterface() {
  const navigation: any = useNavigation();
  const route: any = useRoute();
  const { strandId, title } = route.params ?? {};
  /**
   * KEEPING THE COMPOSER ABOVE THE KEYBOARD (global/ui.md, "The on-screen
   * keyboard"), on every Android version.
   *
   * The same approach as health/apps/mobile's Assistant screen: while this screen
   * is focused the window is told not to resize at all, and the conversation is
   * padded by the keyboard height react-native-keyboard-controller reports. Two
   * other approaches failed on real devices:
   *   - React Native's KeyboardAvoidingView relied on `adjustResize`, which an
   *     edge-to-edge window never gets: the composer sat under the keyboard on an
   *     S20 (Android 13), Nate's phone, and Android 17.
   *   - The library's own KeyboardAvoidingView fixed those but did nothing on a
   *     Galaxy S7 (Android 8): the library reported the keyboard (height 291) yet
   *     the composer never moved.
   * The keyboard height is measured from the screen bottom; this view already
   * sits above the bottom safe-area inset, so that much is subtracted.
   */
  const insets = useSafeAreaInsets();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useFocusEffect(useCallback(() => {
    const show = KeyboardEvents.addListener('keyboardDidShow', e => setKeyboardHeight(e.height));
    const hide = KeyboardEvents.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
      setKeyboardHeight(0);
    };
  }, []));
  const t = useT();
  const errorText = useErrorText();
  const rev = useDataRevision();
  const theme = useTheme();
  const listRef = useRef<FlatList<Row>>(null);

  /**
   * The conversation, from the core's chat store: messages (with any still being sent,
   * marked "Sending…"), members, state, and whether the strand is still opening. Bound
   * only while this screen is focused. The store re-reads when the strand changes —
   * the watch follows the strand as it opens, sleeps and wakes — with a slow poll
   * behind it (see `chatStore`).
   */
  const model = useModel();
  const store = useMemo(() => chatStore(model, strandId), [model, strandId]);
  const view = useStore(store, useIsFocused());
  useEffect(() => { if (rev) store.reload(); }, [rev, store]);
  const shown = view.value?.messages ?? EMPTY_MESSAGES;
  const members = view.value?.members ?? EMPTY_MEMBERS;
  const state: StrandState | null = view.value?.state ?? null;
  /** The user's own outstanding invitations for this strand; only read while nobody else is here. */
  const invitesOut = view.value?.invitationsOut ?? 0;
  /** The strand is known but not open on this device yet (cold start, re-attaching). */
  const opening = view.value?.opening ?? false;
  /** This device's writes here not sent yet (offline mode), and refused ones. */
  const outbox = view.value?.outbox ?? null;
  /** False until the first read answers (and the strand is open). Before that, "nothing said yet" would be a guess. */
  const loaded = view.state !== 'loading' && !opening;
  /** Only the user is a member so far: the strand exists, nobody has taken up an invitation yet. */
  const awaitingJoin = members.length > 0 && members.every(m => m.isMe);
  const [actionError, setActionError] = useState<string | null>(null);
  const error = actionError ?? view.error?.message ?? null;
  const load = useCallback(() => { setActionError(null); store.reload(); }, [store]);
  const [draft, setDraft] = useState('');
  /** Files picked for the next message (story 20: removable before sending). */
  const [staged, setStaged] = useState<ProvisionalAttachment[]>([]);
  useFocusEffect(useCallback(() => {
    const picked = consumePendingAttachment();
    if (picked) setStaged(list => [...list, picked]);
  }, []));
  const fetchAttachment = useCallback((attachmentId: string) => {
    void model.media.fetch(strandId, attachmentId).then(r => {
      // "Still arriving" is not an error: the bubble keeps saying so, and it is tried again.
      if (!r.ok && r.error.reason !== 'still-arriving') setActionError(errorText(r.error));
    });
  }, [model, strandId, errorText]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  // Where the user had read to when the strand opened (story 10): the line stays there while they
  // read, even as reading moves the mark on.
  const [readPosition, setReadPosition] = useState<string | null>(null);
  const [atEnd, setAtEnd] = useState(true);

  const me = members.find(m => m.isMe);
  const isGroup = members.length > 2;
  const nameOf = useCallback(
    (id: string) => members.find(m => m.id === id)?.name ?? id.slice(0, 8),
    [members],
  );

  // The draft is device-local: nothing unsent leaves the phone. The read position is the user's
  // own on all their devices.
  useEffect(() => {
    void model.messages.draft(strandId).then(r => { if (r.ok && r.value) setDraft(r.value); });
    void model.messages.readPosition(strandId).then(r => { if (r.ok) setReadPosition(r.value); });
  }, [model, strandId]);
  useEffect(() => { void model.messages.saveDraft(strandId, draft); }, [model, draft, strandId]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let lastDay = '';
    let unreadPlaced = false;
    shown.forEach((m, i) => {
      const prev = shown[i - 1];
      const day = dayOf(m.timestamp);
      if (day !== lastDay) { out.push({ kind: 'day', label: day }); lastDay = day; }
      if (!unreadPlaced && readPosition !== null && isoTime(m.timestamp) > isoTime(readPosition) && m.memberId !== me?.id) {
        out.push({ kind: 'unread' });
        unreadPlaced = true;
      }
      const grouped =
        prev &&
        prev.memberId === m.memberId &&
        Date.parse(m.timestamp) - Date.parse(prev.timestamp) < GROUP_GAP_MS &&
        dayOf(prev.timestamp) === day;
      const next = shown[i + 1];
      const lastOfGroup =
        !next || next.memberId !== m.memberId ||
        Date.parse(next.timestamp) - Date.parse(m.timestamp) >= GROUP_GAP_MS;
      out.push({
        kind: 'message',
        msg: m,
        // Sender name only in strands of more than two.
        showSender: isGroup && m.memberId !== me?.id && !grouped,
        showMeta: lastOfGroup,
      });
    });
    return out.reverse();
  }, [shown, readPosition, me?.id, isGroup]);

  // Seen to the end: read. Only while the newest message is on screen, so nothing the user has
  // not seen is marked read (story 10).
  // By time, not position: the list ends with this device's own sends, which can be older than
  // what arrived since.
  // A message still being saved is left out: its time is this device's clock, in another form.
  // Only others' messages move the mark: it is compared with times their clocks wrote, never
  // this device's (clocks differ by seconds, and a reply stamped "earlier" than one's own last
  // message would read as already read).
  const newest = useMemo(() => shown.reduce<Message | null>(
    (a, m) => (m.memberId === me?.id || m.delivery?.state === 'saving' || (a && isoTime(m.timestamp) <= isoTime(a.timestamp)) ? a : m), null), [shown, me?.id]);
  // And only while this screen is the one in front: a conversation left under another screen
  // stays mounted, and what arrives there has not been seen.
  const focused = useIsFocused();
  // `unknown` at first on Android until the first change: only background and inactive are away.
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAppActive(s !== 'background' && s !== 'inactive'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (focused && appActive && atEnd && newest) void model.messages.markRead(strandId, newest.timestamp);
  }, [focused, appActive, atEnd, newest, model, strandId]);

  // Recording a voice message: hold the mic to record; release to stop and attach it, where it can
  // be heard back and removed before sending (story 20 B). A tap too short to be a message says how.
  const [recordingMs, setRecordingMs] = useState<number | null>(null);
  const holding = useRef(false);
  const beginRecording = async () => {
    holding.current = true;
    if (!(await mayRecord())) {
      holding.current = false;
      Alert.alert(t('chat.voice.refusedTitle'), t('chat.voice.refused'));
      return;
    }
    if (!holding.current) return; // let go while the phone was asking
    try {
      setRecordingMs(0);
      await startRecording(ms => setRecordingMs(ms));
    } catch (e) {
      setRecordingMs(null);
      setActionError(errorText(e, 'Could not record'));
    }
  };
  const endRecording = async () => {
    holding.current = false;
    if (recordingMs === null) return;
    const took = recordingMs;
    setRecordingMs(null);
    if (took < 700) {
      await discardRecording();
      Alert.alert(t('chat.voice.holdHint'));
      return;
    }
    try {
      const r = await stopRecording();
      if (r) setStaged(list => [...list, { id: `voice-${Date.now()}`, type: 'voice', uri: r.uri, name: r.name,
        mimeType: 'audio/mp4', size: r.byteSize, durationMs: r.durationMs }]);
    } catch (e) {
      setActionError(errorText(e, 'Could not record'));
    }
  };

  const doSend = async () => {
    const text = draft.trim();
    if (!text && (editing || !staged.length)) return;
    if (editing) {
      // Edit in place — no version chain, no history (story 13).
      const target = editing;
      setEditing(null); setDraft('');
      const done = await store.edit(target.id, text);
      if (!done.ok) {
        setDraft(text); setEditing(target);
        setActionError(errorText(done.error));
      }
      return;
    }
    setDraft('');
    const pendingReply = replyTo?.id ?? null;
    setReplyTo(null);
    const files = staged;
    setStaged([]);
    await sendMessage(text, files, pendingReply, false);
  };

  /** Send what was written and picked; `overLimit` lets attachments over the person's own limit through once. */
  const sendMessage = async (text: string, files: ProvisionalAttachment[], pendingReply: string | null, overLimit: boolean) => {
    // Picked files travel as blobs (docs/blobs.md): the model stores their bytes before the message.
    const attachments: Attachment[] = files.filter(f => f.uri).map(f => ({
      id: f.id, type: f.type === 'location' ? 'file' : f.type, uri: f.uri!, name: f.name,
      mimeType: f.mimeType, byteSize: f.size ?? null, locality: 'local',
      ...(f.durationMs ? { durationMs: f.durationMs } : {}),
    }));
    // Shown at once as "Sending…"; the store swaps in the stored message when the write returns.
    const sent = await store.send({ content: text, replyToId: pendingReply, memberId: me?.id,
      ...(attachments.length ? { attachments } : {}), ...(overLimit ? { overLimit } : {}) });
    if (sent.ok) return;
    // A genuine write failure (or a file over the limit): keep what they wrote and picked.
    setDraft(text);
    setStaged(files);
    const big = sent.error.kind === 'too-large' ? sent.error.tooLarge : undefined;
    if (!big) {
      setActionError(errorText(sent.error));
      return;
    }
    // Story 20, path C: the size and the person's own limit, both stated, and theirs to override.
    Alert.alert(t('chat.tooLarge.title'),
      t('chat.tooLarge.body').replace('{{name}}', big.name).replace('{{size}}', megabytes(big.bytes))
        .replace('{{limit}}', megabytes(big.limitBytes)),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('chat.tooLarge.changeLimit'), onPress: () => navigation.navigate('Settings') },
        { text: t('chat.tooLarge.sendAnyway'), onPress: () => {
          setDraft('');
          setStaged([]);
          void sendMessage(text, files, pendingReply, true);
        } },
      ]);
  };

  /**
   * Message menu. An ActionSheet rather than `Alert.alert`, for the same reason
   * as the strand list's: three of these four entries fit an Android dialog and
   * the fourth — Cancel — was being dropped, leaving a menu with no way out.
   */
  const [msgMenu, setMsgMenu] = useState<Message | null>(null);
  const messageActions = (m: Message) => setMsgMenu(m);

  // Human spec: own → edit / delete / copy;  another's → reply / copy / react.
  const messageOptions = (m: Message) => {
    const mine = m.memberId === me?.id;
    return [
      ...(mine
        ? [
            { label: t('actions.edit'),
              onPress: () => { setEditing(m); setReplyTo(null); setDraft(m.content); } },
            { label: t('actions.delete'), destructive: true,
              onPress: () => { void store.delete(m.id); } },
            // Saved here and no attempt can have delivered it: it can still be taken back.
            ...(m.delivery?.discardable
              ? [{ label: t('chat.outbox.discard'), destructive: true,
                  onPress: () => {
                    void store.discard(m.id).then(r => {
                      if (!r.ok) setActionError(r.error.kind === 'unavailable' ? t('chat.outbox.alreadySending') : errorText(r.error));
                    });
                  } }]
              : []),
          ]
        : [
            { label: t('actions.reply'), onPress: () => setReplyTo(m) },
            { label: t('actions.react'),
              onPress: () => { void store.react(m.id, '👍'); } },
          ]),
      { label: t('actions.copy'), onPress: () => Clipboard.setString(m.content) },
    ];
  };

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'day') {
      return <Text style={[typography.small, styles.divider, { color: theme.textMuted }]}>{item.label}</Text>;
    }
    if (item.kind === 'unread') {
      return (
        <View style={styles.unreadRow}>
          <View style={[styles.rule, { backgroundColor: theme.accent }]} />
          <Text style={[typography.small, { color: theme.accent }]}>{t('chat.unread')}</Text>
          <View style={[styles.rule, { backgroundColor: theme.accent }]} />
        </View>
      );
    }
    const m = item.msg;
    const mine = m.memberId === me?.id;
    const sending = isSending(m);
    const parent = m.replyToId ? shown.find(x => x.id === m.replyToId) : undefined;
    const grouped = m.reactions.reduce<Record<string, { count: number; mine: boolean; delivery?: Delivery | null }>>((acc, r) => {
      const e = (acc[r.symbol] ||= { count: 0, mine: false });
      e.count++; if (r.memberId === me?.id) { e.mine = true; e.delivery = r.delivery ?? null; }
      return acc;
    }, {});
    const delivery = mine ? m.delivery ?? null : null;
    return (
      <MessageBubble
        testID={`message-${m.id}`}
        text={m.content}
        outgoing={mine}
        senderName={item.showSender ? nameOf(m.memberId) : null}
        timestamp={item.showMeta ? clock(m.timestamp) : null}
        edited={!!m.editedAt}
        sending={sending}
        delivery={delivery}
        deliveryLabel={delivery ? durabilityLabel(delivery, t) : undefined}
        replyTo={
          m.replyToId
            ? {
                senderName: parent ? nameOf(parent.memberId) : null,
                // The original is gone — say so rather than hiding it.
                excerpt: parent ? parent.content : null,
              }
            : null
        }
        reactions={Object.entries(grouped).map(([symbol, v]) => ({ symbol, ...v }))}
        attachment={
          m.attachments.length
            ? m.attachments.map(a => (
                <AttachmentView key={a.id} a={a} fetch={() => fetchAttachment(a.id)}
                  onPress={() => {
                    if (a.locality !== 'local' && a.blob) { fetchAttachment(a.id); return; }
                    // A picture or video opens in the viewer; anything else goes to the phone's own
                    // app for that kind (story 21, path B), or says nothing here can open it.
                    if (a.type !== 'image' && a.type !== 'video' && a.locality === 'local' && a.uri) {
                      void openWith(a).then(
                        opened => { if (!opened) Alert.alert(t('viewer.noApp')); },
                        e => setActionError(errorText(e, 'That could not be opened')));
                      return;
                    }
                    navigation.navigate('MediaViewer', { strandId, attachmentId: a.id, setFilter: 'all', title });
                  }} />
              ))
            : undefined
        }
        onLongPress={sending ? undefined : () => messageActions(m)}
      />
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background,
      paddingBottom: Math.max(0, keyboardHeight - insets.bottom) }]}>
      {state ? (
        <Pressable onPress={() => navigation.navigate('StrandDetail', { strandId, title })}
          style={[styles.statusStrip, { borderBottomColor: theme.divider }]}>
          <StrandStatus state={state} variant="compact" />
        </Pressable>
      ) : null}

      {error ? <Banner message={error} action={{ label: t('common.retry'), onPress: load }} /> : null}

      {/* Writes this phone saved and has not sent (offline mode): one quiet line. */}
      {outbox && outbox.waiting > 0 ? (
        <Text testID="outbox-waiting" style={[typography.small, styles.outbox, { color: theme.textMuted }]}>
          {[
            outbox.waiting === 1 ? t('chat.outbox.waitingOne') : t('chat.outbox.waiting', undefined, { n: outbox.waiting }),
            outbox.waitingForMembers ? t('chat.outbox.waitingForMembers') : null,
            outbox.showingSavedCopy ? t('chat.outbox.showingSavedCopy') : null,
          ].filter(Boolean).join(' · ')}
        </Text>
      ) : null}

      {/* Refused by the others: its rows have left this view, so name it until dismissed. */}
      {outbox?.failed.map(f => (
        <Banner key={f.id} testID="outbox-failed"
          message={`${t('chat.outbox.notSent', undefined, { what: f.preview ?? f.kind })} — ${
            t(`chat.outbox.reason.${f.reason}`, f.reason)}`}
          action={{ label: t('chat.outbox.dismiss'), onPress: () => { void store.dismissFailure(f.id); } }} />
      ))}

      {/* Nobody but me yet (stories 02 step 9, 30 F). The strand is real and the
          founder may write in it; this says who is not here yet and leads to the
          invitations. Information, not an error — no Retry. */}
      {awaitingJoin ? (
        <Banner
          variant="info"
          testID="awaiting-join"
          message={`${t('chat.nobodyYet')} · ${
            invitesOut === 0 ? t('strands.noInvitationOut')
            : invitesOut === 1 ? t('strands.oneInvitationOut')
            : t('strands.invitationsOut').replace('{{n}}', String(invitesOut))}`}
          action={{ label: t('chat.invitations'),
            onPress: () => navigation.navigate('StrandDetail', { strandId, title }) }}
        />
      ) : null}

      {!loaded ? (
        <View style={styles.loading} testID="messages-loading">
          <ActivityIndicator color={theme.textMuted} />
          {opening ? (
            <Text style={[typography.small, { color: theme.textMuted, marginTop: spacing[1] }]}>
              {t('chat.connecting')}
            </Text>
          ) : null}
        </View>
      ) : shown.length === 0 && !error ? (
        <EmptyState icon="chatbubble-ellipses-outline"
          title={t('chat.emptyTitle')}
          hint={awaitingJoin
            ? t('chat.emptyAlone')
            : t('chat.empty')} />
      ) : (
        <FlatList
          ref={listRef}
          testID="message-list"
          data={rows}
          inverted
          keyExtractor={(r, i) => (r.kind === 'message' ? r.msg.id : `${r.kind}-${i}`)}
          contentContainerStyle={styles.list}
          renderItem={renderRow}
          onScroll={e => setAtEnd(e.nativeEvent.contentOffset.y < 40)}
          scrollEventThrottle={64}
        />
      )}

      {!atEnd ? (
        <Pressable style={[styles.jump, { backgroundColor: theme.accent }]}
          onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })}>
          <Text style={[typography.small, { color: theme.accentText }]}>
            {t('chat.jump')}
          </Text>
        </Pressable>
      ) : null}

      {editing ? (
        <View style={[styles.replyBar, { backgroundColor: theme.surfaceAlt, borderTopColor: theme.divider }]}>
          <View style={styles.flex1}>
            <Text style={[typography.small, { color: theme.textMuted }]}>
              {t('chat.editing')}
            </Text>
          </View>
          <IconButton name="close-outline" size={18} accessibilityLabel={t('common.cancel')}
            onPress={() => { setEditing(null); setDraft(''); }} />
        </View>
      ) : null}

      {staged.length ? (
        <View testID="staged-attachments" style={[styles.replyBar, { backgroundColor: theme.surfaceAlt, borderTopColor: theme.divider }]}>
          <View style={styles.flex1}>
            {staged.map(f => (
              <View key={f.id} style={styles.stagedRow}>
                {f.type === 'voice' && f.uri ? (
                  <View style={styles.flex1}>
                    <VoicePlayer uri={f.uri} durationMs={f.durationMs} label={t('chat.voice.staged')} testID="staged-voice" />
                  </View>
                ) : (
                  <Text numberOfLines={1} style={[typography.small, styles.flex1, { color: theme.textPrimary }]}>
                    {f.name ?? f.type}{f.size ? ` · ${(f.size / 1024 / 1024).toFixed(1)} MB` : ''}
                  </Text>
                )}
                <IconButton name="close-outline" size={18} accessibilityLabel={t('common.remove')}
                  testID={`staged-remove-${f.id}`} onPress={() => setStaged(list => list.filter(x => x.id !== f.id))} />
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {recordingMs !== null ? (
        <View testID="recording-bar" style={[styles.replyBar, { backgroundColor: theme.surfaceAlt, borderTopColor: theme.divider }]}>
          <Text style={[typography.small, { color: theme.textPrimary }]}>
            {t('chat.voice.recording').replace('{{time}}', playingTime(recordingMs || 1))}
          </Text>
        </View>
      ) : null}

      {replyTo ? (
        <View style={[styles.replyBar, { backgroundColor: theme.surfaceAlt, borderTopColor: theme.divider }]}>
          <View style={styles.flex1}>
            <Text style={[typography.small, { color: theme.textMuted }]}>
              {t('chat.replyingTo').replace('{{name}}', nameOf(replyTo.memberId))}
            </Text>
            <Text numberOfLines={1} style={[typography.small, { color: theme.textPrimary }]}>{replyTo.content}</Text>
          </View>
          <IconButton name="close-outline" size={18} accessibilityLabel={t('common.cancel')} onPress={() => setReplyTo(null)} />
        </View>
      ) : null}

      <View style={[styles.composer, { borderTopColor: theme.divider, backgroundColor: theme.surface }]}>
        <IconButton name="add-outline" size={22} accessibilityLabel={t('actions.attach')} testID="composer-attach"
          onPress={() => navigation.navigate('MediaPicker', { purpose: 'attachment', strandId })} />
        <TextInput
          testID="composer"
          value={draft}
          onChangeText={setDraft}
          multiline
          placeholder={t('chat.placeholder')}
          placeholderTextColor={theme.textMuted}
          style={[typography.body, styles.input, { color: theme.textPrimary, backgroundColor: theme.surfaceAlt }]}
        />
        {draft.trim() || (staged.length && !editing) ? (
          <IconButton name={editing ? 'checkmark-outline' : 'send-outline'} size={22} variant="accent"
            accessibilityLabel={editing ? t('common.save') : t('actions.send')}
            testID="composer-send"
            onPress={doSend} />
        ) : (
          // Empty composer shows the mic (human spec): hold to record, release to stop (story 20 B).
          <Pressable testID="composer-mic" accessibilityRole="button" accessibilityLabel={t('actions.record')}
            onPressIn={() => void beginRecording()} onPressOut={() => void endRecording()} hitSlop={8}
            style={[styles.mic, recordingMs !== null && { backgroundColor: theme.accent }]}>
            <Ionicons name={recordingMs !== null ? 'mic' : 'mic-outline'} size={22}
              color={recordingMs !== null ? theme.accentText : theme.textSecondary} />
          </Pressable>
        )}
      </View>
      <ActionSheet
        visible={msgMenu !== null}
        title={msgMenu ? `${nameOf(msgMenu.memberId)} — ${msgMenu.content}` : undefined}
        cancelLabel={t('common.cancel')}
        onDismiss={() => setMsgMenu(null)}
        options={msgMenu ? messageOptions(msgMenu) : []}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1 },
  outbox: { textAlign: 'center', paddingVertical: 4 },
  statusStrip: { paddingHorizontal: spacing[3], paddingVertical: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth },
  list: { padding: spacing[2] },
  divider: { textAlign: 'center', paddingVertical: spacing[1] },
  unreadRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingVertical: spacing[1] },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  jump: { position: 'absolute', right: spacing[3], bottom: 84, paddingHorizontal: spacing[2], paddingVertical: 6, borderRadius: radius.pill },
  stagedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  replyBar: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[2], borderTopWidth: StyleSheet.hairlineWidth },
  flex1: { flex: 1 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[1], padding: spacing[2], borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, maxHeight: 120, minHeight: 38, borderRadius: radius.control, paddingHorizontal: spacing[2], paddingVertical: spacing[1] },
  attachImage: { width: 200, height: 140, borderRadius: radius.control },
  attachChip: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], maxWidth: 260,
    paddingHorizontal: spacing[2], paddingVertical: spacing[1], borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  attachLabel: { flexShrink: 1 },
  mic: { padding: spacing[1], borderRadius: 20 },
});
