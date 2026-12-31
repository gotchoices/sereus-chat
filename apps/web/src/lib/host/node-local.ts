/**
 * What this browser keeps outside any strand, all in one IndexedDB database: Sereus's keys, its
 * records and saved start, and chat's own slots. Clearing the site's data therefore removes them
 * together, and the browser starts again as a newcomer (web story 03). From Score's web app.
 */
import { DEFAULT_IDENTITY_KEY_ID, DEFAULT_OWNER_KEY_ID, KeyStoreAccessError, type KeyId, type KeyStore } from '@serfab/cadre-core';
import type { NodeLocalKv } from '@serfab/cadre-core/edge-node';
import type { DurableSlot, SlotName } from '@chat/core/sereus';
import { supportsStrictDurability, transactionDurability } from '@optimystic/db-p2p-storage-web';
import { NODE_LOCAL_KEY, openHandle } from './storage';

const open = () => openHandle(NODE_LOCAL_KEY);

/** `kv` keys. A persistence contract: renaming one orphans every browser's record. */
const IDENTITY_KEY = 'peer-private-key';
const OWNER_KEY = 'owner-private-key';
const KEY_STORE_PREFIX = 'keystore.';
/** Chat's slots. They contain a `/`, which none of Sereus's keys do. */
const slotKey = (name: SlotName, key?: string) => (key === undefined ? `slot/${name}` : `slot/${name}/${encodeURIComponent(key)}`);

function keyStoreKey(keyId: KeyId): string {
  if (keyId === DEFAULT_IDENTITY_KEY_ID) return IDENTITY_KEY;
  if (keyId === DEFAULT_OWNER_KEY_ID) return OWNER_KEY;
  return KEY_STORE_PREFIX + keyId;
}

function keyIdOf(key: string): KeyId | undefined {
  if (key === IDENTITY_KEY) return DEFAULT_IDENTITY_KEY_ID;
  if (key === OWNER_KEY) return DEFAULT_OWNER_KEY_ID;
  return key.startsWith(KEY_STORE_PREFIX) ? key.slice(KEY_STORE_PREFIX.length) : undefined;
}

/** Strict where the browser honours it: a key may found a party, and losing it orphans the party. */
const durability = () => transactionDurability(supportsStrictDurability());

/**
 * The edge node's key store. A value that is not bytes is a `KeyStoreAccessError`, never an empty slot,
 * which the identity loader or owner genesis would fill with a new key. Keys are plaintext in
 * origin-scoped IndexedDB, readable by any script on the origin (web stories, index: Open).
 */
export function browserKeyStore(): KeyStore {
  const write = async (key: string, value: Uint8Array | undefined): Promise<void> => {
    const tx = (await open()).transaction('kv', 'readwrite', { durability: durability() });
    await Promise.all([value === undefined ? tx.store.delete(key) : tx.store.put(value, key), tx.done]);
  };
  return {
    async get(keyId) {
      const key = keyStoreKey(keyId);
      const stored = await (await open()).get('kv', key);
      if (stored === undefined || stored instanceof Uint8Array) return stored;
      throw new KeyStoreAccessError(keyId, `The node-local key ${key} holds text, not key bytes`);
    },
    set: (keyId, keyMaterial) => write(keyStoreKey(keyId), keyMaterial),
    delete: (keyId) => write(keyStoreKey(keyId), undefined),
    async list() {
      const keys = await (await open()).getAllKeys('kv');
      return keys.map((k) => keyIdOf(String(k))).filter((id): id is KeyId => id !== undefined);
    },
  };
}

/**
 * The edge node's node-local store. A non-text value reads as absent, so the loader behind it
 * cold-starts rather than failing on a corrupt record. Each `put` is its own committed transaction.
 */
export function browserNodeLocalKv(): NodeLocalKv {
  return {
    async get(key) {
      const raw = await (await open()).get('kv', key);
      return typeof raw === 'string' ? raw : undefined;
    },
    async set(key, value) {
      await (await open()).put('kv', value, key);
    },
    async delete(key) {
      await (await open()).delete('kv', key);
    },
    flush: () => Promise.resolve(),
  };
}

/** One of chat's slots (`ChatHost.slot`). A read failure rejects, as a slot must. */
export function browserSlot(name: SlotName, key?: string): DurableSlot {
  const id = slotKey(name, key);
  return {
    async load() {
      const text = await (await open()).get('kv', id);
      return typeof text === 'string' ? text : undefined;
    },
    async save(text: string) {
      await (await open()).put('kv', text, id);
    },
  };
}
