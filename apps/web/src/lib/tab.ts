/**
 * Two tabs would run two Sereus nodes on one set of data, so only the tab that holds this lock starts
 * one. Another tab can ask for it: the holder stops its node and lets go (web story 03). From Score.
 */
const LOCK = 'chat-node';
const TAKE_OVER = 'chat-take-over';
const GIVE_UP_MS = 10_000;

/** True if this tab may start. `onAsked` must stop the node; this tab must then not start another. */
export function claimTab(onAsked: () => Promise<void>): Promise<boolean> {
  const takingOver = sessionStorage.getItem(TAKE_OVER) !== null;
  sessionStorage.removeItem(TAKE_OVER);
  const channel = new BroadcastChannel(LOCK);
  return new Promise((resolve, reject) => {
    const hold = (lock: Lock | null): Promise<void> | void => {
      if (!lock) { resolve(false); return; }
      resolve(true);
      return new Promise(release => {
        channel.onmessage = () => { void onAsked().finally(release); };
      });
    };
    if (!takingOver) { navigator.locks.request(LOCK, { ifAvailable: true }, hold).catch(reject); return; }
    channel.postMessage('take-over');
    navigator.locks.request(LOCK, { signal: AbortSignal.timeout(GIVE_UP_MS) }, hold)
      .catch(() => navigator.locks.request(LOCK, { steal: true }, hold)).catch(reject);
  });
}

/** Reloads this tab as the one that runs Sereus Chat. */
export function takeOver(): void {
  sessionStorage.setItem(TAKE_OVER, '1');
  location.reload();
}

export const canRun = (): boolean =>
  typeof indexedDB !== 'undefined' && !!navigator.locks && typeof BroadcastChannel !== 'undefined' && !!globalThis.crypto?.subtle
  && typeof AbortSignal.timeout === 'function' && typeof WebSocket !== 'undefined';

/** Browsers built into other apps often keep nothing once they are closed. */
export const insideAnotherApp = (): boolean => /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|; wv\)/.test(navigator.userAgent);
