/**
 * Errors inside the Sereus model, and how they leave it.
 *
 * Inside, code throws: the stack does, and a failure deep in a call chain is simplest
 * carried that way. A failure this model recognises is thrown as a `ChatFailure`
 * carrying its `ChatError`. At the boundary every operation runs through `attempt`,
 * which turns a throw into a failed `Result`: a `ChatFailure` keeps its kind, anything
 * else is classified (`unavailable` for the stack's timeouts and quorum failures,
 * `unexpected` otherwise).
 */
import {
  FormationPostApprovalError,
  FormationRejectedError,
  FormationUnreachableError,
  StrandSeatUnobtainableError,
  describeThrown,
  seatUnobtainableRemedy } from '@serfab/cadre-core';
import type { ChatError, ChatErrorKind, Result } from '../model/index.js';
import { defaultRetryable, ok } from '../model/index.js';

export class ChatFailure extends Error {
  readonly chatError: ChatError;
  constructor(kind: ChatErrorKind, message: string, opts: { retryable?: boolean; cause?: unknown; reason?: string; tooLarge?: ChatError['tooLarge'] } = {}) {
    super(message);
    this.name = 'ChatFailure';
    this.chatError = { kind, message, retryable: opts.retryable ?? defaultRetryable(kind), cause: opts.cause,
      ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.tooLarge ? { tooLarge: opts.tooLarge } : {}) };
    Object.setPrototypeOf(this, ChatFailure.prototype);
  }
}

/** Errors the stack raises when a peer, the cohort or the network did not answer in time. */
const UNAVAILABLE = /timed out|super-majority|SyncRetryExhausted|Awaiting.?First.?Sync|not reachable|no peers|database not available|abort/i;

/**
 * The stack's typed failures, by class name: matched by name, not `instanceof`, so a second
 * bundled copy of a package still matches. Since Optimystic 1.20 a read nobody answered is a
 * `BlockUnavailableError` ("Block … is unavailable (peers-unreachable)"), which the text
 * patterns above never matched, and too few votes is a `PromiseShortfallError`.
 */
const UNAVAILABLE_NAMES = new Set([
  'BlockUnavailableError', 'PromiseShortfallError', 'SyncRetryExhaustedError', 'TransactionExpiredError',
  'StrandAwaitingFirstSyncError', 'StrandOfflineQueueBusyError',
]);

/**
 * Whether a failed write is worth sending again unchanged: the cohort or a race, not a verdict.
 * The stack's error may arrive wrapped (Quereus's "insert failed: …" around a `BlockUnavailableError`
 * when a fresh joiner inserts into a table whose blocks have not reached it yet), so its causes count.
 */
export function isTransientWriteFailure(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (e.name === 'PromiseShortfallError' || e.name === 'BlockUnavailableError') return true;
  }
  return /Failed to get super-majority|is unavailable \((cohort|peers)-unreachable\)/i.test(describeThrown(err));
}

/** The `AppSchemaOutdatedError` `err` is or wraps (sereus 1.24): a newer app changed the strand's schema. */
export function appOutdatedOf(err: unknown): (Error & { appSchemaVersion?: number; strandSchemaVersion?: number }) | undefined {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (e.name === 'AppSchemaOutdatedError') return e as Error & { appSchemaVersion?: number; strandSchemaVersion?: number };
  }
  return undefined;
}

export function toChatError(err: unknown): ChatError {
  if (err instanceof ChatFailure) return err.chatError;
  const outdated = appOutdatedOf(err);
  if (outdated) {
    return { kind: 'app-outdated', message: describeThrown(outdated), retryable: false, cause: err };
  }
  const message = describeThrown(err);
  const name = err instanceof Error ? err.name : '';
  const kind: ChatErrorKind =
    name === 'ValidityRejectedError' ? 'rejected'
    : name === 'StrandQueueNotEmptyError' ? 'unsent-messages'
    : UNAVAILABLE_NAMES.has(name) || UNAVAILABLE.test(`${name} ${message}`) ? 'unavailable'
    : 'unexpected';
  return { kind, message, retryable: defaultRetryable(kind), cause: err };
}

/** Run one model operation: its value, or its failure as a `Result`. Never throws. */
export async function attempt<T>(operation: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await operation());
  } catch (err) {
    return { ok: false, error: toChatError(err) };
  }
}

/**
 * A join failure in words the person can act on. Since sereus 1.10 `formStrand` throws
 * typed errors: `FormationRejectedError` with a fixed `code` and a `retryable` flag when
 * the inviter answered no, and `FormationUnreachableError` when nothing answered.
 */
export function explainJoinFailure(err: unknown): Error {
  const as = (kind: ChatErrorKind, message: string, retryable?: boolean) =>
    new ChatFailure(kind, message, { retryable, cause: err });
  if (err instanceof FormationUnreachableError) {
    return as('join-inviter-unreachable', 'Could not reach the person who invited you. Their app may be closed or offline — try again when they are back.');
  }
  if (err instanceof FormationRejectedError) {
    switch (err.code) {
      case 'token-spent':
        return as('invitation-spent', 'This invitation has already been used or has expired. Ask for a new one.');
      case 'token-unknown':
      case 'host-strand-unknown':
        return as('invitation-not-ready', 'The invitation is not ready on their side yet. Try again in a moment.');
      case 'approval-refused':
        return as('join-refused', 'The person who invited you did not let this join go through.');
      case 'busy':
      case 'provisioning-timeout':
      case 'host-strand-unavailable':
      case 'host-strand-not-running':
      case 'host-party-key-missing':
      case 'host-strand-invite-refused':
      case 'approval-unavailable':
        return new ChatFailure('join-host-busy', 'Their side could not finish this join just now. Try again in a moment.', { cause: err, reason: err.code });
      case 'control-data-unreachable':
        // The inviter's machine lacks part of its own records, which only the inviter's other
        // devices hold (sereus 2.2): nothing to do but wait until the inviter is back.
        return new ChatFailure('join-inviter-unreachable', 'Their side is missing part of its records until the person who invited you is back online. Try again when they are.', { cause: err, reason: err.code });
      case 'host-strand-must-be-recreated':
        return as('join-host-outdated', 'This conversation was made with an older version and cannot take new members. Ask for a new invitation.');
      default:
        return err.retryable
          ? as('join-host-busy', 'The join did not go through this time. Try again in a moment.', true)
          : as('invitation-unusable', 'This invitation cannot be used. Ask for a new one.');
    }
  }
  if (err instanceof StrandSeatUnobtainableError) {
    return new ChatFailure('join-incomplete', `You were let in, but the conversation has no seat for you: ${seatUnobtainableRemedy(err.reason)}`,
      { cause: err, reason: err.reason });
  }
  if (err instanceof FormationPostApprovalError) {
    return as('join-incomplete', 'You were let in, but this phone could not finish setting up the conversation. Ask for a new invitation.');
  }
  return err instanceof Error ? err : new Error(String(err));
}

/** Reject with a clear error if `p` has not settled within `ms`. `p` is left to settle. */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      value => { clearTimeout(timer); resolve(value); },
      err => { clearTimeout(timer); reject(err); },
    );
  });
}
