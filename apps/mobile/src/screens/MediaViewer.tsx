/**
 * MediaViewer — one attachment, full screen, with the rest of the set to hand.
 * Spec: design/specs/mobile/screens/media-viewer.md
 */

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Image, FlatList, Pressable, useWindowDimensions, StyleSheet, Alert } from 'react-native';
import Video from 'react-native-video';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { Attachment } from '@chat/core';
import { orThrow, useModel } from '../data/bind';
import { useErrorText, useT } from '../i18n';
import { IconButton, Banner } from '../components';
import { useTheme, typography, spacing } from '../theme';
import { openWith, saveToPhone, shareOut as shareFile } from '../host/keep';

/** Chrome colour for the dark viewer ground — not a theme token on purpose. */
const ON_DARK = '#e8eaec';

export default function MediaViewer() {
  const model = useModel();
  const navigation: any = useNavigation();
  const route: any = useRoute();
  const { strandId, attachmentId, setFilter } = route.params ?? {};
  const { width, height } = useWindowDimensions();
  const t = useT();
  const errorText = useErrorText();
  const theme = useTheme();

  const [items, setItems] = useState<Attachment[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = orThrow(await model.media.list(strandId));
      // The swipe set is what the caller was showing — never silently wider.
      const set = setFilter && setFilter !== 'all' ? all.filter(a => a.type === setFilter) : all;
      setItems(set);
      const i = set.findIndex(a => a.id === attachmentId);
      setIndex(i >= 0 ? i : 0);
    } catch (e: any) {
      setError(errorText(e, 'That could not be opened'));
    }
  }, [model, strandId, attachmentId, setFilter, errorText]);

  useEffect(() => { void load(); }, [load]);

  const current = items[index];

  // Into the phone's own library (story 21, step 4): the person's, outside the app.
  const save = async () => {
    if (!current) return;
    if (!current.uri || current.locality !== 'local') { Alert.alert(t('viewer.notHere')); return; }
    try {
      const outcome = await saveToPhone(current);
      if (outcome === 'photos') Alert.alert(t('viewer.saved'), t('viewer.savedNote'));
      else if (outcome === 'downloads') Alert.alert(t('viewer.savedDownloads'), t('viewer.savedNote'));
      else if (outcome === 'refused') Alert.alert(t('viewer.refusedTitle'), t('viewer.refused'));
    } catch (e) {
      setError(errorText(e, 'That could not be saved'));
    }
  };

  const shareOut = async () => {
    if (!current) return;
    if (!current.uri || current.locality !== 'local') { Alert.alert(t('viewer.notHere')); return; }
    try {
      // Leaves the app entirely.  Nothing here follows it.
      await shareFile(current);
    } catch (e) {
      setError(errorText(e, 'That could not be shared'));
    }
  };

  const openElsewhere = async (a: Attachment) => {
    try {
      if (!(await openWith(a))) Alert.alert(t('viewer.noApp'));
    } catch (e) {
      setError(errorText(e, 'That could not be opened'));
    }
  };

  const body = (a: Attachment, shown: boolean) => {
    if (a.locality === 'fetching') {
      return <Text style={[typography.body, styles.msg, styles.onDark]}>{t('viewer.fetching')}</Text>;
    }
    if (a.locality === 'unreachable') {
      return (
        <Text style={[typography.body, styles.msg, styles.onDark]}>
          {t('viewer.unreachable')}
        </Text>
      );
    }
    if (a.type === 'video' && a.uri) {
      // Plays only while its page is the one shown; swiping away pauses it.
      return (
        <Video testID="viewer-video" source={{ uri: a.uri }} style={{ width, height: height * 0.7 }}
          resizeMode="contain" controls paused={!shown} repeat={false} />
      );
    }
    if (a.type === 'image' && a.uri) {
      return <Image source={{ uri: a.uri }} style={{ width, height: height * 0.7 }} resizeMode="contain" />;
    }
    return (
      <View style={styles.unsupported}>
        <Text style={[typography.body, styles.msg, styles.onDark]}>
          {a.name ? `${a.name}\n\n` : ''}
          {t('viewer.unsupported')}
        </Text>
        {a.uri && a.locality === 'local' ? (
          <Pressable testID="viewer-open-with" onPress={() => void openElsewhere(a)} style={styles.openWith}>
            <Text style={[typography.body, styles.onDark]}>{t('viewer.openWith')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.chrome}>
        <IconButton name="close-outline" size={24} color={ON_DARK}
          accessibilityLabel={t('common.close')} onPress={() => navigation.goBack()} />
        <Text style={[typography.small, styles.onDark]} numberOfLines={1}>
          {current?.name ?? ''}
        </Text>
        <View style={styles.chromeRight}>
          <IconButton name="download-outline" size={22} color={ON_DARK}
            accessibilityLabel={t('viewer.save')} onPress={save} />
          <IconButton name="share-outline" size={22} color={ON_DARK}
            accessibilityLabel={t('viewer.share')} onPress={shareOut} />
        </View>
      </View>

      {error ? <Banner message={error} /> : null}

      <FlatList
        data={items}
        horizontal
        pagingEnabled
        initialScrollIndex={index}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        keyExtractor={a => a.id}
        extraData={index}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={e => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        renderItem={({ item, index: i }) => <View style={[styles.page, { width }]}>{body(item, i === index)}</View>}
      />

      {current ? (
        <View style={styles.footer}>
          <IconButton name="chatbubble-outline" size={20} color={ON_DARK}
            accessibilityLabel={t('viewer.goToMessage')}
            onPress={() => navigation.navigate('ChatInterface', { strandId, anchorMessageId: current.messageId })} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Deliberately not a theme token: media reads better on a dark ground in
  // either theme, and this screen is the image, not the app.
  container: { flex: 1, backgroundColor: '#0b0d0e' },
  onDark: { color: ON_DARK },
  chrome: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing[2], gap: spacing[2] },
  chromeRight: { flexDirection: 'row' },
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[3] },
  msg: { textAlign: 'center', lineHeight: 22 },
  footer: { alignItems: 'center', padding: spacing[2] },
  unsupported: { alignItems: 'center', gap: spacing[3] },
  openWith: { borderWidth: 1, borderColor: ON_DARK, borderRadius: 8, paddingVertical: spacing[1], paddingHorizontal: spacing[3] },
});
