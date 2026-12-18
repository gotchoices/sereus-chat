/**
 * voice.ts — voice messages on the phone (stories 20 B, 21 F), over `react-native-nitro-sound`.
 *
 * - Recording: AAC in an MPEG-4 file (`.m4a`), a new file in the cache each time (the library's
 *   default path is one file, reused). The microphone is asked for only when the person first
 *   holds to record; a refusal is the phone's decision, reported as such by the caller.
 * - Playing: one recording at a time, from anywhere in the app. Bubbles subscribe to the shared
 *   state, so a message keeps playing while the person scrolls or does something else, and its
 *   bubble shows where it is.
 *
 * The library has one native object for recording and playing, so starting a recording stops
 * whatever is playing.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import Sound, { AudioEncoderAndroidType, AudioSourceAndroidType, OutputFormatAndroidType } from 'react-native-nitro-sound';
import { Dirs, FileSystem } from 'react-native-file-access';

/** A finished recording, ready to attach. */
export type Recording = { uri: string; durationMs: number; byteSize: number; name: string };

/** What is playing, for the bubbles: one recording at a time. */
export type PlayState = { uri: string | null; playing: boolean; positionMs: number; durationMs: number };

const IDLE: PlayState = { uri: null, playing: false, positionMs: 0, durationMs: 0 };
let state: PlayState = IDLE;
const listeners = new Set<(s: PlayState) => void>();
const publish = (next: PlayState) => { state = next; for (const fn of listeners) fn(state); };
const path = (uri: string) => (uri.startsWith('file://') ? decodeURI(uri.slice('file://'.length)) : uri);
const asFileUri = (p: string) => (p.startsWith('file://') ? p : `file://${p}`);

// ── recording ────────────────────────────────────────────────────────────────────────────────

/** Whether the phone lets the app use the microphone. Android asks at runtime; iOS asks itself on first use. */
export async function mayRecord(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  return answer === PermissionsAndroid.RESULTS.GRANTED;
}

let recording: { file: string; startedAt: number } | null = null;

/** Start recording; `onTick` gets the elapsed time. Stops anything playing. */
export async function startRecording(onTick: (ms: number) => void): Promise<void> {
  if (recording) return;
  await stopPlaying();
  const file = `${Dirs.CacheDir}/voice-${Date.now()}.m4a`;
  Sound.addRecordBackListener(e => onTick(e.currentPosition));
  await Sound.startRecorder(file, {
    AudioSourceAndroid: AudioSourceAndroidType.MIC,
    OutputFormatAndroid: OutputFormatAndroidType.MPEG_4,
    AudioEncoderAndroid: AudioEncoderAndroidType.AAC,
    AVFormatIDKeyIOS: 'aac',
    AudioChannels: 1,
  });
  recording = { file, startedAt: Date.now() };
}

/** Stop recording and return it, or null when nothing was being recorded. */
export async function stopRecording(): Promise<Recording | null> {
  const r = recording;
  if (!r) return null;
  recording = null;
  Sound.removeRecordBackListener();
  const out = await Sound.stopRecorder();
  const file = path(out || r.file);
  const byteSize = (await FileSystem.stat(file)).size;
  return { uri: asFileUri(file), durationMs: Date.now() - r.startedAt, byteSize, name: `Voice message ${new Date(r.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.m4a` };
}

/** Stop recording and throw it away: it is never sent and never seen (story 20 B). */
export async function discardRecording(): Promise<void> {
  const r = await stopRecording().catch(() => null);
  if (r) await FileSystem.unlink(path(r.uri)).catch(() => {});
}

// ── playing ──────────────────────────────────────────────────────────────────────────────────

/** Follow what is playing; returns the unsubscribe. */
export function onPlayState(fn: (s: PlayState) => void): () => void {
  listeners.add(fn);
  fn(state);
  return () => { listeners.delete(fn); };
}

/** Play `uri` from the start, or pause / resume it when it is the one already loaded. */
export async function togglePlay(uri: string): Promise<void> {
  if (state.uri === uri) {
    if (state.playing) { await Sound.pausePlayer(); publish({ ...state, playing: false }); }
    else { await Sound.resumePlayer(); publish({ ...state, playing: true }); }
    return;
  }
  await stopPlaying();
  Sound.addPlayBackListener(e => {
    if (state.uri === uri) publish({ ...state, positionMs: e.currentPosition, durationMs: e.duration || state.durationMs });
  });
  Sound.addPlaybackEndListener(e => {
    console.info(`[voice] ended at ${e.currentPosition} of ${e.duration} ms`);
    if (state.uri !== uri) return;
    Sound.removePlayBackListener();
    Sound.removePlaybackEndListener();
    void Sound.stopPlayer().catch(() => {});
    publish(IDLE);
  });
  publish({ uri, playing: true, positionMs: 0, durationMs: 0 });
  // A plain path: the library's documented form for a local file.
  try {
    await Sound.startPlayer(path(uri));
    console.info('[voice] playing');
  } catch (err) {
    console.warn('[voice] could not play:', String((err as Error)?.message ?? err));
    if (state.uri === uri) publish(IDLE);
    throw err;
  }
}

/** Move within the recording that is loaded (story 21 F: "move around inside it"). */
export async function seekTo(uri: string, ms: number): Promise<void> {
  if (state.uri !== uri) return;
  await Sound.seekToPlayer(ms);
  publish({ ...state, positionMs: ms });
}

/** Stop whatever is playing. */
export async function stopPlaying(): Promise<void> {
  if (!state.uri) return;
  Sound.removePlayBackListener();
  Sound.removePlaybackEndListener();
  await Sound.stopPlayer().catch(() => {});
  publish(IDLE);
}
