/**
 * private-store.ts — chat's PRIVATE data: the `chatprivate` extension, tables a party keeps for
 * itself on its control network, so they reach only this party's own machines (never a strand:
 * no other member ever holds a copy or sees it change). sereus `docs/cadre/extensions.md`.
 *
 * Until 2026-12 these tables lived in a schema of chat's own inside the control database
 * (`private_org_sereus_chat`, written with `ControlDatabase.execWrite`). An extension is the
 * sanctioned home now, and its write queue says when a change has left this device
 * ({@link PrivateStore.saving}), which `execWrite` never did. The old tables are copied in once,
 * by the first machine that opens the extension (`Meta.copied`).
 *
 * NICKNAMES (story 30): the user's own name for a member of a strand, keyed by strand and member,
 * so it holds however members are identified. The app never decides that two members are the
 * same person: giving the same name in two strands is the user's own filing.
 *
 * STRAND NOTES: the user's own note on a strand (what it is for, who they invited), so a strand
 * nobody has joined yet is not a row of identical "Waiting for someone to join".
 *
 * READ MARKS (story 10): how far the user has read each strand, the same on all their devices and
 * seen by nobody else. One row per strand and device, written only by that device (so two devices
 * never conflict); the row set most recently is where the user has got to, so "mark unread" on
 * one device holds on the others. `Position` is the Timestamp of the newest message read.
 *
 * Installing the extension is the party's consent and needs an owner key: a device without one
 * reads and writes once an owner device has installed it. While the party's other machines are
 * all unreachable, the first install or open is refused (`alone`): the store throws, and callers
 * treat it as "not readable now".
 */
import { EXTENSION_SCHEMA_VERSION_TAG, type CadreNode, type ExtensionDefinition, type ExtensionHandle } from '@serfab/cadre-core';
import type { NodeHost } from './host.js';

/** The schema chat used before the extension, still on every control database it was applied to. */
const OLD_SCHEMA = 'private_org_sereus_chat';
export const PRIVATE_EXTENSION_ID = 'chatprivate';

export const PRIVATE_EXTENSION: ExtensionDefinition = {
  id: PRIVATE_EXTENSION_ID,
  schemaVersion: 1,
  schema: `declare schema ${PRIVATE_EXTENSION_ID} {
  table Nickname (
    StrandId text not null,
    MemberId text not null,
    Name text not null check (length(Name) between 1 and 100),
    primary key (StrandId, MemberId)
  ) with tags ("${EXTENSION_SCHEMA_VERSION_TAG}" = 1);
  table StrandNote (
    StrandId text primary key,
    Text text not null check (length(Text) between 1 and 500),
    UpdatedAt text not null
  );
  table ReadMark (
    StrandId text not null,
    Device text not null,
    Position text not null,
    SetAt integer not null,
    primary key (StrandId, Device)
  );
  table Meta (
    Key text primary key,
    Value text not null
  );
}`,
};

const T = (table: string) => `${PRIVATE_EXTENSION_ID}.${table}`;
const key = (strandId: string, memberId: string) => `${strandId}\n${memberId}`;

export class PrivateStore {
  /** The open extension on the node it was opened on (a rebuilt node opens it again). */
  private opened: { node: CadreNode; handle: ExtensionHandle; unwatch: () => void } | null = null;
  private opening: Promise<ExtensionHandle> | null = null;
  private readonly savingListeners = new Set<() => void>();
  private lastSaving = false;

  constructor(private readonly node: NodeHost) {}

