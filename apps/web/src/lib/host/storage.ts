/**
 * The browser's storage for the Sereus node: one IndexedDB database for each of Sereus's storage
 * scopes, opened on first use. From Score's web app (via Health's, after the reference app's); the
 * reasons are in Sereus's docs/platforms/browser.md, "Storage".
 *
 * Every database is `chat-<key>`, so other Sereus apps on sereus.org can't open them. Renaming one
 * loses the data in every browser.
 */
import { indexedDbNodeStorage, openOptimysticWebDb, type OptimysticWebDBHandle } from '@optimystic/db-p2p-storage-web';
import type { IKVStore, OpenNodeStorage } from '@optimystic/db-p2p';

/** Database-name prefix; one database per scope key. */
export const DB_PREFIX = 'chat-';

/**
 * The key of the database holding this browser's node-local records: its identity and owner key, the
 * saved start, and the app's own records (`node-local.ts`). Not a cadre-core scope — it is read before
 * the party is known, since it is what names the party. No scope key can be `node-local`: the
 * control scope begins `control-` and a strand id is random.
 */
export const NODE_LOCAL_KEY = 'node-local';

const handles = new Map<string, OptimysticWebDBHandle>();
const storages = new Map<string, OpenNodeStorage>();
/** Opens in flight, so two first uses of one key (a strand's read and its write) share one open. */
const opening = new Map<string, Promise<OptimysticWebDBHandle>>();

/** The open handle for `key`, opening its database on first use. */
export async function openHandle(key: string): Promise<OptimysticWebDBHandle> {
  const open = handles.get(key);
  if (open) return open;
  const inFlight = opening.get(key);
  if (inFlight) return inFlight;
  const pending = openOptimysticWebDb(DB_PREFIX + key);
  opening.set(key, pending);
  try {
    const handle = await pending;
    handles.set(key, handle);
    return handle;
  } finally {
    opening.delete(key);
  }
}

/** All of `key`'s node storage over its handle: `EdgeNodeStorage.nodeStorage`. */
export async function openNodeStorage(key: string): Promise<OpenNodeStorage> {
  const handle = await openHandle(key);
  let storage = storages.get(key);
  if (!storage) {
    // Synchronous after the await, so two first uses of one key cannot both open a set of stores.
    storage = indexedDbNodeStorage(handle);
    storages.set(key, storage);
  }
  return storage;
}

/** A strand's offline journal: that scope's own `kv` (`EdgeNodeStorage.offlineJournal`). */
export async function openJournal(key: string): Promise<IKVStore> {
  return (await openNodeStorage(key)).kv;
}

/**
 * Close every handle and drop the caches: `EdgeNodeStorage.close`. Each scope's stores commit what
 * they hold before its handle closes. The node-local database closes too; the next read reopens it.
 */
export async function closeStores(): Promise<void> {
  await Promise.allSettled([...opening.values()]);
  const open = [...handles.values()];
  handles.clear();
  const stores = [...storages.values()];
  storages.clear();
  for (const storage of stores) await closeLogged(storage);
  for (const handle of open) handle.close();
}

async function closeLogged(closable: { close?(): Promise<void> }): Promise<void> {
  try {
    await closable.close?.();
  } catch (err) {
    console.warn('[chat] closing a node storage failed:', err);
  }
}

/**
 * Another tab of this site holds the database open, so the browser will delete it only once that tab
 * closes. Thrown instead of waiting, which could be for as long as the other tab runs.
 */
export class StoreDeleteBlockedError extends Error {
  constructor(readonly key: string) {
    super(`The database ${DB_PREFIX + key} is open in another tab of this site; it is deleted once that tab closes`);
    this.name = 'StoreDeleteBlockedError';
  }
}

const blockedDeletes = new Set<string>();

/** Delete `key`'s database, closing this page's stores and handle on it first: `EdgeNodeStorage.destroyScope`. */
export async function deleteStore(key: string): Promise<void> {
  if (blockedDeletes.has(key)) throw new StoreDeleteBlockedError(key);
  const inFlight = opening.get(key);
  if (inFlight) await inFlight.catch(() => undefined);
  const storage = storages.get(key);
  storages.delete(key);
  if (storage) await closeLogged(storage);
  handles.get(key)?.close();
  handles.delete(key);
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_PREFIX + key);
    request.onsuccess = () => {
      blockedDeletes.delete(key);
      resolve();
    };
    request.onerror = () => {
      blockedDeletes.delete(key);
      reject(request.error ?? new Error(`Deleting the database ${DB_PREFIX + key} failed`));
    };
    request.onblocked = () => {
      blockedDeletes.add(key);
      reject(new StoreDeleteBlockedError(key));
    };
  });
}
