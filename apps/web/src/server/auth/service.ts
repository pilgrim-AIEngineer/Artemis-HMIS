import { loadUserAccess, readSettings, withTx, type Db } from '@hmis/db';
import {
  clearPairFailures,
  releaseAttempt,
  reserveSignInAttempt,
  type AttemptReservation,
} from '@hmis/db/login-throttle';
import { burnHash, verifySecret } from '@hmis/db/auth';
import { appUser, facility, session } from '@hmis/db/schema';
import { ipInCidrs, LOCALE_COOKIE, type SettingValue } from '@hmis/shared';
import { eq, sql } from 'drizzle-orm';
import { appError, setCookie, type Context } from '../trpc/init';
import { serializeCookie } from './cookies';
import { openSecret } from './secret-box';
import {
  clearSessionCookie,
  insertSession,
  resolveSession,
  revokeSession,
  sessionCookie,
  sessionTokenFromHeaders,
  workstationFromHeaders,
  type AuthSession,
} from './session';
import { verifyTotp } from './totp';

const LOGIN_SETTINGS = [
  'auth.sessionHours',
  'auth.maxLoginFailures',
  'auth.lockoutMinutes',
  'auth.totpRequiredRoles',
  'auth.lanNetworks',
] as const;

type LoginSettings = { [K in (typeof LOGIN_SETTINGS)[number]]: SettingValue<K> };

type UserRow = typeof appUser.$inferSelect;

const minutesLeft = (until: Date, now: Date) =>
  Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));

const lockedOut = (until: Date, now: Date) =>
  appError('TOO_MANY_REQUESTS', 'errors.auth.lockedOut', { minutes: minutesLeft(until, now) });

const isLocked = (until: Date | null, now: Date): until is Date =>
  until !== null && until.getTime() > now.getTime();

const isOwnerUser = async (db: Db, user: UserRow) =>
  (await loadUserAccess(db, user.id)).roles.includes('owner');

/**
 * Checks the throttle (D-17) and counts this password/TOTP guess as a failure in one committed
 * transaction under the user's row lock, *before* the slow hash check (#12, #97). So concurrent
 * guesses get at most `auth.maxLoginFailures` verifications per lock window. A correct answer
 * clears the reservation (`clearPairFailures` or `releaseAttempt`).
 */
async function reserveLoginAttempt(
  ctx: Context,
  db: Db,
  user: UserRow,
  isOwner: boolean,
  kind: 'password' | 'totp',
  settings: Pick<LoginSettings, 'auth.maxLoginFailures' | 'auth.lockoutMinutes'>,
): Promise<AttemptReservation> {
  return withTx({ db, userId: user.id, facilityId: user.facilityId }, (tx) =>
    reserveSignInAttempt(
      tx,
      user,
      { ip: ctx.clientIp, kind, isOwner },
      {
        maxFailures: settings['auth.maxLoginFailures'],
        lockoutMinutes: settings['auth.lockoutMinutes'],
      },
      ctx.now(),
    ),
  );
}

async function findUserByUsername(db: Db, username: string) {
  const [row] = await db
    .select({ user: appUser, facilityActive: facility.isActive })
    .from(appUser)
    .innerJoin(facility, eq(facility.id, appUser.facilityId))
    .where(sql`lower(${appUser.username}) = lower(${username})`)
    .limit(1);
  return row;
}

export type LoginNext = 'totp' | 'change_password' | 'home';

/**
 * Username + password sign-in (docs/01 §5). The same error for unknown user, inactive user and
 * wrong password; lockout after `auth.maxLoginFailures`. Remote sign-ins (outside
 * `auth.lanNetworks`) of TOTP users create a session that is usable only after `verifyTotpLogin`.
 */