  /** The extension, opened (and installed the first time, by an owner device) on this node. */
  private async handle(): Promise<ExtensionHandle> {
    await this.node.ensureStarted();
    const node = this.node.node;
    if (!node) throw new Error('Cadre is not running.');
    if (this.opened?.node === node) return this.opened.handle;
    this.opening ??= (async () => {
      let handle: ExtensionHandle;
      try {
        handle = await node.openExtension(PRIVATE_EXTENSION);
      } catch (err) {
        if ((err as Error)?.name !== 'ExtensionNotInstalledError') throw err;
        handle = await node.installExtension(PRIVATE_EXTENSION);
      }
      this.opened?.unwatch();
      const unwatch = handle.offline.onQueueState(() => this.reportSaving());
      this.opened = { node, handle, unwatch };
      await this.copyOld(node, handle).catch((err: unknown) =>
        console.warn('[private-store] earlier names and notes not copied yet:', err instanceof Error ? err.message : err));
      return handle;
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  /**
   * Once per party: the names, notes and read marks kept in the control database before the
   * extension. Whichever machine opens first copies them and records it in `Meta`; a later one
   * finds the record and does nothing.
   */
  private async copyOld(node: CadreNode, handle: ExtensionHandle): Promise<void> {
    const db = handle.database;
    for await (const _row of db.eval(`select Value from ${T('Meta')} where Key = 'copied'`)) return;
    const control = node.getControlDatabase()?.getDatabase();
    let copied = 0;
    if (control) {
      const copy = async (select: string, insert: string, cols: string[]) => {
        try {
          for await (const r of control.eval(select)) {
            await db.exec(insert, cols.map((c) => r[c] as string | number));
            copied++;
          }
        } catch { /* the old table was never applied on this party */ }
      };
      await copy(`select StrandId, MemberId, Name from ${OLD_SCHEMA}.Nickname`,
        `insert or ignore into ${T('Nickname')} (StrandId, MemberId, Name) values (?, ?, ?)`, ['StrandId', 'MemberId', 'Name']);
      await copy(`select StrandId, Text, UpdatedAt from ${OLD_SCHEMA}.StrandNote`,
        `insert or ignore into ${T('StrandNote')} (StrandId, Text, UpdatedAt) values (?, ?, ?)`, ['StrandId', 'Text', 'UpdatedAt']);
      await copy(`select StrandId, Device, Position, SetAt from ${OLD_SCHEMA}.ReadMark`,
        `insert or ignore into ${T('ReadMark')} (StrandId, Device, Position, SetAt) values (?, ?, ?, ?)`, ['StrandId', 'Device', 'Position', 'SetAt']);
    }
    await db.exec(`insert or replace into ${T('Meta')} (Key, Value) values ('copied', ?)`, [new Date().toISOString()]);
    console.info(`[private-store] ${copied} earlier row(s) copied into the ${PRIVATE_EXTENSION_ID} extension`);
  }

  /**
   * Changes made here (names, notes, read marks) that have not yet reached the user's other
   * machines: the extension's write queue holds them until they do.
   */
  saving(): boolean {
    return (this.opened?.handle.offline.queueState().depth ?? 0) > 0;
  }

  /** Told when {@link saving} changes. */
  onSaving(listener: () => void): () => void {
    this.savingListeners.add(listener);
    return () => { this.savingListeners.delete(listener); };
  }

  private reportSaving(): void {
    const now = this.saving();
    if (now === this.lastSaving) return;
    this.lastSaving = now;
    for (const l of this.savingListeners) l();
  }

  /** Every nickname: `strandId\nmemberId` → name. */
  async nicknames(): Promise<Map<string, string>> {
    const db = (await this.handle()).database;
    const out = new Map<string, string>();
    for await (const r of db.eval(`select StrandId, MemberId, Name from ${T('Nickname')}`)) {
      out.set(key(r.StrandId as string, r.MemberId as string), r.Name as string);
    }
    return out;
  }

  /** This strand's nicknames: memberId → name. */
  async strandNicknames(strandId: string): Promise<Map<string, string>> {
    const all = await this.nicknames();
    const prefix = key(strandId, '');
    return new Map([...all].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  }

  /** The distinct names in use, for choosing one again. */
  async names(): Promise<string[]> {
    return [...new Set((await this.nicknames()).values())].sort((a, b) => a.localeCompare(b));
  }

  /** How many members carry this name. */
  async nicknameUses(name: string): Promise<number> {
    let n = 0;
    for (const v of (await this.nicknames()).values()) if (v === name) n++;
    return n;
  }

  /**
   * Give a member a name, or (`null`) remove it. `everywhere`: the member's CURRENT name is
   * changed (or removed) on every member that carries it, not only this one (story 30).
   */
  async setNickname(strandId: string, memberId: string, name: string | null, everywhere = false): Promise<void> {
    const db = (await this.handle()).database;
    const trimmed = name?.trim() ?? '';
    const previous = everywhere ? (await this.nicknames()).get(key(strandId, memberId)) : undefined;
    if (previous !== undefined) {
      await db.exec(trimmed
        ? `update ${T('Nickname')} set Name = ? where Name = ?`
        : `delete from ${T('Nickname')} where Name = ?`,
        trimmed ? [trimmed, previous] : [previous]);
      return;
    }
    if (trimmed) {
      await db.exec(`insert or replace into ${T('Nickname')} (StrandId, MemberId, Name) values (?, ?, ?)`, [strandId, memberId, trimmed]);
    } else {
      await db.exec(`delete from ${T('Nickname')} where StrandId = ? and MemberId = ?`, [strandId, memberId]);
    }
  }

  /** Every strand note: strandId → text. */
  async notes(): Promise<Map<string, string>> {
    const db = (await this.handle()).database;
    const out = new Map<string, string>();
    for await (const r of db.eval(`select StrandId, Text from ${T('StrandNote')}`)) {
      out.set(r.StrandId as string, r.Text as string);
    }
    return out;
  }

  /** Set a strand's note, or (`null` or blank) remove it. */
  async setNote(strandId: string, text: string | null): Promise<void> {
    const db = (await this.handle()).database;
    const trimmed = text?.trim() ?? '';
    if (trimmed) {
      await db.exec(`insert or replace into ${T('StrandNote')} (StrandId, Text, UpdatedAt) values (?, ?, ?)`,
        [strandId, trimmed.slice(0, 500), new Date().toISOString()]);
    } else {
      await db.exec(`delete from ${T('StrandNote')} where StrandId = ?`, [strandId]);
    }
  }

  /** Where the user has read to, per strand: the mark set most recently by any of their devices. */
  async readMarks(): Promise<Map<string, ReadMark>> {
    const db = (await this.handle()).database;
    const out = new Map<string, ReadMark>();
    for await (const r of db.eval(`select StrandId, Position, SetAt from ${T('ReadMark')}`)) {
      const mark = { position: r.Position as string, setAt: Number(r.SetAt) };
      const prior = out.get(r.StrandId as string);
      if (!prior || mark.setAt > prior.setAt) out.set(r.StrandId as string, mark);
    }
    return out;
  }

  /** This device's mark for a strand (`device`: its peer id). */
  async setReadMark(strandId: string, device: string, mark: ReadMark): Promise<void> {
    const db = (await this.handle()).database;
    await db.exec(`insert or replace into ${T('ReadMark')} (StrandId, Device, Position, SetAt) values (?, ?, ?, ?)`,
      [strandId, device, mark.position, mark.setAt]);
  }
}

/** How far a strand has been read: the newest message's Timestamp, and when that was set. */
export interface ReadMark {
  position: string;
  setAt: number;
}
