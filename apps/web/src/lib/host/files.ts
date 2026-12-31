/**
 * `FileAccess` in the browser (docs/blobs.md): a file the person picked, dropped or pasted is read in
 * pieces from the `File` itself, held here under a `picked:` URI for this page's life; a blob's copy
 * is kept in IndexedDB (`chat-files`), under a `stored:` URI named by its ref, so the same blob is one
 * copy. Copies are re-fetchable from the strand, as the phone's cache copies are. IndexedDB rather
 * than the origin private file system, whose writable files are missing in older Safari; and as
 * bytes (an `ArrayBuffer`) rather than a `Blob`, which WebKit refuses to store ("Error preparing
 * Blob/File data to be stored in object store", seen 2026-12-31).
 *
 * Screens show a file through `objectUrl`, which the browser can display or download.
 */
import type { FileAccess } from '@chat/core/sereus';

const PICKED = 'picked:';
const STORED = 'stored:';
const DB = 'chat-files';
const STORE = 'files';

const picked = new Map<string, File>();

/** A URI for a file the person picked, dropped or pasted, for the core to read (`attachments[].uri`). */
export function pickedUri(file: File): string {
  const uri = `${PICKED}${crypto.randomUUID()}`;
  picked.set(uri, file);
  return uri;
}

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error ?? new Error(`Opening ${DB} failed`)); };
  });
  return opening;
}

function request<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(handle => new Promise<T>((resolve, reject) => {
    const tx = handle.transaction(STORE, mode);
    const r = act(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(r.result);
    tx.onerror = () => reject(tx.error ?? r.error ?? new Error(`${DB}: a ${mode} failed`));
  }));
}

/** The file behind a URI: a picked one, or a stored copy. Undefined when there is none. */
async function blobOf(uri: string): Promise<Blob | undefined> {
  if (uri.startsWith(PICKED)) return picked.get(uri);
  if (uri.startsWith(STORED)) {
    const bytes = (await request('readonly', store => store.get(uri))) as ArrayBuffer | undefined;
    return bytes === undefined ? undefined : new Blob([bytes]);
  }
  return undefined;
}

async function required(uri: string): Promise<Blob> {
  const blob = await blobOf(uri);
  if (!blob) throw new Error(`No file at ${uri}`);
  return blob;
}

export const browserFiles: FileAccess = {
  async size(uri) {
    return (await required(uri)).size;
  },
  async *read(uri, pieceSize) {
    const blob = await required(uri);
    for (let at = 0; at < blob.size; at += pieceSize) {
      yield new Uint8Array(await blob.slice(at, at + pieceSize).arrayBuffer());
    }
  },
  cachePath(ref, name) {
    const id = ref.replace(/[^A-Za-z0-9]+/g, '-');
    const ext = name && /\.[A-Za-z0-9]{1,10}$/.test(name) ? name.slice(name.lastIndexOf('.')) : '';
    return `${STORED}${id}${ext}`;
  },
  async exists(uri) {
    return (await blobOf(uri)) !== undefined;
  },
  async copy(from, to) {
    const bytes = await (await required(from)).arrayBuffer();
    await request('readwrite', store => store.put(bytes, to));
  },
  // One put of the whole file, so a reader never sees half of it.
  async write(uri, pieces) {
    const parts: Uint8Array[] = [];
    for await (const piece of pieces) parts.push(piece);
    const bytes = await new Blob(parts as BlobPart[]).arrayBuffer();
    await request('readwrite', store => store.put(bytes, uri));
  },
};

const urls = new Map<string, string>();
/** An address the page can show or download a file from; null when there is no such file. */
export async function objectUrl(uri: string): Promise<string | null> {
  const known = urls.get(uri);
  if (known) return known;
  const blob = await blobOf(uri);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urls.set(uri, url);
  return url;
}