export async function login(
  ctx: Context,
  input: { username: string; password: string },
): Promise<{ next: LoginNext }> {
  const db = ctx.db();
  const now = ctx.now();
  const found = await findUserByUsername(db, input.username);
  if (!found || !found.user.isActive || !found.facilityActive) {
    await burnHash(input.password);
    throw appError('UNAUTHORIZED', 'errors.auth.invalidCredentials');
  }
  const user = found.user;
  const settings: LoginSettings = await readSettings(db, user.facilityId, LOGIN_SETTINGS);
  const isOwner = await isOwnerUser(db, user);
  const attempt = await reserveLoginAttempt(ctx, db, user, isOwner, 'password', settings);
  if (attempt.kind === 'blocked') {
    await burnHash(input.password);
    throw lockedOut(attempt.until, now);
  }
  if (!(await verifySecret(user.passwordHash, input.password))) {
    if (attempt.lockUntil) throw lockedOut(attempt.lockUntil, now);
    throw appError('UNAUTHORIZED', 'errors.auth.invalidCredentials');
  }

  const isRemote = !ipInCidrs(ctx.clientIp, settings['auth.lanNetworks']);
  const { roles } = await loadUserAccess(db, user.id);
  const totpRoles: readonly string[] = settings['auth.totpRequiredRoles'];
  const roleNeedsTotp = roles.some((r) => totpRoles.includes(r));
  const totpEnabled = user.totpConfirmedAt !== null && user.totpSecretEnc !== null;
  const mfaRequired = isRemote && (roleNeedsTotp || totpEnabled);
  if (mfaRequired && !totpEnabled) {
    // Owner/admin without TOTP cannot sign in remotely; they enrol from the hospital LAN first.
    throw appError('FORBIDDEN', 'errors.auth.totpNotEnrolled');
  }

  const ws = await workstationFromHeaders(db, ctx.headers, user.facilityId);
  const previous = await resolveSession(db, sessionTokenFromHeaders(ctx.headers), now);
  const created = await withTx(
    { db, userId: user.id, facilityId: user.facilityId, workstationId: ws?.id ?? null },
    async (tx) => {
      if (previous) await revokeSession(tx, previous.sessionId, 'replaced', now);
      await clearPairFailures(tx, user.id, ctx.clientIp, now);
      await tx
        .update(appUser)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          ...(mfaRequired ? {} : { lastLoginAt: now }),
        })
        .where(eq(appUser.id, user.id));
      return insertSession(tx, {
        userId: user.id,
        facilityId: user.facilityId,
        workstationId: ws?.id ?? null,
        now,
        sessionHours: settings['auth.sessionHours'],
        mfaRequired,
        clientIp: ctx.clientIp,
        isRemote,
      });
    },
  );
  setCookie(ctx, sessionCookie(created.token, created.expiresAt, now));
  setCookie(ctx, localeCookie(user.preferredLocale));
  return {
    next: mfaRequired ? 'totp' : user.passwordMustChange ? 'change_password' : 'home',
  };
}

export const localeCookie = (locale: string) =>
  serializeCookie(LOCALE_COOKIE, locale, { httpOnly: false, maxAge: 365 * 24 * 3600 });

