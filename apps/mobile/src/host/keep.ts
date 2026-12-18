/**
 * keep.ts — handing an attachment to the phone (story 21): saving it into the phone's own library,
 * where it is the person's, outside the app and beyond anything the app decides later; and sharing
 * it out through the phone's share sheet, after which the app cannot follow it.
 *
 * - Pictures and videos go to the photo library (`@react-native-camera-roll/camera-roll`).
 * - Other files go to Downloads on Android (`react-native-file-access`'s `cpExternal`). iOS has no
 *   Downloads folder an app may write to: there the share sheet's "Save to Files" keeps them.
 * - Opening a kind the app cannot show hands it to whatever on the phone can
 *   (`@react-native-documents/viewer`: a viewer intent on Android, a preview on iOS).
 * - Sharing uses `react-native-share`, which sends the file itself. React Native's own `Share`
 *   sends only text on Android.
 *
 * Android 9 and older ask for the storage permission before writing to the library or Downloads;
 * 10 and later need none. iOS asks for photo-library access itself (`NSPhotoLibraryAddUsageDescription`).
 */
import { PermissionsAndroid, Platform } from 'react-native';
import Share from 'react-native-share';
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import { FileSystem } from 'react-native-file-access';
import { viewDocument } from '@react-native-documents/viewer';
import type { Attachment } from '@chat/core';

/** Where a saved attachment went, or why it did not: the phone refused, or the person cancelled. */
export type SaveOutcome = 'photos' | 'downloads' | 'share-sheet' | 'refused' | 'cancelled';

const path = (uri: string) => (uri.startsWith('file://') ? decodeURI(uri.slice('file://'.length)) : uri);
const fileName = (a: Attachment) => a.name ?? path(a.uri ?? '').split('/').pop() ?? 'file';

/** Android 9 and older need the storage permission to add to the library or Downloads. */
async function mayWriteStorage(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 29) return true;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

/** A refusal by the phone (no permission), as opposed to a failure. */
const refusedByPhone = (err: unknown) => /denied|permission|not authori[sz]ed|access/i.test(String((err as Error)?.message ?? err));

/** Save an attachment that is on this phone into the phone's own library, or Downloads. */
export async function saveToPhone(a: Attachment): Promise<SaveOutcome> {
  if (!a.uri) throw new Error('This is not on this phone yet.');
  try {
    if (a.type === 'image' || a.type === 'video') {
      if (!(await mayWriteStorage())) return 'refused';
      await CameraRoll.saveAsset(a.uri, { type: a.type === 'video' ? 'video' : 'photo' });
      return 'photos';
    }
    if (Platform.OS === 'android') {
      if (!(await mayWriteStorage())) return 'refused';
      await FileSystem.cpExternal(path(a.uri), fileName(a), 'downloads');
      return 'downloads';
    }
    return (await shareOut(a)) ? 'share-sheet' : 'cancelled';
  } catch (err) {
    if (refusedByPhone(err)) return 'refused';
    throw err;
  }
}

/** Send an attachment on through the phone's share sheet. False when the person dismissed it. */
export async function shareOut(a: Attachment): Promise<boolean> {
  if (!a.uri) throw new Error('This is not on this phone yet.');
  const result = await Share.open({
    url: a.uri,
    filename: fileName(a),
    ...(a.mimeType ? { type: a.mimeType } : {}),
    failOnCancel: false,
  });
  return !result.dismissedAction;
}

/**
 * Open an attachment in another app on the phone (story 21, path B). False when nothing on the phone
 * can open it: the caller says so plainly rather than showing a broken frame.
 */
export async function openWith(a: Attachment): Promise<boolean> {
  if (!a.uri) throw new Error('This is not on this phone yet.');
  try {
    await viewDocument({ uri: a.uri, grantPermissions: 'read', headerTitle: fileName(a), ...(a.mimeType ? { mimeType: a.mimeType } : {}) });
    return true;
  } catch (err) {
    if (/no activity|ActivityNotFound|no app|cannot open|unable to open/i.test(String((err as Error)?.message ?? err))) return false;
    throw err;
  }
}
