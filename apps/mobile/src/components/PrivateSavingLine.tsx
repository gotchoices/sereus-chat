/**
 * PrivateSavingLine — "Saving to your machines…" while a change to the user's private data made
 * here (a name, a note) is still on its way to their other machines (`strands.privateSaving`).
 * The same promise the clock on a message makes, for what the user keeps to themselves: until it
 * clears, closing the app leaves the change on this device only. Nothing while there is none.
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { useModel } from '../data/bind';
import { useT } from '../i18n';
import { useTheme, typography, spacing } from '../theme';

export function PrivateSavingLine() {
  const model = useModel();
  const t = useT();
  const theme = useTheme();
  const [saving, setSaving] = useState(() => model.strands.privateSaving());

  useEffect(() => model.changes.privateSaving(() => setSaving(model.strands.privateSaving())), [model]);

  if (!saving) return null;
  return (
    <View style={styles.row} testID="private-saving">
      <Ionicons name="time-outline" size={14} color={theme.textMuted} />
      <Text style={[typography.small, { color: theme.textMuted }]}>{t('strand.privateSaving')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[4], paddingTop: spacing[1] },
});