/** Second step of a remote sign-in. Wrong codes count towards the password lockout. */
export async function verifyTotpLogin(
  ctx: Context,
  auth: AuthSession,
  code: string,
): Promise<{ next: LoginNext }> {
  const db = ctx.db();
  const now = ctx.now();
  const [user] = await db.select().from(appUser).where(eq(appUser.id, auth.userId));
  if (!user?.totpSecretEnc) throw appError('FORBIDDEN', 'errors.auth.totpNotEnrolled');
  const settings = await readSettings(db, user.facilityId, [
    'auth.maxLoginFailures',
    'auth.lockoutMinutes',
  ]);
  const isOwner = await isOwnerUser(db, user);
  const attempt = await reserveLoginAttempt(ctx, db, user, isOwner, 'totp', settings);
  if (attempt.kind === 'blocked') {
    await endSession(ctx, auth, 'lockout');
    throw lockedOut(attempt.until, now);
  }
  const step = verifyTotp(openSecret(user.totpSecretEnc), code, now, user.totpLastStep);
  if (step === null) {
    if (attempt.lockUntil) {
      await endSession(ctx, auth, 'lockout');
      throw lockedOut(attempt.lockUntil, now);
    }
    throw appError('UNAUTHORIZED', 'errors.auth.totpInvalid');
  }
  await withTx(
    { db, userId: user.id, facilityId: user.facilityId, workstationId: auth.workstationId },
    async (tx) => {
      await tx
        .update(appUser)
        .set({ totpLastStep: step, failedLoginCount: 0, lastLoginAt: now })
        .where(eq(appUser.id, user.id));
      await clearPairFailures(tx, user.id, ctx.clientIp, now);
      await tx
        .update(session)
        .set({ mfaVerifiedAt: now, lastSeenAt: now })
        .where(eq(session.id, auth.sessionId));
    },
  );
  return { next: user.passwordMustChange ? 'change_password' : 'home' };
}

/** Revokes the current session and clears its cookie. */
export async function endSession(ctx: Context, auth: AuthSession, reason: string): Promise<void> {
  const now = ctx.now();
  await withTx(
    {
      db: ctx.db(),
      userId: auth.userId,
      facilityId: auth.facilityId,
      workstationId: auth.workstationId,
    },
    (tx) => revokeSession(tx, auth.sessionId, reason, now),
  );
  setCookie(ctx, clearSessionCookie());
}

/**
 * PIN unlock of an idle-locked session for the same user (docs/03 §6). The PIN has its own
 * lockout: after `auth.maxPinFailures` wrong PINs the PIN is blocked for `auth.pinLockoutMinutes`
 * and the session ends, so the next step is a full password sign-in.
 */
export async function unlockWithPin(ctx: Context, auth: AuthSession, pin: string): Promise<void> {
  const db = ctx.db();
  const now = ctx.now();
  const [user] = await db.select().from(appUser).where(eq(appUser.id, auth.userId));
  if (!user) throw appError('UNAUTHORIZED', 'errors.auth.required');
  if (!user.pinHash) throw appError('BAD_REQUEST', 'errors.auth.pinNotSet');
  const settings = await readSettings(db, user.facilityId, [
    'auth.maxPinFailures',
    'auth.pinLockoutMinutes',
  ]);
  const actor = {
    db,
    userId: user.id,
    facilityId: user.facilityId,
    workstationId: auth.workstationId,
  };
  const max = settings['auth.maxPinFailures'];
  const until = new Date(now.getTime() + settings['auth.pinLockoutMinutes'] * 60_000);
  // Check the lock and count this guess under the user's row lock *before* the hash check, so
  // concurrent guesses get at most `max` verifications (#12). A correct PIN resets the count.
  const attempt = await withTx(actor, async (tx) => {
    const [row] = await tx
      .select({ count: appUser.pinFailedCount, lockedUntil: appUser.pinLockedUntil })
      .from(appUser)
      .where(eq(appUser.id, user.id))
      .for('update');
    if (row && isLocked(row.lockedUntil, now)) {
      return { blockedUntil: row.lockedUntil, count: 0, locks: false };
    }
    const count = (row?.count ?? 0) + 1;
    const locks = count >= max;
    await tx
      .update(appUser)
      .set(locks ? { pinFailedCount: 0, pinLockedUntil: until } : { pinFailedCount: count })
      .where(eq(appUser.id, user.id));
    return { blockedUntil: null, count, locks };
  });
  if (attempt.blockedUntil) {
    await burnHash(pin);
    await endSession(ctx, auth, 'pin_lockout');
    throw appError('TOO_MANY_REQUESTS', 'errors.auth.pinLockedOut', {
      minutes: minutesLeft(attempt.blockedUntil, now),
    });
  }
  if (!(await verifySecret(user.pinHash, pin))) {
    if (attempt.locks) {
      await endSession(ctx, auth, 'pin_lockout');
      throw appError('TOO_MANY_REQUESTS', 'errors.auth.pinLockedOut', {
        minutes: minutesLeft(until, now),
      });
    }
    throw appError('UNAUTHORIZED', 'errors.auth.wrongPin', { remaining: max - attempt.count });
  }
  await withTx(actor, async (tx) => {
    await tx
      .update(appUser)
      .set({ pinFailedCount: 0, pinLockedUntil: null })
      .where(eq(appUser.id, user.id));
    await tx
      .update(session)
      .set({ lockedAt: null, lastSeenAt: now })
      .where(eq(session.id, auth.sessionId));
  });
}

