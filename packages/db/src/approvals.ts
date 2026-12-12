/**
 * Supervisor approval by PIN (docs/03 §4, BIL-03, BIL-04). The approver types their username and
 * PIN on the requester's screen; this checks them *before* the money transaction and in a
 * transaction of its own, so a wrong PIN still counts when the money transaction is rolled back.
 * The counter is per (approver, requester) (`auth.maxPinFailures`, `auth.pinLockoutMinutes`, D-17),
 * plus an approver-wide cap across all requesters (#117, `login-throttle`):
 * it never locks the approver's password sign-in or PIN unlock. Neither the PIN nor the username reach an
 * idempotency payload, a log line or an error message (AGENTS.md rule 15).
 */
import { APPROVER_PERMISSION } from '@hmis/shared';
import { and, eq, sql } from 'drizzle-orm';
import { appUser } from '../schema';
import type { Db } from './client';
import { burnHash, verifySecret } from './password';
import { clearApprovalPinFailures, reserveApprovalPinAttempt } from './login-throttle';
import { loadUserAccess } from './rbac';
import { readSettings } from './settings';
import { withTx } from './tx';

export type ApprovalErrorKey =
  'approval.invalid' | 'approval.locked' | 'approval.notAuthorised' | 'approval.selfNotAllowed';

export class ApprovalError extends Error {
  constructor(
    readonly key: ApprovalErrorKey,
    readonly params?: Record<string, number>,
  ) {
    super(key);
    this.name = 'ApprovalError';
  }
}

export interface VerifyApproverInput {
  facilityId: string;
  requesterId: string;
  username: string;
  pin: string;
}

/**
 * Returns the approver's user id when `username` + `pin` belong to an active user of the facility
 * who holds `billing.discount.approve` and is not the requester. An unknown user, a user without
 * a PIN and a wrong PIN all answer `approval.invalid`, after the same amount of work.
 */
export async function verifyApproverPin(
  db: Db,
  input: VerifyApproverInput,
  now: Date,
): Promise<string> {
  const [user] = await db
    .select()
    .from(appUser)
    .where(
      and(
        eq(appUser.facilityId, input.facilityId),
        sql`lower(${appUser.username}) = lower(${input.username})`,
        eq(appUser.isActive, true),
      ),
    );
  if (!user || user.deactivatedAt) {
    await burnHash(input.pin);
    throw new ApprovalError('approval.invalid');
  }
  // Self and permission are checked before the PIN, so these answers say nothing about whether
  // the PIN was right (#117).
  if (user.id === input.requesterId) {
    await burnHash(input.pin);
    throw new ApprovalError('approval.selfNotAllowed');
  }
  const access = await loadUserAccess(db, user.id);
  if (!access.permissions.includes(APPROVER_PERMISSION)) {
    await burnHash(input.pin);
    throw new ApprovalError('approval.notAuthorised');
  }
  // Check the lock and count this guess under the approver's row lock *before* the hash check,
  // so concurrent guesses cannot get past `auth.maxPinFailures` (#97).
  const cfg = await readSettings(db, input.facilityId, [
    'auth.maxPinFailures',
    'auth.pinLockoutMinutes',
  ]);
  const actor = { db, userId: input.requesterId, facilityId: input.facilityId };
  const reservation = await withTx(actor, (tx) =>
    reserveApprovalPinAttempt(
      tx,
      user,
      input.requesterId,
      { maxFailures: cfg['auth.maxPinFailures'], lockoutMinutes: cfg['auth.pinLockoutMinutes'] },
      now,
    ),
  );
  if (reservation.kind === 'blocked') {
    await burnHash(input.pin);
    throw new ApprovalError('approval.locked', {
      minutes: Math.max(1, Math.ceil((reservation.until.getTime() - now.getTime()) / 60_000)),
    });
  }
  if (!(await verifySecret(user.pinHash, input.pin))) {
    throw new ApprovalError('approval.invalid');
  }
  await withTx(actor, (tx) => clearApprovalPinFailures(tx, user.id, input.requesterId, now));
  return user.id;
}
