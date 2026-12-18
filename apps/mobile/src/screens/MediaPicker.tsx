import React from 'react';
import { View, Text, StyleSheet, Modal, Pressable, Alert } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { launchCamera, launchImageLibrary, type Asset, type ImagePickerResponse } from 'react-native-image-picker';
import { pick, keepLocalCopy } from '@react-native-documents/picker';
import { setPendingAttachment, type ProvisionalAttachment } from '../data/attachmentDraft';
import { useNavigation } from '@react-navigation/native';
import { useT } from '../i18n';
import { ListRow, IconButton } from '../components';
import { useTheme, typography, spacing, radius } from '../theme';

type Props = {
  visible?: boolean;
  onClose?: () => void;
  onPick?: (type: 'image' | 'video' | 'file' | 'voice' | 'location') => void;
};

export default function MediaPicker(props: Props) {
  const { visible = true, onClose, onPick } = props;
  const navigation: any = useNavigation();
  const t = useT();
  const theme = useTheme();

  const close = () => {
    onClose?.();
    navigation.goBack();
  };

  const handlePicked = (att: ProvisionalAttachment) => {
    setPendingAttachment(att);
    onPick?.(att.type);
    close();
  };

  /** A picture or a video from the picker or the camera, as an attachment being written. */
  const fromAsset = (a: Asset): ProvisionalAttachment => ({
    id: `att-${Date.now()}`,
    type: a.type?.startsWith('video/') || a.duration != null ? 'video' : 'image',
    uri: a.uri!,
    mimeType: a.type ?? undefined,
    name: a.fileName ?? undefined,
    size: a.fileSize ?? undefined,
    ...(a.duration != null ? { durationMs: Math.round(a.duration * 1000) } : {}),
  });

  /**
   * The picker's answer: the asset, or, when the phone refused the camera or the library, say so
   * as the phone's decision (story 20, path D). Nothing is half-attached either way.
   */
  const handleResponse = (res: ImagePickerResponse) => {
    const a = res.assets?.[0];
    if (a?.uri) { handlePicked(fromAsset(a)); return; }
    if (res.errorCode === 'permission' || res.errorCode === 'camera_unavailable') {
      Alert.alert(t('mediaPicker.refusedTitle'),
        t(res.errorCode === 'permission' ? 'mediaPicker.refused' : 'mediaPicker.noCamera'));
    }
    close();
  };

  const pickFromGallery = async () => {
    handleResponse(await launchImageLibrary({ mediaType: 'mixed', selectionLimit: 1 }));
  };

  const pickFromCamera = async () => {
    handleResponse(await launchCamera({ mediaType: 'photo' }));
  };

  // A short video: the phone's own camera app records it, starting on the front camera (a message
  // to someone is usually the person's own face); they can switch there.
  const recordVideo = async () => {
    handleResponse(await launchCamera({ mediaType: 'video', cameraType: 'front', videoQuality: 'high' }));
  };

  const pickFile = async () => {
    try {
      const [file] = await pick({ mode: 'import' });
      if (file?.uri) {
        const [local] = await keepLocalCopy({
          files: [{ uri: file.uri, fileName: file.name ?? 'file' }],
          destination: 'documentDirectory',
        });
        handlePicked({
          id: `att-${Date.now()}`,
          type: 'file',
          uri: (local && local.status === 'success' ? local.localUri : undefined) ?? file.uri,
          name: file.name ?? undefined,
          size: file.size ?? undefined,
          mimeType: file.type ?? undefined,
        });
      } else {
        close();
      }
    } catch {
      close();
    }
  };

  const leading = (name: string) => (
    <Ionicons name={name} size={22} color={theme.accent} />
  );

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={[styles.backdrop, { backgroundColor: theme.overlay }]}
        onPress={close}
        testID="media-picker-backdrop"
      >
        <View />
      </Pressable>
      <View
        style={[styles.sheet, { backgroundColor: theme.surface, borderTopColor: theme.divider }]}
        testID="media-picker"
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: theme.textPrimary }]}>
            {t('mediaPicker.title')}
          </Text>
          <IconButton
            name="close"
            size={22}
            variant="plain"
            onPress={close}
            accessibilityLabel={t('mediaPicker.close')}
            testID="media-close"
          />
        </View>

        <ListRow
          title={t('mediaPicker.camera')}
          leading={leading('camera-outline')}
          onPress={pickFromCamera}
          testID="media-camera"
        />
        <ListRow
          title={t('mediaPicker.video')}
          leading={leading('videocam-outline')}
          onPress={recordVideo}
          testID="media-video"
        />
        <ListRow
          title={t('mediaPicker.gallery')}
          leading={leading('images-outline')}
          onPress={pickFromGallery}
          testID="media-gallery"
        />
        <ListRow
          title={t('mediaPicker.file')}
          leading={leading('document-outline')}
          onPress={pickFile}
          testID="media-file"
        />
        <ListRow
          title={t('mediaPicker.location')}
          leading={leading('location-outline')}
          onPress={() => onPick?.('location')}
          testID="media-location"
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingTop: spacing[2],
    paddingBottom: spacing[5],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing[2],
  },
  title: { ...typography.title },
});