/**
 * Unlock with the password, for users who have not set a PIN yet. Uses the password lockout;
 * reaching it ends the session.
 */
export async function unlockWithPassword(
  ctx: Context,
  auth: AuthSession,
  password: string,
): Promise<void> {
  const db = ctx.db();
  const now = ctx.now();
  const [user] = await db.select().from(appUser).where(eq(appUser.id, auth.userId));
  if (!user) throw appError('UNAUTHORIZED', 'errors.auth.required');
  const settings = await readSettings(db, user.facilityId, [
    'auth.maxLoginFailures',
    'auth.lockoutMinutes',
  ]);
  const isOwner = await isOwnerUser(db, user);
  const attempt = await reserveLoginAttempt(ctx, db, user, isOwner, 'password', settings);
  if (attempt.kind === 'blocked') {
    await burnHash(password);
    await endSession(ctx, auth, 'lockout');
    throw lockedOut(attempt.until, now);
  }
  if (!(await verifySecret(user.passwordHash, password))) {
    if (attempt.lockUntil) {
      await endSession(ctx, auth, 'lockout');
      throw lockedOut(attempt.lockUntil, now);
    }
    throw appError('UNAUTHORIZED', 'errors.auth.wrongPassword');
  }
  await withTx(
    { db, userId: user.id, facilityId: user.facilityId, workstationId: auth.workstationId },
    async (tx) => {
      await clearPairFailures(tx, user.id, ctx.clientIp, now);
      await tx
        .update(session)
        .set({ lockedAt: null, lastSeenAt: now })
        .where(eq(session.id, auth.sessionId));
    },
  );
}

/**
 * Confirms the signed-in user's current password for sensitive self-service changes (new
 * password, PIN, TOTP). Wrong answers count towards the lockout like a failed sign-in.
 */
export async function confirmPassword(
  ctx: Context,
  auth: AuthSession,
  password: string,
): Promise<UserRow> {
  const db = ctx.db();
  const now = ctx.now();
  const [user] = await db.select().from(appUser).where(eq(appUser.id, auth.userId));
  if (!user) throw appError('UNAUTHORIZED', 'errors.auth.required');
  const settings = await readSettings(db, user.facilityId, [
    'auth.maxLoginFailures',
    'auth.lockoutMinutes',
  ]);
  const attempt = await reserveLoginAttempt(
    ctx,
    db,
    user,
    await isOwnerUser(db, user),
    'password',
    settings,
  );
  if (attempt.kind === 'blocked') {
    await burnHash(password);
    await endSession(ctx, auth, 'lockout');
    throw lockedOut(attempt.until, now);
  }
  if (!(await verifySecret(user.passwordHash, password))) {
    if (attempt.lockUntil) {
      await endSession(ctx, auth, 'lockout');
      throw lockedOut(attempt.lockUntil, now);
    }
    throw appError('BAD_REQUEST', 'errors.auth.wrongPassword');
  }
  await withTx(
    { db, userId: user.id, facilityId: user.facilityId, workstationId: auth.workstationId },
    (tx) => releaseAttempt(tx, attempt.attemptId, now),
  );
  return user;
}
