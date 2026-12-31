/**
 * The Sereus `ChatModel`: chat over a party's cadre node — strands are Sereus strands,
 * their data a Quereus database replicated by Optimystic. Semantics:
 * design/specs/domain/ops.md; the mapping to sereus: design/specs/domain/interfaces.md.
 *
 * `createSereusModel(host)` takes the app's running node and its storage slots
 * (`./host.ts`) and returns the model plus `boot`, the start-up sequence the app runs
 * once its data is known to be usable.
 */
import { FormationRejectedError, StrandSeatUnobtainableError, type StrandInstance, type StrandSeatUnobtainableReason } from '@serfab/cadre-core';
import { createCadreClient } from '@serfab/cadre-client/sereus';
import { buildInviteUrl, CHAT_NOTICE, CHAT_SAPP_ID } from '../protocol/index.js';
import type {
  Attachment, ChatModel, Delivery, DriveFile, DriveFolder, DriveListing, Invitation, InvitationPreview, Member, Message, Prefs, Reaction,
  SearchBatch, StorageUsage, StrandState, StrandSummary, StrandWork, Visibility,
} from '../model/index.js';
import { fail, INVITATION_VALIDITY, ok, pageMessages } from '../model/index.js';
import { appOutdatedOf, attempt, ChatFailure, explainJoinFailure, isTransientWriteFailure, withTimeout } from './errors.js';
import type { ChatHost } from './host.js';
import { LocalRecords, OutgoingInvitations, StrandPrefsStore, SummaryCache } from './local-state.js';
import {
  addReaction, countUnread, insertAttachments, insertMessage, newestFromOthers, newId, readForm, timeOf, queryAttachments, queryMembers, queryMessages,
  queryReactions, removeMessage, removeReaction, storedJustBefore, updateMessage, type AttachmentRow,
} from './operations.js';
import { ensureBenchHandler } from './bench.js';
import { StrandDrive, DriveError, type DriveDb, type DriveFile as DriveFileRow, type DriveFolder as DriveFolderRow } from '@chat/strand-drive';
import { DRIVE_PREFIX } from '../protocol/sapp.js';
import { StrandFiles } from './strand-files.js';
import { createChatStrand, foundChatStrandInBackground } from './sapp-strands.js';
import { StrandRuntime } from './strands.js';
import { DeliveryTracker, type WriteTarget } from './delivery.js';
import { PrivateStore, type ReadMark } from './private-store.js';

/** How long a search waits for the strands to attach after a start before looking (`search.run`). */
const SEARCH_SETTLE_MS = 15_000;
/** How long the strand list waits on one strand's preview or member read before using its cached row. */
const LIST_READ_MS = 3000;
/** How long to wait on a one-off control-network write before failing fast. */
const CONTROL_OP_TIMEOUT_MS = 15_000;
/** How long an invitation stays good when the caller does not say: story 02's private-strand default. */
const INVITE_EXPIRY_MS = INVITATION_VALIDITY.week;
/** How long a join keeps asking while the inviter's new conversation is still starting. */
const JOIN_STARTING_PATIENCE_MS = 60_000;
const JOIN_STARTING_RETRY_MS = 3000;
/** No seat yet, but the membership loop keeps working: another party's step can still seat us. */
const SEAT_STILL_POSSIBLE: ReadonlySet<StrandSeatUnobtainableReason> = new Set<StrandSeatUnobtainableReason>([
  'not-admitted', 'needs-another-party', 'party-key-unreadable',
]);

/** Node events after which a strand's database may have appeared or been replaced. */
/** How long the busy signal leads the work it announces: a frame or two for the screen to draw it. */
const BUSY_PAINT_MS = 150;
/** A rotation visit holds a sleeping strand up this long before reading it… */
const VISIT_WINDOW_MS = 15_000;
/** …gives its read this long… */
const VISIT_READ_MS = 10_000;
/** …and a strand that keeps turning up nothing is visited at least this often. */
const VISIT_MAX_EVERY_MS = 30 * 60 * 1000;
const STRAND_UP_EVENTS = ['strand:started', 'strand:writable', 'strand:waking'] as const;
/** Node events after which a strand's database is gone. */
const STRAND_DOWN_EVENTS = ['strand:hibernating', 'strand:stopped'] as const;

export interface SereusModel {
  model: ChatModel;
  /**
   * The start-up sequence: watch for offered strands, start the node, re-attach
   * remembered joins (see `StrandRuntime.boot`). Run once the app knows its data is
   * usable; also what `strands.retryBoot` runs.
   */
  boot(): Promise<void>;
  /**
   * Resolves when work started in the background has settled (with `backgroundFounding`, a
   * new conversation still starting), and every file put here is held by another member too.
   * A short-lived host awaits it, bounded, before stopping.
   */
  settle(): Promise<void>;
}

/**
 * Retry a strand write that failed only because this node has just restarted. Sereus
 * 1.9: a node that restarts while every other member is offline remembers them, so its
 * first writes can fail for a few seconds (`Failed to get super-majority`). Such a
 * failure committed nothing, so retrying cannot duplicate the message.
 */
async function retryAfterRestart<T>(write: () => Promise<T>, perf: (...a: unknown[]) => void): Promise<T> {
  const attempts = 5;
  for (let i = 1; ; i++) {
    try {
      return await write();
    } catch (e) {
      const transient = isTransientWriteFailure(e);
      perf('write attempt', i, 'failed:', e instanceof Error ? e.message : String(e));
      if (!transient || i >= attempts) throw e;
      await new Promise<void>(r => setTimeout(r, 3000));
    }
  }
}

/**
 * An attachment as the app sees it. `held` is this device's viewable copy, if it has one: held
 * means `local`, not yet means `fetching` (never absent). A row without a file (sent by a device
 * that keeps no files) has nothing to fetch.
 */
function toAttachment(a: AttachmentRow, held?: string | null): Attachment {
  const common = {
    id: a.Id, messageId: a.MessageId, type: a.Type as Attachment['type'],
    mimeType: a.MimeType, name: a.Name, byteSize: a.ByteSize ?? null, durationMs: a.DurationMs ?? null,
  };
  if (a.Blob) return { ...common, uri: held ?? null, blob: a.Blob, locality: held ? 'local' : 'fetching' };
  return { ...common, uri: null, locality: 'unreachable' };
}

