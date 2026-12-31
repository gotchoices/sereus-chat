/**
 * Forget the person in this browser (web story 01, path E): stop the node, close its stores and
 * delete every database this app made here (Sereus's, chat's slots, the file copies). The browser
 * then opens as a first visit. It does not tell the person's other machines: removing this browser
 * from them is done from one of them.
 */
import { edge } from './chat-host';
import { closeStores, DB_PREFIX } from './storage';

const FILES_DB = 'chat-files';

export async function forgetHere(): Promise<void> {
  await edge.stop().catch(() => {});
  await closeStores();
  const names = (await indexedDB.databases()).map(d => d.name ?? '').filter(n => n.startsWith(DB_PREFIX) || n === FILES_DB);
  await Promise.all(names.map(name => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Deleting ${name} failed`));
    // Another tab of this site still has it open: it goes once that tab closes.
    request.onblocked = () => resolve();
  })));
  sessionStorage.clear();
}
