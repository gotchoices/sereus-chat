/**
 * Results and errors. Model operations return `Result<T>` and do not throw for failures
 * a screen must handle; a thrown error is a defect.
 *
 * A `ChatError` carries a stable `kind` that UIs render through the string catalogs
 * (`@chat/resources`: `errors.<kind>`, or `errors.<kind>.<reason>`), and `retryable`,
 * which says whether trying again can help. `message` is English text for logs, and the
 * words to show when a catalog has none.
 */

export type ChatErrorKind =
  /** Nobody can answer an invitation from this device: no address yet (story 02 Alt A). */
  | 'unreachable'
  /** The strand is not on this device. */
  | 'not-attached'
  /** An attachment is larger than the user's own limit (story 20). */
  | 'too-large'
  /** The data could not be read or written right now (a peer, the cohort, a timeout). */
  | 'unavailable'
  /** This device could not be registered as a member of the strand. */
  | 'not-a-member'
  /** Joining: the inviter could not be reached. */
  | 'join-inviter-unreachable'
  /** Joining: the invitation was already used or has expired. */
  | 'invitation-spent'
  /** Joining: the inviter's side does not know the invitation yet. */
  | 'invitation-not-ready'
  /** Joining: the inviter refused this join. */
  | 'join-refused'
  /** Joining: the inviter's side could not finish just now. */
  | 'join-host-busy'
  /** Joining: the strand was made by an older version and takes no new members. */
  | 'join-host-outdated'
  /** Joining: approved, but this device could not finish setting the strand up. */
  | 'join-incomplete'
  /** Joining: the invitation cannot be used, for a reason with no kind of its own. */
  | 'invitation-unusable'
  /** A node code that cannot be used; `reason`: `not-node-code`, `newer-version` or `damaged`. */
  | 'invalid-node-code'
  /** Claiming a node: no address answered. `reason`: the node's reach, `anywhere` or `home-network`. */
  | 'node-unreachable'
  /** Claiming a node: it answered and said no. `reason`: its refusal code, when it sent one. */
  | 'claim-refused'
  /** Claiming a node: reached, then the exchange or a local step failed. Safe to repeat. */
  | 'claim-failed'
  /** Removing a cadron was refused. `reason`: `not-an-owner` (no owner key here) or `self` (this device). */
  | 'removal-refused'
  /** An address that cannot be used: unparsable (`unparsable`), or naming no node (`no-peer-id`). */
  | 'invalid-address'
  /** Leaving: this device still holds messages it has not sent. Ask, then leave with `discardUnsent`. */
  | 'unsent-messages'
  /** The other members judged the write invalid. Final: sending it again gets the same answer. */
  | 'rejected'
  /** The rules don't let this member do that (story 23: someone else's file or folder). */
  | 'not-allowed'
  /** The thing asked for is not there (removed, expired, or not arrived yet). */
  | 'not-found'
  /** The input is not acceptable (a name too long or empty). */
  | 'invalid-input'
  /** The operation exists in the model but this implementation cannot do it yet. */
  | 'not-supported'
  /** A newer version of the app has changed this strand's schema: update the app to open it. Final. */
  | 'app-outdated'
  /** Notifier settings that cannot be used. `reason`: `unknown-provider`, `not-https`, `missing-field`, `unreadable`. */
  | 'invalid-notifier'
  /** A notice could not be delivered to the notification service. `reason`: its HTTP status, or `network`. */
  | 'notifier-unreachable'
  /** Anything else. */
  | 'unexpected';

/** Every kind, for catalogs and tools that must cover them all. */
const KINDS: Record<ChatErrorKind, true> = {
  'unreachable': true, 'not-attached': true, 'too-large': true, 'unavailable': true, 'not-a-member': true,
  'join-inviter-unreachable': true, 'invitation-spent': true, 'invitation-not-ready': true,
  'join-refused': true, 'join-host-busy': true, 'join-host-outdated': true, 'join-incomplete': true,
  'invitation-unusable': true, 'not-allowed': true, 'not-found': true, 'invalid-input': true, 'invalid-node-code': true, 'node-unreachable': true,
  'claim-refused': true, 'claim-failed': true, 'removal-refused': true, 'invalid-address': true, 'unsent-messages': true, 'rejected': true, 'not-supported': true,
  'app-outdated': true, 'invalid-notifier': true, 'notifier-unreachable': true, 'unexpected': true,
};
export const CHAT_ERROR_KINDS = Object.keys(KINDS) as readonly ChatErrorKind[];

export interface ChatError {
  kind: ChatErrorKind;
  retryable: boolean;
  message: string;
  /** A finer, stable code within the kind (e.g. a claim refusal), for the UI to choose words. */
  reason?: string;
  /** `too-large`: the file, its size and the limit it is over, so the UI can state both. */
  tooLarge?: { name: string; bytes: number; limitBytes: number };
  /** The underlying error, for logs. */
  cause?: unknown;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: ChatError };

export function ok<T>(value: T): Result<T>;
export function ok(): Result<void>;
export function ok<T>(value?: T): Result<T | undefined> {
  return { ok: true, value };
}

export function fail<T = never>(kind: ChatErrorKind, message: string, opts: { retryable?: boolean; reason?: string; cause?: unknown } = {}): Result<T> {
  return { ok: false, error: { kind, message, retryable: opts.retryable ?? defaultRetryable(kind), reason: opts.reason, cause: opts.cause } };
}

const RETRYABLE: ReadonlySet<ChatErrorKind> = new Set<ChatErrorKind>([
  'unreachable', 'unavailable', 'not-a-member', 'join-inviter-unreachable', 'invitation-not-ready', 'join-host-busy',
  'node-unreachable', 'claim-failed', 'notifier-unreachable',
]);

export function defaultRetryable(kind: ChatErrorKind): boolean {
  return RETRYABLE.has(kind);
}