/** The most an attachment may be by default (story 20: the user's own limit). */
const DEFAULT_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export function createSereusModel(host: ChatHost): SereusModel {
  const runtime = new StrandRuntime(host);
  const records = new LocalRecords(host);
  const privateStore = new PrivateStore(host.node);
  /**
   * The user's private names, or none if they cannot be read now: a name list always renders,
   * falling back to what members call themselves.
   */
  async function nicknamesOrNone(): Promise<Map<string, string>> {
    try { return await privateStore.nicknames(); } catch (err) {
      console.warn('[sereus-model] private names unavailable:', err instanceof Error ? err.message : err);
      return new Map();
    }
  }
  /** Told when a nickname or strand note changes here, so lists that show them re-read. */
  const privateListeners = new Set<() => void>();
  const onPrivate = (listener: () => void) => { privateListeners.add(listener); return () => { privateListeners.delete(listener); }; };
  /** The user's private strand notes, or none if they cannot be read now (lists still render). */
  async function notesOrNone(): Promise<Map<string, string>> {
    try { return await privateStore.notes(); } catch (err) {
      console.warn('[sereus-model] strand notes unavailable:', err instanceof Error ? err.message : err);
      return new Map();
    }
  }
  const nicknameIn = (all: Map<string, string>, strandId: string, memberId: string) => all.get(`${strandId}\n${memberId}`);

  // READ MARKS (story 10): this device's copy at once; the user's other devices' through the
  // private store, the newest setting winning. A mark is shared a few seconds after the last
  // move, so scrolling through a conversation is one control write, not one per message.
  const READ_SHARE_MS = 5_000;
  const pendingShares = new Map<string, ReturnType<typeof setTimeout>>();
  async function readMarksOrNone(): Promise<Map<string, ReadMark>> {
    try { return await withTimeout(privateStore.readMarks(), LIST_READ_MS, 'read marks'); } catch (err) {
      console.warn('[sereus-model] read marks from the other devices unavailable:', err instanceof Error ? err.message : err);
      return new Map();
    }
  }
  async function readMarkOf(strandId: string, shared?: Map<string, ReadMark>): Promise<ReadMark | null> {
    const local = await records.readMark(strandId);
    const other = (shared ?? await readMarksOrNone()).get(strandId) ?? null;
    if (!local || !other) return local ?? other;
    return other.setAt > local.setAt ? other : local;
  }
  async function setReadMark(strandId: string, mark: ReadMark, shareNow = false): Promise<void> {
    await records.saveReadMark(strandId, mark);
    const share = () => {
      pendingShares.delete(strandId);
      const me = runtime.peerId;
      if (!me) return;
      void privateStore.setReadMark(strandId, me, mark).catch(err =>
        console.warn('[sereus-model] read mark not shared:', err instanceof Error ? err.message : err));
    };
    const pending = pendingShares.get(strandId);
    if (pending) clearTimeout(pending);
    if (shareNow) share(); else pendingShares.set(strandId, setTimeout(share, READ_SHARE_MS));
    for (const l of privateListeners) l();
  }
  const strandPrefs = new StrandPrefsStore(host);
  const summaries = new SummaryCache(host);
  const outgoing = new OutgoingInvitations(host);
  /** Where each of this device's writes stands (`delivery.ts`). */
  const delivery = new DeliveryTracker(host, id => host.node.node?.getStrands().get(id));
  delivery.wire();
  void delivery.load();

  // Development builds answer the raw-throughput bench on every strand node (`bench.ts`), so
  // a test can time plain bytes against the same peer that attachments go to.
  if (host.dev) {
    host.node.on('strand:started', ({ strandId }) => {
      const strand = host.node.node?.getStrands().get(strandId);
      if (strand) void ensureBenchHandler(strand).catch(err => console.warn('[bench] handler not registered:', err instanceof Error ? err.message : err));
    });
  }

  /**
   * Files (attachments, the drive's files): bytes in the strand node's blob service, named by a
   * row's `blobref` column (`strand-files.ts`). Without a host that keeps files, none move.
   */
  const strandFiles = host.files ? new StrandFiles(host.files, (...a: unknown[]) => perf(...a)) : null;

  /**
   * STRANDS A NEWER APP HAS MOVED ON (sereus 1.24). A strand records the highest app schema
   * version any member applied and refuses an app below it: the node stops the strand and reports
   * `strand:error` with an `AppSchemaOutdatedError`, once, and does not relaunch it. Listed as
   * needing an update, and refused with `app-outdated` when opened.
   */
  const outdatedStrands = new Set<string>();
  host.node.on('strand:error', ({ strandId, error }) => {
    const outdated = appOutdatedOf(error);
    if (!outdated) return;
    outdatedStrands.add(strandId);
    console.warn(`[sereus-model] strand ${strandId.slice(0, 8)} needs a newer app: schema ${outdated.strandSchemaVersion ?? '?'} here ${outdated.appSchemaVersion ?? '?'}`);
    for (const listener of [...privateListeners]) listener();
  });

  /** Attachments being fetched in the background, so one fetch per attachment at a time. */
  const prefetching = new Set<string>();

  /** Development-build step timings for the message path, tagged `[perf]`. */
  const perf = (...a: unknown[]) => { if (host.dev) console.info('[perf]', ...a); };
  const seenMessageIds = new Map<string, Set<string>>();
  const seenAttachments = new Set<string>();
  const seenLocalFiles = new Set<string>();
  /** Strands whose list reads are still running (see `strands.list`). */
  const listReadsInFlight = new Set<string>();

  const requireNode = () => {
    const node = host.node.node;
    if (!node) throw new ChatFailure('unavailable', 'Cadre is not running.');
    return node;
  };
  /**
   * The node, waiting for it to start. For what a link can open in an app that the same
   * link just launched: the invitation is read and accepted while the node is still
   * coming up, which must not read as "could not get through".
   */
  const startedNode = async () => {
    await runtime.ensureUp();
    return requireNode();
  };
  const requirePeerId = () => {
    const peerId = runtime.peerId;
    if (!peerId) throw new ChatFailure('unavailable', 'Peer ID not available; cadre may not be running');
    return peerId;
  };

  /**
   * The strand a strand-scoped call is about. THERE IS NO FALLBACK: a missing or
   * unattached id fails rather than quietly opening some other conversation. A strand
   * hibernated while the app was in the background is woken first (15–20 s on a
   * phone) rather than failing with "database not available"; cadre-core coalesces this
   * wake with any other wake of the same strand, such as the app's return sweep.
   * Measured: without joining a wake already under way (status `starting`), a send 3 s
   * after returning failed exactly that way.
   */
  /**
   * A strand this device has listed before that start-up (a launch, a reload) has not attached yet:
   * wait for it, bounded, rather than say it is not on this device. In a browser, a reload is common
   * and the page asks at once (seen 2026-12-31: a send right after a reload failed `not-attached`).
   * Only while start-up is under way: after it, a strand that is not attached will not appear by
   * waiting, and waiting would only hold the caller.
   */
  async function untilAttached(strandId: string): Promise<void> {
    const attached = () => !!host.node.node?.getStrands().has(strandId);
    if (attached() || !runtime.startingUp() || !(strandId in await summaries.read())) return;
    for (const end = Date.now() + OPENING_WAIT_MS; !attached() && runtime.startingUp() && Date.now() < end;) {
      await new Promise<void>(r => setTimeout(r, 250));
    }
  }

  async function strandFor(strandId: string): Promise<StrandInstance> {
    if (!strandId) throw new ChatFailure('not-attached', 'No strand was named.');
    if (outdatedStrands.has(strandId)) {
      throw new ChatFailure('app-outdated', 'A newer version of the app has changed this strand. Update the app to open it.', { retryable: false });
    }
    const node = requireNode();
    const pending = opening.get(strandId);
    if (pending && !node.getStrands().get(strandId)?.database) {
      await withTimeout(pending, OPENING_WAIT_MS, 'opening the conversation').catch(() => { /* reported below */ });
    }
    await untilAttached(strandId);
    // Left down at start-up as quiet (`StrandRuntime` start-up queue): start it now.
    if (!node.getStrands().has(strandId)) await runtime.attachDeferred(strandId);
    const strand = node.getStrands().get(strandId);
    if (!strand) throw new ChatFailure('not-attached', `Strand ${strandId} is not attached on this device.`);
    // Hibernating, or already being woken (`starting` with no database yet — the app's
    // return sweep got there first): `wakeStrand` joins a wake or build in progress.
    if (!strand.database && (strand.status === 'hibernating' || strand.status === 'starting')) {
      await node.wakeStrand(strandId);
    }
    return strand;
  }

  /**
   * An attached strand, without waking it (inviting into an existing conversation). One left
   * down at start-up as quiet is started first: it was never attached.
   */
  async function attachedStrand(strandId: string): Promise<StrandInstance> {
    await untilAttached(strandId);
    if (!requireNode().getStrands().has(strandId)) await runtime.attachDeferred(strandId);
    const strand = requireNode().getStrands().get(strandId);
    if (!strand) throw new ChatFailure('not-attached', `Strand ${strandId} is not attached on this device.`);
    return strand;
  }

  /**
   * CONVERSATIONS FOUNDED AHEAD OF THEIR FIRST INVITATION (`invitations.prepare`). Founding
   * is the slow part of making an invitation (a strand node, its database, its relay
   * reservation: ~5 s on a Galaxy S7, ~2.5 s on an S21), and it needs nothing the person
   * is still choosing except the kind. So the invitation screen starts it on opening, and
   * `createInvitation` takes the result. At most one per kind, remembered across restarts
   * (slot `preparedStrands`) and left out of the strand list until it is taken: a spare
   * that is never used is reused by the next invitation, not left behind as a conversation.
   *
   * A WORKAROUND for slow founding in the stack, not a design: when `foundStrand` returns
   * after the commitment (sereus#49), re-measure and likely remove this, its slot and the
   * list filter (docs/STATUS.md, "Local workarounds to retire").
   */
  const preparedSlot = host.slot('preparedStrands');
  /** Work started in the background and not yet settled (`settle`). */
  const background = new Set<Promise<unknown>>();
  /**
   * Strands this device started bringing up in the background and that may not be running
   * yet: a new conversation founded for an invitation, a join that formed but did not open.
   * `strandFor` WAITS on these rather than failing: the app started the work, so asking for
   * the strand meanwhile (opening the new conversation, sending into it) is not an error.
   */
  const opening = new Map<string, Promise<unknown>>();
  function trackOpening(strandId: string, work: Promise<unknown>): void {
    const settled = work.then(() => {}, () => {});
    opening.set(strandId, settled);
    void settled.finally(() => { if (opening.get(strandId) === settled) opening.delete(strandId); });
  }
  /** How long `strandFor` waits for a strand still being brought up before reporting it unopened. */
  const OPENING_WAIT_MS = 120_000;
  const preparing = new Map<Visibility, Promise<string | null>>();
  async function readPrepared(): Promise<Partial<Record<Visibility, string>>> {
    try { return JSON.parse((await preparedSlot.load()) ?? '{}') as Partial<Record<Visibility, string>>; } catch { return {}; }
  }
  function prepareStrand(visibility: Visibility): Promise<string | null> {
    const running = preparing.get(visibility);
    if (running) return running;
    const job = (async () => {
      const already = (await readPrepared())[visibility];
      if (already) return already;
      await runtime.ensureUp();
      const { instance } = await createChatStrand(requireNode(), newId(), visibility);
      await runtime.registerSelf(instance);
      await preparedSlot.save(JSON.stringify({ ...(await readPrepared()), [visibility]: instance.strandId }));
      return instance.strandId;
    })()
      .catch(err => {
        console.warn('[sereus-model] preparing a conversation failed:', err instanceof Error ? err.message : err);
        return null;
      })
      .finally(() => preparing.delete(visibility));
    preparing.set(visibility, job);
    return job;
  }
  /**
   * The prepared conversation of this kind, taken (no longer prepared), or null. Waits for
   * one still being founded: it started earlier than a fresh one would. One remembered from
   * before a restart but not open yet stays prepared, for the next time.
   */
  async function takePrepared(visibility: Visibility): Promise<StrandInstance | null> {
    await preparing.get(visibility);
    const prepared = await readPrepared();
    const id = prepared[visibility];
    const strand = id ? host.node.node?.getStrands().get(id) : undefined;
    if (!id || !strand?.database) return null;
    delete prepared[visibility];
    await preparedSlot.save(JSON.stringify(prepared));
    return strand;
  }

  async function prefs(): Promise<Prefs> {
    return { ...(await records.prefs()), relayAddrs: await host.node.getRelayAddrs() };
  }

  /** Attachments with their locality on this device (a cached copy of the blob, or not yet). */
  async function withLocality(rows: AttachmentRow[]): Promise<Attachment[]> {
    const files = host.files;
    return Promise.all(rows.map(async a => {
      if (!a.Blob || !files) return toAttachment(a);
      const path = files.cachePath(a.Blob, a.Name);
      const here = await files.exists(path).catch(() => false);
      return toAttachment(a, here ? path : null);
    }));
  }

  /** The person's own limit for what they send (`Prefs.sendLimitBytes`); `null` is no limit. */
  async function sendLimit(): Promise<number | null> {
    const prefs = await records.prefs();
    return prefs.sendLimitBytes === undefined ? DEFAULT_MAX_ATTACHMENT_BYTES : prefs.sendLimitBytes;
  }

  /** A file over the person's own limit, refused before any bytes move, with both sizes. */
  function overSendLimit(name: string, bytes: number, limitBytes: number): ChatFailure {
    const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
    return new ChatFailure('too-large', `${name} is ${mb(bytes)} MB; your limit is ${mb(limitBytes)} MB.`,
      { retryable: false, tooLarge: { name, bytes, limitBytes } });
  }

  /**
   * Fetch attachments that have arrived as records but not as files, in the background, so a file
   * spreads to the members who are online while its sender still is. Later lists retry what
   * is not reachable yet.
   */
  function prefetchFiles(strandId: string, attachments: Attachment[]): void {
    if (!strandFiles) return;
    const max = host.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
    for (const a of attachments) {
      const ref = (a as Attachment & { blob?: string | null }).blob;
      if (!ref || a.locality === 'local' || (a.byteSize ?? 0) > max || prefetching.has(a.id)) continue;
      prefetching.add(a.id);
      void fetchAttachment(strandId, a.id)
        .catch(() => {})
        .finally(() => prefetching.delete(a.id));
    }
  }

  /**
   * Put each attachment's file into the strand (`strand-files.ts`), keeping this device's viewable
   * copy where any member's would be. Sizes are checked first, so nothing moves for a send that one
   * file over the limit refuses. Without a host that keeps files the attachments pass as they are.
   */
  async function storeAttachmentFiles(strand: StrandInstance, attachments: Attachment[], overLimit = false): Promise<Array<Attachment & { blob?: string | null }>> {
    const toStore = strandFiles ? attachments.filter(a => a.uri && !a.blob) : [];
    if (!strandFiles || !toStore.length) return attachments;
    const limit = overLimit ? null : await sendLimit();
    const sizes = new Map<Attachment, number>();
    for (const a of toStore) {
      const size = await strandFiles.size(a.uri!);
      if (limit !== null && size > limit) throw overSendLimit(a.name ?? 'That file', size, limit);
      sizes.set(a, size);
    }
    const out: Array<Attachment & { blob?: string | null }> = [];
    for (const a of attachments) {
      if (!sizes.has(a)) { out.push(a); continue; }
      const { ref, size } = await strandFiles.put(strand, a.uri!, a.name);
      // The sender's own path is its device's business: the strand carries the ref.
      out.push({ ...a, uri: null, blob: ref, byteSize: size });
    }
    return out;
  }

  /** Fetches under way, by strand and attachment: a second caller (a view and the background) shares one. */
  const attachmentFetches = new Map<string, Promise<{ uri: string }>>();

  /** An attachment's bytes, assembled from the strand into this device's cached copy. */
  function fetchAttachment(strandId: string, attachmentId: string): Promise<{ uri: string }> {
    const key = `${strandId} ${attachmentId}`;
    let p = attachmentFetches.get(key);
    if (!p) {
      p = fetchAttachmentOnce(strandId, attachmentId).finally(() => attachmentFetches.delete(key));
      attachmentFetches.set(key, p);
    }
    return p;
  }

  async function fetchAttachmentOnce(strandId: string, attachmentId: string): Promise<{ uri: string }> {
    if (!strandFiles) throw new ChatFailure('not-supported', 'This app cannot keep files.');
    const strand = await strandFor(strandId);
    const row = (await queryAttachments(strand)).find(r => r.Id === attachmentId);
    if (!row) throw new ChatFailure('unavailable', 'That attachment has not arrived yet.', { retryable: true, reason: 'still-arriving' });
    if (!row.Blob) throw new ChatFailure('unavailable', 'This attachment was sent without its file.', { retryable: false });
    const t0 = Date.now();
    const already = await strandFiles.here(row.Blob, row.Name);
    if (already) return { uri: already };
    const uri = await strandFiles.bring(strand, row.Blob, row.Name);
    perf('fetch', attachmentId.slice(0, 8), 'whole in', Date.now() - t0, 'ms');
    // Lists showing it as "still arriving" re-read.
    for (const listener of [...privateListeners]) listener();
    return { uri };
  }

  // ------------------------------------------------------------------ the strand drive (story 23)

  /** The strand's drive: rows in its database (`@chat/strand-drive`), files as blobs. */
  function driveFor(strandId: string): StrandDrive {
    return new StrandDrive({
      db: async () => {
        const d = (await strandFor(strandId)).database?.getDatabase();
        if (!d) throw new ChatFailure('unavailable', 'The strand is not open here yet.', { retryable: true });
        return d as unknown as DriveDb;
      },
      me: () => runtime.peerId ?? '',
      schema: 'App',
      prefix: DRIVE_PREFIX,
      newId,
    });
  }

  /** A drive rule, or a missing row, as the model's error kinds. */
  async function inDrive<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (err) {
      if (err instanceof DriveError) {
        throw new ChatFailure(err.kind === 'invalid' ? 'invalid-input' : err.kind, err.message, { retryable: false });
      }
      throw err;
    }
  }

  async function driveNames(strandId: string): Promise<(id: string) => string> {
    const strand = await strandFor(strandId);
    const nicknames = await nicknamesOrNone();
    const names = new Map((await queryMembers(strand)).map(r => [r.Id, nicknameIn(nicknames, strandId, r.Id) || r.Name]));
    return id => names.get(id) ?? id.slice(-6);
  }

  async function toDriveFile(strandId: string, f: DriveFileRow, nameOf: (id: string) => string): Promise<DriveFile> {
    const files = host.files;
    const path = files?.cachePath(f.blob, f.name);
    const here = path ? await files!.exists(path).catch(() => false) : false;
    return {
      id: f.id, folderId: f.folderId, name: f.name, size: f.size, mimeType: f.mimeType,
      addedBy: f.addedBy, addedByName: nameOf(f.addedBy), addedAt: f.addedAt, expiresAt: f.expiresAt,
      fingerprint: f.fingerprint, mine: f.mine, here, uri: here ? path! : null,
    };
  }

  const toDriveFolder = (f: DriveFolderRow, nameOf: (id: string) => string): DriveFolder => ({
    id: f.id, parentId: f.parentId, name: f.name, createdBy: f.createdBy, createdByName: nameOf(f.createdBy),
    createdAt: f.createdAt, addPolicy: f.addPolicy, mine: f.mine, canAdd: f.canAdd,
  });

  async function listMessages(strandId: string): Promise<Message[]> {
    const t0 = Date.now();
    lastViewedStrand = strandId;
    const strand = await strandFor(strandId);
    const [rows, reactions, atts] = await Promise.all([
      queryMessages(strand),
      queryReactions(strand).catch(() => []),
      queryAttachments(strand).catch(() => []),
    ]);
    if (host.dev) {
      const seen = seenMessageIds.get(strandId);
      if (seen) for (const r of rows.filter(r => !seen.has(r.Id))) {
        perf('first seen', r.Id.slice(0, 8), `${((Date.now() - Date.parse(r.Timestamp)) / 1000).toFixed(1)} s after it was sent`, JSON.stringify(r.Content.slice(0, 24)));
      }
      seenMessageIds.set(strandId, new Set(rows.map(r => r.Id)));
      perf('listMessages', rows.length, 'rows in', Date.now() - t0, 'ms');
    }
    const attByMessage = new Map<string, Attachment[]>();
    const located = await withLocality(atts);
    prefetchFiles(strandId, located);
    if (host.dev) {
      // When each attachment's row, then its file, first shows here, against the message's send time.
      const sentAt = new Map(rows.map(r => [r.Id, Date.parse(r.Timestamp)]));
      const ago = (a: Attachment) => `${((Date.now() - (sentAt.get(a.messageId!) ?? Date.now())) / 1000).toFixed(1)} s after it was sent`;
      for (const a of located) {
        const key = `${strandId}\n${a.id}`;
        if (!seenAttachments.has(key)) { seenAttachments.add(key); perf('attachment row', a.id.slice(0, 8), a.locality, ago(a)); }
        if (a.locality === 'local' && !seenLocalFiles.has(key)) { seenLocalFiles.add(key); perf('file here', a.id.slice(0, 8), ago(a)); }
      }
    }
    for (const a of located) {
      const list = attByMessage.get(a.messageId!) ?? [];
      list.push(a);
      attByMessage.set(a.messageId!, list);
    }
    const me = runtime.peerId;
    const byMessage = new Map<string, Reaction[]>();
    for (const r of reactions) {
      const list = byMessage.get(r.MessageId) ?? [];
      const mark = r.MemberId === me ? delivery.reactionDelivery(strandId, r.MessageId, r.Symbol) : undefined;
      list.push({ memberId: r.MemberId, symbol: r.Symbol, ...(mark ? { delivery: mark } : {}) });
      byMessage.set(r.MessageId, list);
    }
    // This device's own writes carry where they stand (`delivery.ts`); nobody else's do.
    return rows.map(r => ({
      id: r.Id,
      memberId: r.MemberId,
      content: r.Content,
      timestamp: r.Timestamp,
      replyToId: r.ReplyToId ?? null,
      editedAt: r.EditedAt ?? null,
      attachments: attByMessage.get(r.Id) ?? [],
      reactions: byMessage.get(r.Id) ?? [],
      ...markOf(strandId, r.Id, r.MemberId === me),
    }));
  }

  function markOf(strandId: string, messageId: string, mine: boolean): { delivery?: Delivery } {
    if (!mine) return {};
    const mark = delivery.messageDelivery(strandId, messageId);
    return mark ? { delivery: mark } : {};
  }

  /** The strand whose messages were read last: the one on screen, as far as the core can tell. */
  let lastViewedStrand: string | null = null;
  /** Strands `awaken` is waking now, so the list says "connecting" rather than "asleep". */
  const wakesInFlight = new Set<string>();
  let awakening: Promise<{ woken: string[]; asleep: string[] }> | null = null;

  /**
   * AFTER A RETURN, NOT EVERY STRAND AT ONCE. Each strand is its own node; on the S7, waking 11
   * back to back blocked the JavaScript thread for a minute, one timer 42 s late
   * (docs/STATUS.md, 2026-11-17). So: the strand on screen, then the most recently active,
   * one at a time with a pause; the rest stay asleep until opened (`strandFor` wakes them).
   */
  async function awaken(first: string | null): Promise<{ woken: string[]; asleep: string[] }> {
    const node = host.node.node;
    if (!node) return { woken: [], asleep: [] };
    const sleeping = [...node.getStrands()].filter(([, s]) => s.status === 'hibernating').map(([id]) => id);
    if (!sleeping.length) return { woken: [], asleep: [] };
    const cached = await summaries.read();
    const lastAt = (id: string) => Date.parse(cached[id]?.lastMessage?.timestamp ?? '') || 0;
    const byRecent = [...sleeping].sort((x, y) => lastAt(y) - lastAt(x));
    const now = Date.now();
    // The host's policy (`ChatHost.strandStart`); without one, every strand.
    const policy = host.strandStart;
    const chosen = byRecent.filter((id, i) => !policy || i < policy.recentCount || now - lastAt(id) < policy.recentMs);
    const order = first && sleeping.includes(first) ? [first, ...chosen.filter(id => id !== first)] : chosen;
    const woken: string[] = [];
    for (const [i, id] of order.entries()) {
      if (node.getStrands().get(id)?.status !== 'hibernating') continue;
      if (i > 0 && policy?.gapMs) await new Promise<void>(r => setTimeout(() => r(), policy.gapMs));
      wakesInFlight.add(id);
      const t0 = Date.now();
      try {
        await busyWhile('waking', () => node.wakeStrand(id));
        woken.push(id);
        perf('awaken', id.slice(0, 8), 'in', Date.now() - t0, 'ms');
      } catch (err) {
        console.warn('[sereus-model] waking', id.slice(0, 8), 'failed:', err instanceof Error ? err.message : err);
      } finally {
        wakesInFlight.delete(id);
      }
    }
    return { woken, asleep: sleeping.filter(id => !woken.includes(id)) };
  }

  // ── Strand work the user may notice ─────────────────────────────────────────────
  //
  // On a slow phone, starting or waking a strand blocks the JavaScript thread for seconds. The
  // app shows why (`strands.busy`) with a native spinner, which keeps turning while JavaScript is
  // blocked: so the signal goes out, and the work waits a moment for the screen to draw it.
  const busyCounts = new Map<StrandWork, number>();
  const busyListeners = new Set<() => void>();
  const currentBusy = (): StrandWork | null =>
    (['starting', 'waking', 'checking'] as const).find(k => (busyCounts.get(k) ?? 0) > 0) ?? null;
  async function busyWhile<T>(kind: StrandWork, run: () => Promise<T>): Promise<T> {
    busyCounts.set(kind, (busyCounts.get(kind) ?? 0) + 1);
    busyListeners.forEach(fn => fn());
    try {
      await new Promise<void>(r => setTimeout(() => r(), BUSY_PAINT_MS));
      return await run();
    } finally {
      busyCounts.set(kind, (busyCounts.get(kind) ?? 1) - 1);
      busyListeners.forEach(fn => fn());
    }
  }
  runtime.busyWhile = run => busyWhile('starting', run);
  /** When the user last touched or typed (`strands.interacted`). */
  let interactedAt = 0;

  // ── The rotation: sleeping strands visited one at a time while the app is in front ──
  //
  // A sleeping strand hears nothing, and in a two-member strand the other member's writes wait
  // in their outbox until this device takes part (every write needs both). So, while the app is
  // in front, one sleeping strand at a time is woken for a short window, read, and put back to
  // sleep unless something new arrived. A STAND-IN for gotchoices/sereus#66 (asking one's own
  // cadre what changed, then waking only those strands); docs/STATUS.md tracks it.
  const visitedAt = new Map<string, number>();
  /** How long until a strand is due again: doubles each visit that finds nothing. */
  const visitEvery = new Map<string, number>();
  let rotation: ReturnType<typeof setInterval> | null = null;
  let visiting = false;

  function rotate(on: boolean): void {
    const ms = host.strandStart?.rotateMs;
    if (!on || !ms) {
      if (rotation) clearInterval(rotation as never);
      rotation = null;
      return;
    }
    if (rotation) return;
    rotation = setInterval(() => { void visitOne(ms); }, ms);
  }

  async function visitOne(baseMs: number): Promise<void> {
    const node = host.node.node;
    if (visiting || awakening || runtime.starting() || !node) return;
    const now = Date.now();
    // Not while the user is using the app: a visit can pause it for a few seconds.
    if (now - interactedAt < (host.strandStart?.idleMs ?? 0)) return;
    const sleeping = [
      ...runtime.deferredIds(),
      ...[...node.getStrands()].filter(([id, s]) => s.status === 'hibernating' && !wakesInFlight.has(id)).map(([id]) => id),
    ];
    const due = sleeping
      .filter(id => now - (visitedAt.get(id) ?? 0) >= (visitEvery.get(id) ?? baseMs))
      .sort((x, y) => (visitedAt.get(x) ?? 0) - (visitedAt.get(y) ?? 0));
    const id = due[0];
    if (!id) return;
    visiting = true;
    wakesInFlight.add(id);
    const t0 = Date.now();
    try {
      const before = Date.parse((await summaries.read())[id]?.lastMessage?.timestamp ?? '') || 0;
      await busyWhile('checking', async () => { if (!(await runtime.attachDeferred(id))) await node.wakeStrand(id); });
      // Long enough for the other members to reach this node and land what they queued.
      await new Promise<void>(r => setTimeout(() => r(), VISIT_WINDOW_MS));
      const strand = node.getStrands().get(id);
      if (!strand?.database) return;
      const latest = await withTimeout(queryMessages(strand, 1), VISIT_READ_MS, 'a visit read');
      const after = Date.parse(latest[latest.length - 1]?.Timestamp ?? '') || 0;
      visitedAt.set(id, Date.now());
      if (after > before || lastViewedStrand === id) {
        // Something new (or the user opened it meanwhile): it stays up; the list re-reads it.
        visitEvery.delete(id);
        perf('visit', id.slice(0, 8), 'news: stays awake,', Date.now() - t0, 'ms');
      } else {
        visitEvery.set(id, Math.min((visitEvery.get(id) ?? baseMs) * 2, VISIT_MAX_EVERY_MS));
        await busyWhile('checking', () => node.hibernateStrand(id));
        perf('visit', id.slice(0, 8), 'nothing new: asleep again,', Date.now() - t0, 'ms');
      }
    } catch (err) {
      visitedAt.set(id, Date.now());
      console.warn('[sereus-model] visiting', id.slice(0, 8), 'failed:', err instanceof Error ? err.message : err);
    } finally {
      wakesInFlight.delete(id);
      visiting = false;
    }
  }

  async function listStrands(): Promise<StrandSummary[]> {
    // Bring the node up in the BACKGROUND — never block the list on it, so an empty or
    // partial list renders at once and fills in as strands open.
    void runtime.ensureUp().catch(err =>
      console.warn('[sereus-model] cadre bring-up deferred:', err instanceof Error ? err.message : err),
    );
    // A prepared conversation is not one yet (`prepareStrand`): nobody has been invited.
    const hidden = new Set(Object.values(await readPrepared()));
    const strands = new Map([...(host.node.node?.getStrands() ?? new Map<string, StrandInstance>())].filter(([id]) => !hidden.has(id)));
    const prefsById = await strandPrefs.all();
    const cached = await summaries.read();
    const me = runtime.peerId ?? '';
    const [nicknames, notes, marks] = await Promise.all([nicknamesOrNone(), notesOrNone(), readMarksOrNone()]);

    // EACH STRAND READ IN PARALLEL, AND BOUNDED. A read can wait on a slow member
    // (Optimystic#25); on the S7 one took 61 s. Past LIST_READ_MS a strand's row falls
    // back to what this device last showed for it.
    const rows = await Promise.all([...strands].map(async ([id, strand]): Promise<StrandSummary | null> => {
      if (!strand.database) return null;
      const last = cached[id];
      const local = {
        avatarUri: null, unreadCount: 0, mentioned: false, draftPreview: null, pending: false,
        muted: prefsById[id]?.muted ?? 'none', archived: prefsById[id]?.archived ?? false,
      } as const;
      // A timed-out read keeps running; while it does, do not start another.
      // Read to (or past) the newest message this row knows of: nothing is unread, whatever an
      // earlier count said, even while this strand's reads are slow.
      const mark = await readMarkOf(id, marks);
      const readUpTo = (row: { lastMessage?: StrandSummary['lastMessage'] } | undefined) =>
        !!mark && !!row?.lastMessage && timeOf(row.lastMessage.timestamp) <= timeOf(mark.position);
      if (listReadsInFlight.has(id) && last) {
        const count = readUpTo(last) ? 0 : last.unreadCount ?? 0;
        if (count) console.info('[unread] list (a read still running)', id.slice(0, 8), 'mark', mark?.position ?? 'none', 'newest known', last.lastMessage?.timestamp ?? 'none', 'count', count);
        return { ...last, ...local, unreadCount: count };
      }
      const messagesRead = queryMessages(strand, 1);
      const membersRead = queryMembers(strand);
      listReadsInFlight.add(id);
      void Promise.allSettled([messagesRead, membersRead]).then(() => listReadsInFlight.delete(id));
      let preview: StrandSummary['lastMessage'] = last?.lastMessage ?? null;
      try {
        const msgs = await withTimeout(messagesRead, LIST_READ_MS, 'last-message preview');
        const newest = msgs[msgs.length - 1];
        preview = newest ? { previewText: newest.Content, senderName: null, timestamp: newest.Timestamp } : null;
      } catch (err) {
        console.warn('[sereus-model] last-message preview unavailable for', id, err instanceof Error ? err.message : err);
      }
      // WHO ELSE IS IN IT is the title (ops.md: no strand-title slot exists upstream).
      let members: Awaited<ReturnType<typeof queryMembers>> | null = null;
      try {
        members = await withTimeout(membersRead, LIST_READ_MS, 'member names');
      } catch (err) {
        console.warn('[sereus-model] member names unavailable for', id, err instanceof Error ? err.message : err);
      }
      let title: string, isGroup: boolean, memberCount: number;
      if (members) {
        const others = members.filter(m => m.Id !== me);
        const nameOf = (m: { Id: string; Name?: string }) => nicknameIn(nicknames, id, m.Id) || m.Name?.trim() || m.Id.slice(0, 8);
        // Until the other side's Member row arrives there is nothing truthful to call it
        // (story 30, path F).
        title = others.length === 0 ? 'Waiting for someone to join'
          : others.length === 1 ? nameOf(others[0])
          : others.map(nameOf).join(', ');
        isGroup = others.length > 1;
        memberCount = Math.max(members.length, 1);
      } else {
        title = last?.title ?? 'Waiting for someone to join';
        isGroup = last?.isGroup ?? false;
        memberCount = last?.memberCount ?? 1;
      }
      // HOW MUCH IS UNREAD (story 10): messages from others past the user's read mark. A strand
      // with no mark anywhere is marked read where it stands, so nothing old reads as new.
      let unreadCount = readUpTo({ lastMessage: preview }) ? 0 : last?.unreadCount ?? 0;
      if (!mark) {
        // No mark anywhere yet (a strand from before read marks): read up to the newest message
        // from others, so nothing old reads as new. Kept on this device only (seeding every
        // strand at once must not be a control write each); setAt 0, so a mark actually set wins.
        let seed: string | null = null;
        if (me) {
          try { seed = await withTimeout(newestFromOthers(strand, me), LIST_READ_MS, 'newest from others'); } catch { seed = preview?.timestamp ?? null; }
        }
        console.info('[unread] no read mark for', id.slice(0, 8), '- marked read at', seed ?? '(nothing from others)');
        await records.saveReadMark(id, { position: seed ?? '', setAt: 0 });
        unreadCount = 0;
      } else if (me) {
        try { unreadCount = await withTimeout(countUnread(strand, mark.position, me), LIST_READ_MS, 'unread count'); } catch (err) {
          console.warn('[sereus-model] unread count unavailable for', id, err instanceof Error ? err.message : err);
        }
      }
      if (unreadCount !== (last?.unreadCount ?? 0)) console.info('[unread] list', id.slice(0, 8), 'mark', mark?.position ?? 'none', 'newest', preview?.timestamp ?? 'none', 'count', unreadCount);
      return { id, title, isGroup, memberCount, lastMessage: preview, ...local, unreadCount, note: notes.get(id) ?? null };
    }));
    const listed = rows.filter((r): r is StrandSummary => r !== null);

    // Strands known but not open yet, from the last list shown, so a cold start does
    // not read as "No strands yet".
    await summaries.save(listed);
    const open = new Set(listed.map(s => s.id));
    for (const known of Object.values(cached)) {
      if (open.has(known.id) || hidden.has(known.id)) continue;
      // Hibernated on purpose (`awaken` left it, or the app was away): asleep, not opening.
      const asleep = (strands.get(known.id)?.status === 'hibernating' && !wakesInFlight.has(known.id))
        || runtime.isDeferred(known.id);
      // Not open, so not counted again: what was counted, unless read since to (or past) the
      // newest message known.
      const knownMark = await readMarkOf(known.id, marks);
      const knownCount = knownMark && known.lastMessage && timeOf(known.lastMessage.timestamp) <= timeOf(knownMark.position) ? 0 : known.unreadCount ?? 0;
      listed.push({
        ...known, unreadCount: knownCount, mentioned: false, draftPreview: null, pending: false,
        ...(outdatedStrands.has(known.id) ? { needsUpdate: true } : asleep ? { asleep: true } : { opening: true }),
        note: notes.get(known.id) ?? null,
        muted: prefsById[known.id]?.muted ?? 'none', archived: prefsById[known.id]?.archived ?? false,
      });
    }
    return listed;
  }

  async function send(strandId: string, input: { content: string; attachments?: Attachment[]; replyToId?: string | null; overLimit?: boolean }): Promise<Message> {
    const t0 = Date.now();
    let t = t0;
    const step = (name: string) => { const n = Date.now(); perf('send', name, n - t, 'ms'); t = n; };
    const strand = await strandFor(strandId);
    step('strandFor');
    const peerId = requirePeerId();

    // MEMBERSHIP FIRST: `App.Message.MemberId` references `App.Member`, so this device
    // must hold its own Member row before it can say anything. Registration is an
    // idempotent upsert, so this repairs a registration that failed at attach time at
    // the moment it matters.
    const registered = await runtime.registerSelf(strand);
    step('registerSelf');
    // …and SAY SO if it still did not take — but only then: the read costs 0.7–1.6 s
    // on a phone, and after the first send it would only re-confirm what is known.
    if (!registered) {
      const members = await queryMembers(strand);
      step('queryMembers');
      if (!members.some(m => m.Id === peerId)) {
        throw new ChatFailure('not-a-member',
          'Could not register you in this conversation yet — no other member was reachable. Try again in a moment.');
      }
    }
    // THE BYTES FIRST (docs/blobs.md): each file's chunks and `Blob` row are written before the
    // message, so whoever sees the attachment can read every part it names, or soon will.
    const attachments = await storeAttachmentFiles(strand, input.attachments ?? [], input.overLimit);
    if (attachments.some(a => a.blob)) step('blobs');
    const row = await retryAfterRestart(() => insertMessage(strand, peerId, input.content, input.replyToId), perf);
    step('insertMessage');
    const mark = delivery.record(strandId, row.Tx, { kind: 'send', messageId: row.Id, preview: input.content.slice(0, 40) });
    perfDelivery(strandId, row.Tx, input.content);
    // One row at a time, each sent again while the strand's cohort is not answering yet (a member who
    // has just joined writes into a table whose blocks have not reached it: seen from browsers,
    // 2026-12-31), so a retry never writes a row twice.
    const saved: AttachmentRow[] = [];
    for (const a of attachments) saved.push(...await retryAfterRestart(() => insertAttachments(strand, row.Id, [a]), perf));
    step('insertAttachments');
    perf('send total', Date.now() - t0, 'ms for', input.content.slice(0, 24));
    return {
      id: row.Id,
      memberId: peerId,
      content: row.Content,
      timestamp: row.Timestamp,
      replyToId: row.ReplyToId ?? null,
      editedAt: null,
      attachments: await withLocality(saved),
      reactions: [],
      ...(mark ? { delivery: mark } : {}),
    };
  }

  /**
   * Development builds: how long a message really took to reach the others, which an
   * offline-mode send no longer shows in its own timing (docs/async-writes.md §7).
   */
  function perfDelivery(strandId: string, txId: string | undefined, content: string): void {
    if (!host.dev || !txId) return;
    const t0 = Date.now();
    let last: string | undefined;
    const stop = delivery.onChange(id => {
      if (id !== strandId) return;
      const state = delivery.stateOf(txId);
      if (!state || state === last) { if (!state) stop(); return; }
      last = state;
      perf('delivery', state, 'after', Date.now() - t0, 'ms for', content.slice(0, 24));
      if (state === 'delivered' || state === 'failed' || state === 'unconfirmed') stop();
    });
  }

  /** Run a tracked write: its transaction is followed to delivery under `target`. */
  async function tracked(strandId: string, target: WriteTarget,
    write: (strand: StrandInstance) => Promise<string | undefined>): Promise<void> {
    const strand = await strandFor(strandId);
    const tx = await write(strand);
    delivery.record(strandId, tx, target);
  }

  /**
   * Mint an invitation (sereus reference-app-rn `createClosedStrandWithInvite`):
   * `createOpenInvitation` mints the envelope, `publishFormationInvite` writes the
   * signed row that makes the token redeemable for OUR strand, `encodeInvitation` makes
   * the code handed out. The returned token is the ENCODED invitation.
   */
  async function createInvitation(input: {
    strandId?: string; visibility?: 'public' | 'private'; grantsInviteRight: boolean;
    singleUse?: boolean; validForMs?: number; note?: string;
  }): Promise<Invitation> {
    const t0 = Date.now();
    let t = t0;
    const step = (name: string) => { const n = Date.now(); perf('invite', name, n - t, 'ms'); t = n; };
    const node = requireNode();
    // Precondition FIRST: somebody must be able to answer. This device does when it holds
    // an address (a relay reservation, on a phone); so does one of the party's always-on
    // machines with a public address, which the invitation names (story 42: a machine of
    // your own instead of a relay). With neither, story 02 Alt A presents this as the
    // ordinary starting position, never as a failure.
    const answerer = await cadreClient.invitable();
    if (!answerer.ok) throw new ChatFailure(answerer.error.kind, answerer.error.message, { reason: answerer.error.reason });
    step(`answered by ${answerer.value}`);
    // With a `strandId` the conversation exists and its type was fixed at founding;
    // without one, the Private/Open choice is the point of the screen.
    const kind = input.visibility ?? 'private';
    const picked = input.strandId ? await attachedStrand(input.strandId) : await takePrepared(kind);
    step(picked ? 'strand (existing or prepared)' : 'nothing prepared');
    // A new conversation is founded in the BACKGROUND (sereus 1.17, sereus#49): the
    // invitation needs only the published row, and nobody can redeem it before the strand
    // is up (a joiner who does is refused retryably). It is listed as connecting meanwhile,
    // and the founder registers once it is up. A prepared one, when there is, is faster
    // still on a slow phone.
    let strand: StrandInstance | null = picked;
    let strandId: string;
    if (!strand && host.backgroundFounding !== false) {
      const founding = await foundChatStrandInBackground(node, newId(), kind);
      strandId = founding.strandId;
      step('founded (published; starting in the background)');
      await summaries.save([{
        id: strandId, title: 'Waiting for someone to join', isGroup: false, memberCount: 1, lastMessage: null,
        avatarUri: null, unreadCount: 0, mentioned: false, muted: 'none', draftPreview: null, archived: false, pending: false,
      }]);
      const started = founding.ready
        .then(instance => runtime.registerSelf(instance))
        .catch(err => console.warn('[sereus-model] new conversation did not start yet:', err instanceof Error ? err.message : err));
      background.add(started);
      void started.finally(() => background.delete(started));
      trackOpening(strandId, started);
    } else {
      strand ??= (await createChatStrand(node, newId(), kind)).instance;
      step('founded');
      // THE FOUNDER HAS TO BE A MEMBER OF ITS OWN STRAND, and founding does not make it
      // one. Idempotent, so inviting a second person re-runs it harmlessly.
      await runtime.registerSelf(strand);
      strandId = strand.strandId;
      step('registerSelf');
    }

    // THE TERMS (story 02). `totalUses` is counted against FormationUsage rows and
    // refused as `token-spent` once reached; absent means unlimited until it expires.
    const singleUse = input.singleUse ?? true;
    const invitation = await node.createOpenInvitation(CHAT_SAPP_ID, input.validForMs ?? INVITE_EXPIRY_MS);
    step('createOpenInvitation');
    await withTimeout(
      node.publishFormationInvite(invitation.token, CHAT_SAPP_ID, {
        expiresAtMs: invitation.expiration.getTime(),
        strandId,
        ...(singleUse ? { totalUses: 1 } : {}),
      }),
      CONTROL_OP_TIMEOUT_MS,
      'publishFormationInvite',
    );
    step('publishFormationInvite');
    // The user's own note on the strand (who it is for): kept privately, never in the invitation.
    // A failure to keep it must not cost the user the invitation.
    if (input.note?.trim()) {
      await privateStore.setNote(strandId, input.note).catch(err =>
        console.warn('[sereus-model] could not keep the strand note:', err instanceof Error ? err.message : err));
    }
    // Which addresses it names: the person's cadrons that reach from anywhere, few and best
    // first (`@serfab/cadre-client`'s plan), not cadre-core's list, which can name a VPS cadron by
    // loopback and private addresses alone. Kept as cadre-core made it on any problem.
    const token = node.encodeInvitation(await cadreClient.invitations.withBootstrap(invitation));
    const minted: Invitation = {
      // The RAW token, which is unique (the encoded one's prefix is the same for all).
      id: invitation.token,
      token,
      // The https App Link for the QR too: the person scanning may not have the app.
      url: buildInviteUrl(token),
      qrPayload: buildInviteUrl(token),
      strandId,
      expiresAt: invitation.expiration.toISOString(),
      grantsInviteRight: input.grantsInviteRight,
      singleUse,
      spent: false,
      direction: 'outgoing',
      newStrand: !input.strandId,
    };
    // Kept so it can be listed and shared again; a failure to remember it must not cost
    // the user the invitation they are looking at.
    const membersAtMint = strand ? await queryMembers(strand).then(m => m.length).catch(() => 1) : 1;
    await outgoing.remember({ ...minted, membersAtMint, createdAt: new Date().toISOString() })
      .catch(err => console.warn('[sereus-model] could not remember invitation:', err));
    step('remembered');
    perf('invite', 'total', Date.now() - t0, 'ms');
    return minted;
  }

  /** Join first: strands this device already has wait to start until the join is through. */
  function acceptInvitation(token: string): Promise<{ strandId: string; opening?: boolean }> {
    return runtime.holdWhile(() => joinByInvitation(token));
  }

  /**
   * Redeem an encoded invitation. Attach with `FormStrandResult.memberPrivateKey`, NOT
   * the invitation's key — a different key, and the wrong one yields a strand nobody can
   * read.
   */
  async function joinByInvitation(token: string): Promise<{ strandId: string; opening?: boolean }> {
    const node = await startedNode();
    const invitation = node.decodeInvitation(token);
    const profile = await records.profile();
    // Disclosure: only the display name, in `metadata`, the sanctioned app slot.
    let result: Awaited<ReturnType<typeof node.formStrand>> | undefined;
    // AN INVITATION CAN BE NEWER THAN ITS STRAND: since sereus 1.17 a new conversation is
    // published and its invitation minted before the strand has started (sereus#49), and
    // its row may not have reached the inviter's control store yet either. Redeemed in that
    // window, formation answers a retryable refusal, leaving the token unspent, so keep
    // asking for a while rather than tell someone who opened a fresh link to try again.
    const deadline = Date.now() + JOIN_STARTING_PATIENCE_MS;
    for (;;) {
      try {
        result = await node.formStrand(invitation, {
          ...(profile.name ? { metadata: { name: profile.name } } : {}),
        });
        break;
      } catch (err) {
        // Since sereus 2.1 each of the inviter's starting steps has its own retryable code, and
        // a cadron that had only just become ready has answered a retryable `conflict`; a
        // retryable refusal leaves the token unspent, so any of them is asked again.
        const starting = err instanceof FormationRejectedError && err.retryable;
        if (!starting || Date.now() + JOIN_STARTING_RETRY_MS > deadline) {
          // Which refusal it was: several read the same to the user ("their side could not finish").
          const code = err instanceof FormationRejectedError ? err.code : (err instanceof Error ? err.name : 'unknown');
          console.warn(`[accept] join failed: ${code}${err instanceof FormationRejectedError ? ` (retryable ${err.retryable})` : ''}: ${err instanceof Error ? err.message : String(err)}`);
          throw explainJoinFailure(err);
        }
        console.info(`[accept] their side is still starting (${err.code}); asking again`);
        await new Promise<void>(r => setTimeout(() => r(), JOIN_STARTING_RETRY_MS));
      }
    }
    const { strandId, memberPrivateKey } = result;
    if (host.dev) {
      // THE CROSS-PARTY DISCOVERY SEED: if empty, the joiner has nowhere to dial, and
      // that surfaces much later as `StrandAwaitingFirstSyncError`.
      const seed = (result as { strandAddrs?: string[] }).strandAddrs ?? [];
      console.info(`[accept] formation seed: ${seed.length} strand addr(s), memberKey=${!!memberPrivateKey}`);
      for (const addr of seed) console.info('[accept]   seed:', addr);
    }
    // THE HOST STRAND'S TYPE DECIDES THIS: formation returns `memberPrivateKey` only for
    // a closed strand. `FounderOwnerKey: null` is correct for a consent-seated row.
    const joinedRow = memberPrivateKey
      ? { Id: strandId, MemberPrivateKey: memberPrivateKey, Type: 'c' as const, FounderOwnerKey: null, FounderPeerId: null }
      : { Id: strandId, MemberPrivateKey: null, Type: 'o' as const, FounderOwnerKey: null, FounderPeerId: null };
    // REMEMBER FIRST, ATTACH SECOND: `memberPrivateKey` is delivered exactly once.
    await runtime.joined.remember(joinedRow);
    // Known from now on, as a strand this device invited to is: listed while it opens, and
    // started at the next launch by how recently it was active, not as never seen.
    await summaries.save([{
      id: strandId, title: 'Waiting for someone to join', isGroup: false, memberCount: 1, lastMessage: null,
      avatarUri: null, unreadCount: 0, mentioned: false, muted: 'none', draftPreview: null, archived: false, pending: false,
    }]);

    const t0 = Date.now();
    const tick = host.dev ? setInterval(() => {
      const inst = node.getStrands().get(strandId);
      console.info(
        `[accept] +${Math.round((Date.now() - t0) / 1000)}s attaching — status=${inst?.status ?? 'not-tracked'} ` +
          `database=${!!inst?.database} peers=${inst?.connectedPeers ?? '?'} myAddrs=${node.getMultiaddrs().length}`,
      );
    }, 5000) : null;
    try {
      const instance = await runtime.attachAndAwaitWritable(node, joinedRow);
      // In App.Member before the join is declared done.
      await runtime.registerSelf(instance);
      if (host.dev) console.info(`[accept] ✓ attached in ${Date.now() - t0}ms`);
    } catch (err) {
      // NO SEAT, AND NOTHING THIS DEVICE CAN DO: since sereus 2.1 the membership loop says so
      // (`StrandSeatUnobtainableError`). The strand stays readable; writes would be refused.
      // For the reasons the loop keeps working on, someone else's step can still seat us, so
      // those stay "opening"; the rest are final and the person needs a new invitation.
      if (err instanceof StrandSeatUnobtainableError && !SEAT_STILL_POSSIBLE.has(err.reason)) {
        console.warn(`[accept] joined, but no seat: ${strandId} (${err.reason})`);
        throw explainJoinFailure(err);
      }
      // The join itself worked: the token is spent and the strand is remembered, so
      // failing here would offer a retry that cannot succeed. Report it opening; the
      // remembered join is attached again in the background and at the next start.
      console.warn('[accept] joined, but not open here yet:', strandId, err instanceof Error ? err.message : err);
      trackOpening(strandId, runtime.attachJoined());
      return { strandId, opening: true };
    } finally {
      if (tick) clearInterval(tick);
    }
    return { strandId };
  }

  /**
   * The cadre: machines, claiming, owner key backup, relays and reachability, from
   * `@serfab/cadre-client` (the UI-agnostic package other Sereus apps can use too).
   */
  const cadreClient = createCadreClient(
    { node: host.node, ownerKeyStore: host.ownerKeyStore, preferences: host.slot('cadronPreferences'),
      notifierState: host.slot('notifierState') },
    { controlOpMs: CONTROL_OP_TIMEOUT_MS, notice: CHAT_NOTICE, notifierSAppId: CHAT_SAPP_ID },
  );

  const model: ChatModel = {
    strands: {
      list: () => attempt(listStrands),
      // Settled once the node is up AND its first sweep has run. "Some strand is still
      // opening" would never stop being true if one of them cannot open.
      async settling() { return !runtime.hasSwept(); },
      async bootError() { return runtime.bootError(); },
      retryBoot: () => attempt(() => runtime.boot()),
      awaken: opts => attempt(() => {
        awakening ??= awaken(opts?.first ?? lastViewedStrand).finally(() => { awakening = null; });
        return awakening;
      }),
      rotate,
      busy: currentBusy,
      interacted() { interactedAt = Date.now(); },
      settings: id => attempt(() => strandPrefs.get(id)),
      note: id => attempt(async () => (await privateStore.notes()).get(id) ?? null),
      setNote: (id, text) => attempt(async () => {
        await privateStore.setNote(id, text);
        for (const listener of [...privateListeners]) listener();
      }),
      // This device's own settings change how the list shows a strand (hidden, how quiet): told as
      // the private notes and names are, so the list re-reads now rather than at its next poll.
      setMuted: (id, muted) => attempt(async () => { await strandPrefs.patch(id, { muted }); for (const listener of [...privateListeners]) listener(); }),
      setArchived: (id, archived) => attempt(async () => { await strandPrefs.patch(id, { archived }); for (const listener of [...privateListeners]) listener(); }),
      state: id => attempt(async (): Promise<StrandState> => {
        // Membership and manager rows are sereus's and no production path writes them
        // yet (domain/sereus.md); the honest answer for now: private, and I can act.
        const strand = await strandFor(id);
        return {
          visibility: (strand as { type?: string }).type === 'o' ? 'public' : 'private',
          managerCount: 1,
          settled: false,
          canIManage: true,
        };
      }),
      leave: (id, opts) => attempt(async () => { await runtime.leave(id, opts); delivery.forgetStrand(id); }),
    },

    messages: {
      list: (id, opts) => attempt(async () => pageMessages(await listMessages(id), opts)),
      send: (id, input) => attempt(() => send(id, input)),
      edit: (id, messageId, content) => attempt(() => tracked(id, { kind: 'edit', messageId, preview: content.slice(0, 40) },
        strand => updateMessage(strand, messageId, content))),
      delete: (id, messageId) => attempt(() => tracked(id, { kind: 'delete', messageId },
        strand => removeMessage(strand, messageId))),
      react: (id, messageId, symbol) => attempt(() => tracked(id, { kind: 'react', messageId, symbol, preview: symbol },
        strand => addReaction(strand, messageId, requirePeerId(), symbol))),
      unreact: (id, messageId, symbol) => attempt(() => tracked(id, { kind: 'unreact', messageId, symbol, preview: symbol },
        strand => removeReaction(strand, messageId, requirePeerId(), symbol))),
      outbox: id => attempt(async () => { await delivery.load(); return delivery.outbox(id); }),
      deliveries: id => attempt(async () => { await delivery.load(); return delivery.deliveries(id); }),
      dismissFailure: (id, failureId) => attempt(async () => { delivery.dismiss(id, failureId); }),
      discard: (id, messageId) => attempt(async () => {
        const txId = delivery.waitingWriteOf(id, messageId);
        const queue = (await strandFor(id)).database?.offline;
        if (!txId || !queue) throw new ChatFailure('not-supported', 'This message is not waiting to send.');
        try {
          await queue.discard(txId);
        } catch (err) {
          if (err instanceof Error && err.name === 'EntryNotDiscardableError') {
            throw new ChatFailure('unavailable', 'This message is already being sent.', { retryable: false, cause: err });
          }
          throw err;
        }
      }),
      draft: id => attempt(() => records.draft(id)),
      saveDraft: (id, text) => attempt(() => records.saveDraft(id, text)),
      readPosition: id => attempt(async () => (await readMarkOf(id))?.position ?? null),
      markRead: (id, given) => attempt(async () => {
        // Kept in the form reads return. Only this device's copy is checked: waiting on the other
        // devices' marks would delay the list seeing it, and only ever moving forward is all
        // this check is for.
        const timestamp = readForm(given);
        const current = await records.readMark(id);
        if (current && timeOf(current.position) >= timeOf(timestamp)) return;
        console.info('[unread] read', id.slice(0, 8), 'to', timestamp, 'from', current?.position ?? 'none');
        await setReadMark(id, { position: timestamp, setAt: Date.now() });
      }),
      markUnread: id => attempt(async () => {
        const strand = await strandFor(id);
        const newest = await newestFromOthers(strand, requirePeerId());
        if (!newest) return;
        // Just before it: that message, and anything after it from others, counts again.
        await setReadMark(id, { position: storedJustBefore(newest), setAt: Date.now() }, true);
      }),
    },

    members: {
      list: id => attempt(async (): Promise<Member[]> => {
        const strand = await strandFor(id);
        const me = runtime.peerId ?? '';
        const nicknames = await nicknamesOrNone();
        return (await queryMembers(strand)).map(r => ({
          id: r.Id,
          name: nicknameIn(nicknames, id, r.Id) || r.Name,
          ownName: r.Name,
          nickname: nicknameIn(nicknames, id, r.Id) ?? null,
          avatarUri: r.AvatarUri ?? null,
          isManager: r.Id === me, // not readable yet; see strands.state
          isMe: r.Id === me,
        }));
      }),
      remove: async () => fail('not-supported', 'Removing a member is not supported yet.'),
      resignManager: async () => fail('not-supported', 'Resigning as manager is not supported yet.'),
      setNickname: (strandId, memberId, name, opts) => attempt(async () => {
        await privateStore.setNickname(strandId, memberId, name, opts?.everywhere ?? false);
        for (const listener of [...privateListeners]) listener();
      }),
      nicknames: () => attempt(() => privateStore.names()),
      nicknameUses: name => attempt(() => privateStore.nicknameUses(name)),
    },

    invitations: {
      // A strand joined or made here starts with nothing read: what others say in it is new to
      // the user until they open it (story 10). Only strands from before read marks existed are
      // marked read where they stand when first listed.
      create: input => attempt(async () => {
        const invitation = await createInvitation(input);
        const id = invitation.strandId;
        if (id && !(await records.readMark(id))) await records.saveReadMark(id, { position: '', setAt: 0 });
        return invitation;
      }),
      listOutstanding: () => attempt(async (): Promise<Invitation[]> => {
        const node = host.node.node;
        const control = node?.getControlDatabase();
        return outgoing.list(async inv => {
          // FormationUsage is keyed by the RAW token inside the shared, encoded one.
          if (!node || !control) return null;
          try {
            // Time-boxed: a control read with no reachable cohort can hang.
            return await withTimeout(control.countFormationUsage(node.decodeInvitation(inv.token).token), 3000, 'countFormationUsage');
          } catch {
            return null;
          }
        }, async strandId => {
          const strand = node?.getStrands().get(strandId);
          if (!strand?.database) return null;
          return queryMembers(strand).then(m => m.length).catch(() => null);
        });
      }),
      /** Stops LISTING it; does not withdraw it. */
      cancel: id => attempt(() => outgoing.forget(id)),
      readdress: (invitation, addrs) => attempt(async (): Promise<Invitation> => {
        const r = await cadreClient.invitations.rebootstrap(invitation.token, addrs);
        if (!r.ok) throw new ChatFailure(r.error.kind, r.error.message, { reason: r.error.reason, retryable: r.error.retryable });
        const link = buildInviteUrl(r.value);
        const changes = { token: r.value, url: link, qrPayload: link };
        await outgoing.update(invitation.id, changes)
          .catch(err => console.warn('[sereus-model] could not keep the changed invitation:', err instanceof Error ? err.message : err));
        return { ...invitation, ...changes };
      }),
      prepare: visibility => { void prepareStrand(visibility); },
      /**
       * Read an invitation without redeeming it — PURELY LOCAL: the token carries
       * `{ token, sAppId, expiration, bootstrap }` and nothing else, and whether it is
       * spent or cancelled is a host-side fact an invitee cannot read before joining.
       * So `spent`/`cancelled` are not knowable here; inviter and strand state are not
       * in the token either and are reported conservatively. (Story 03 partly unmet.)
       */
      inspect: token => attempt(async (): Promise<InvitationPreview> => {
        const node = await startedNode();
        const unknownState: StrandState = { visibility: 'private', managerCount: 1, settled: false, canIManage: false };
        let expiration: Date;
        try {
          ({ expiration } = node.decodeInvitation(token));
        } catch {
          return { inviterName: '', inviterAvatarUri: null, strandState: unknownState, grantsInviteRight: false, status: 'invalid' };
        }
        return {
          inviterName: '', inviterAvatarUri: null, strandState: unknownState, grantsInviteRight: false,
          status: expiration.getTime() <= Date.now() ? 'expired' : 'live',
        };
      }),
      accept: token => attempt(async () => {
        const accepted = await acceptInvitation(token);
        if (!(await records.readMark(accepted.strandId))) await records.saveReadMark(accepted.strandId, { position: '', setAt: 0 });
        return accepted;
      }),
    },

    media: {
      list: (id, opts) => attempt(async () => {
        const rows = await queryAttachments(await strandFor(id));
        return withLocality(rows.filter(r => !opts?.kind || r.Type === opts.kind));
      }),
      fetch: (strandId, attachmentId) => attempt(() => fetchAttachment(strandId, attachmentId)),
      storageUsage: () => attempt(async (): Promise<StorageUsage> => {
        // Attachment byte sizes are what can be accounted for; block storage is not exposed.
        const byStrand: StorageUsage['byStrand'] = [];
        for (const [id, strand] of host.node.node?.getStrands() ?? []) {
          if (!strand.database) continue;
          try {
            const rows = await queryAttachments(strand);
            byStrand.push({ strandId: id, title: `Strand ${id.slice(0, 8)}`, bytes: rows.reduce((n, r) => n + (r.ByteSize ?? 0), 0) });
          } catch { /* a strand that cannot be read now contributes nothing */ }
        }
        byStrand.sort((a, b) => b.bytes - a.bytes);
        return { totalBytes: byStrand.reduce((n, s) => n + s.bytes, 0), byStrand };
      }),
      // Dropping local copies without weakening what the strand can serve is an open
      // platform question (domain/sereus.md).
      trim: async () => fail('not-supported', 'Trimming storage is not supported yet.'),
    },

    drive: {
      list: (strandId, folderId) => attempt(() => inDrive(async (): Promise<DriveListing> => {
        const [l, nameOf] = await Promise.all([driveFor(strandId).list(folderId ?? null), driveNames(strandId)]);
        return {
          folder: l.folder ? toDriveFolder(l.folder, nameOf) : null,
          path: l.path.map(f => toDriveFolder(f, nameOf)),
          canAdd: l.canAdd,
          folders: l.folders.map(f => toDriveFolder(f, nameOf)),
          files: await Promise.all(l.files.map(f => toDriveFile(strandId, f, nameOf))),
        };
      })),
      addFolder: (strandId, parentId, name, opts) => attempt(() => inDrive(async () => {
        const f = await driveFor(strandId).addFolder(parentId, name, opts?.addPolicy ?? 'anyone');
        return toDriveFolder(f, await driveNames(strandId));
      })),
      addFile: (strandId, folderId, file) => attempt(() => inDrive(async () => {
        if (!strandFiles) throw new ChatFailure('not-supported', 'This app cannot keep files.');
        const drive = driveFor(strandId);
        // Refused before any bytes move: a folder only its creator adds to, or a file over the limit.
        const size = await strandFiles.size(file.uri);
        const limit = await sendLimit();
        if (limit !== null && size > limit) throw overSendLimit(file.name, size, limit);
        if (folderId) {
          const here = await drive.list(folderId);
          if (!here.canAdd) throw new DriveError('not-allowed', `Only the person who made "${here.folder?.name}" can add to it.`);
        }
        const { ref } = await strandFiles.put(await strandFor(strandId), file.uri, file.name);
        const row = await retryAfterRestart(() => drive.addFile(folderId, { name: file.name, blob: ref, size, mimeType: file.mimeType ?? null, keepFor: file.keepFor }), perf);
        return toDriveFile(strandId, row, await driveNames(strandId));
      })),
      open: (strandId, fileId) => attempt(() => inDrive(async () => {
        const f = await driveFor(strandId).file(fileId);
        if (!f) throw new DriveError('not-found', 'That file is not in the drive (removed or expired).');
        if (!strandFiles) throw new ChatFailure('not-supported', 'This app cannot keep files.');
        return { uri: await strandFiles.bring(await strandFor(strandId), f.blob, f.name) };
      })),
      rename: (strandId, kind, id, name) => attempt(() => inDrive(() => driveFor(strandId).rename(kind, id, name))),
      move: (strandId, kind, id, to) => attempt(() => inDrive(() => driveFor(strandId).move(kind, id, to))),
      keep: (strandId, fileId, keepFor) => attempt(() => inDrive(async () =>
        toDriveFile(strandId, await driveFor(strandId).keep(fileId, keepFor), await driveNames(strandId)))),
      remove: (strandId, kind, id) => attempt(() => inDrive(() => driveFor(strandId).remove(kind, id))),
      setAddPolicy: (strandId, folderId, policy) => attempt(() => inDrive(() => driveFor(strandId).setAddPolicy(folderId, policy))),
    },

    search: {
      /**
       * Over attached strands, one batch per strand, reporting what could not be read:
       * there is no cross-strand index, and hibernating strands are not woken here.
       */
      async *run(query, opts) {
        void runtime.ensureUp().catch(() => {});
        // Strands attach over a few seconds after a start (a launch, a reload): a search made at
        // once would look in none and say nothing matched (seen from the browser, 2026-12-31). So,
        // while start-up is under way, it waits, bounded, for the strands it knows to be readable; and
        // a strand this device knows but cannot read counts as not reached, never as searched.
        const hidden = new Set(Object.values(await readPrepared()));
        const known = async () => [...new Set([...(host.node.node?.getStrands().keys() ?? []), ...Object.keys(await summaries.read())])]
          .filter(id => !hidden.has(id) && (!opts?.strandId || id === opts.strandId));
        const readable = (id: string) => !!host.node.node?.getStrands().get(id)?.database;
        for (const end = Date.now() + SEARCH_SETTLE_MS; Date.now() < end && !opts?.signal?.aborted;) {
          if (!runtime.startingUp() || (await known()).every(readable)) break;
          await new Promise<void>(r => setTimeout(r, 250));
        }
        const q = query.trim().toLowerCase();
        const running = new Map(host.node.node?.getStrands() ?? []);
        const ids = await known();
        const total = ids.length;
        const nicknames = await nicknamesOrNone();
        let searched = 0;
        let skipped = 0;
        for (const id of ids) {
          if (opts?.signal?.aborted) return;
          searched++;
          const strand = running.get(id);
          if (!strand?.database) { skipped++; yield ok({ results: [], strandsSearched: searched, strandsTotal: total, strandsSkipped: skipped }); continue; }
          let results: SearchBatch['results'] = [];
          try {
            const msgs = await queryMessages(strand);
            results = msgs
              .filter(m => q !== '' && m.Content.toLowerCase().includes(q))
              .map(m => {
                const at = m.Content.toLowerCase().indexOf(q);
                return {
                  strandId: id,
                  strandTitle: `Strand ${id.slice(0, 8)}`,
                  messageId: m.Id,
                  senderName: nicknameIn(nicknames, id, m.MemberId) || m.MemberName || m.MemberId.slice(0, 12),
                  snippet: m.Content,
                  matchRange: [at, at + q.length] as [number, number],
                  timestamp: m.Timestamp,
                };
              });
          } catch {
            skipped++;
          }
          yield ok({ results, strandsSearched: searched, strandsTotal: total, strandsSkipped: skipped });
        }
      },
    },

    profile: {
      get: () => attempt(() => records.profile()),
      save: profile => attempt(async () => {
        await records.saveProfile(profile);
        // Best-effort propagation of the name; the profile is saved regardless.
        try {
          await runtime.syncProfileName();
        } catch (err) {
          console.warn('[sereus-model] profile name sync failed:', err);
        }
      }),
    },

    prefs: {
      get: () => attempt(prefs),
      set: patch => attempt(async () => {
        const { relayAddrs, ...rest } = patch;
        const { relayAddrs: _current, ...stored } = { ...(await prefs()), ...rest };
        await records.savePrefs(stored);
        // Relays are the node's start options; applying them can REBUILD the node, so the
        // cadre client does not await it: the UI returns at once and reconnects behind it.
        if (relayAddrs) await cadreClient.relays.set(relayAddrs);
        return prefs();
      }),
    },

    reachability: cadreClient.reachability,

    cadre: cadreClient.cadre,

    cadrons: cadreClient.invitations,

    notifier: cadreClient.notifier,

    changes: {
      notifier: cadreClient.changes.notifier,
      cadre: cadreClient.changes.cadre,
      cadrons: cadreClient.changes.invitations,
      reachability: cadreClient.changes.reachability,
      busy(onChange) {
        busyListeners.add(onChange);
        return () => { busyListeners.delete(onChange); };
      },
      strands(onChange) {
        const events = [...STRAND_UP_EVENTS, ...STRAND_DOWN_EVENTS, 'strand:discovered'] as const;
        const unsubscribe = [...events.map(event => host.node.on(event, () => onChange())), onPrivate(onChange)];
        return () => unsubscribe.forEach(u => u());
      },
      /**
       * `Database.watch` over the four chat tables. It wakes on commits this device's
       * storage applies: its own writes and, in a two-person strand, the other's too.
       * The watch FOLLOWS THE STRAND: a strand that opens later, hibernates, or wakes
       * with a new database is re-attached, and a change is reported on re-attach since
       * anything may have arrived meanwhile.
       */
      delivery(strandId, onChange) {
        return delivery.onChange(id => { if (id === strandId) onChange(); });
      },

      strand(strandId, onChange) {
        let subs: Array<{ unsubscribe(): void }> = [];
        let attachedTo: unknown = null;
        const detach = () => { subs.forEach(sub => sub.unsubscribe()); subs = []; attachedTo = null; };
        const attach = (): boolean => {
          const strand = host.node.node?.getStrands().get(strandId);
          const database = strand?.database;
          if (!database) { detach(); return false; }
          if (database === attachedTo) return true;
          detach();
          const db = database.getDatabase();
          try {
            for (const table of ['Message', 'Reaction', 'Attachment', 'Member', `${DRIVE_PREFIX}Folder`, `${DRIVE_PREFIX}File`]) {
              const stmt = db.prepare(`select * from App.${table}`); // only for its scope
              const scope = stmt.getChangeScope();
              void stmt.finalize().catch(() => {});
              subs.push(db.watch(scope, () => { onChange(); }));
            }
            attachedTo = database;
            return true;
          } catch (err) {
            detach();
            console.warn('[sereus-model] watch unavailable for', strandId, err instanceof Error ? err.message : err);
            return false;
          }
        };
        attach();
        const unsubscribe = [
          ...STRAND_UP_EVENTS.map(event => host.node.on(event, ({ strandId: id }) => {
            if (id !== strandId) return;
            const before = attachedTo;
            if (attach() && attachedTo !== before) onChange();
          })),
          ...STRAND_DOWN_EVENTS.map(event => host.node.on(event, ({ strandId: id }) => {
            if (id === strandId) detach();
          })),
          onPrivate(onChange),
        ];
        return () => {
          detach();
          unsubscribe.forEach(u => u());
        };
      },
    },
  };

  return {
    model,
    boot: () => runtime.boot(),
    async settle() {
      while (background.size) await Promise.allSettled([...background]);
      // Files put here and held nowhere else yet (`StrandFiles.settled`).
      await strandFiles?.settled();
    },
  };
}

