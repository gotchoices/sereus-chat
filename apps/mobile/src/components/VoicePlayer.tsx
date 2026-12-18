/**
 * VoicePlayer — a voice message's player (story 21 F): play and pause, its length shown before it
 * starts, and a bar to tap to move within it. One recording plays at a time, app-wide
 * (`host/voice.ts`), so it carries on while the person scrolls or does something else.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { onPlayState, seekTo, togglePlay, type PlayState } from '../host/voice';
import { useTheme, typography, spacing, radius } from '../theme';

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function VoicePlayer({ uri, durationMs, label, testID }: {
  uri: string; durationMs?: number | null; label: string; testID?: string;
}) {
  const theme = useTheme();
  const [play, setPlay] = useState<PlayState | null>(null);
  const [width, setWidth] = useState(1);
  useEffect(() => onPlayState(setPlay), []);

  const mine = play?.uri === uri;
  const playing = mine && play!.playing;
  const length = (mine && play!.durationMs) || durationMs || 0;
  const position = mine ? play!.positionMs : 0;
  const fraction = length ? Math.min(1, position / length) : 0;

  return (
    <View style={[styles.row, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]} testID={testID}>
      <Pressable onPress={() => { togglePlay(uri).catch(err => console.warn('[voice] play failed:', String(err?.message ?? err))); }} accessibilityRole="button"
        accessibilityLabel={`${playing ? 'Pause' : 'Play'} ${label}`} testID={testID ? `${testID}-play` : undefined}
        hitSlop={8}>
        <Ionicons name={playing ? 'pause' : 'play'} size={22} color={theme.accent} />
      </Pressable>
      <Pressable style={styles.track} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width || 1)}
        onPress={e => { if (mine && length) void seekTo(uri, Math.round((e.nativeEvent.locationX / width) * length)); }}
        accessibilityLabel={`${label}, ${clock(length)}`}>
        <View style={[styles.rail, { backgroundColor: theme.border }]}>
          <View style={[styles.fill, { width: `${fraction * 100}%`, backgroundColor: theme.accent }]} />
        </View>
      </Pressable>
      <Text style={[typography.small, { color: theme.textMuted }]}>
        {mine && position ? `${clock(position)} / ${clock(length)}` : clock(length)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minWidth: 220, maxWidth: 280,
    paddingHorizontal: spacing[2], paddingVertical: spacing[1], borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  track: { flex: 1, paddingVertical: spacing[1] },
  rail: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4 },
});
