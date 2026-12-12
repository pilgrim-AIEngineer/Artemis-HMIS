/**
 * Patient consent records (docs/30 §7, D-9, #39). Append-only: a change of mind is a new row and
 * the latest row of a kind decides (`whatsappConsent` in `paeds.ts` reads WhatsApp the same way).
 */
import {
  CONSENT_KINDS,
  CONSENT_NOTICE_VERSION,
  type ConsentKind,
  type ConsentMethod,
  type RegistrationConsent,
} from '@hmis/shared';
import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { appUser, patientConsent } from '../schema';
import type { Db } from './client';
import type { Tx } from './tx';

export interface ConsentActor {
  facilityId: string;
  userId: string | null;
}

export async function recordConsent(
  tx: Tx,
  actor: ConsentActor,
  input: {
    patientId: string;
    kind: ConsentKind;
    granted: boolean;
    method?: ConsentMethod;
    noticeVersion?: string | null;
  },
  now: Date,
): Promise<string> {
  const id = uuidv7();
  await tx.insert(patientConsent).values({
    id,
    facilityId: actor.facilityId,
    patientId: input.patientId,
    kind: input.kind,
    granted: input.granted,
    at: now,
    capturedBy: actor.userId,
    method: input.method ?? 'verbal_recorded',
    noticeVersion: input.noticeVersion === undefined ? CONSENT_NOTICE_VERSION : input.noticeVersion,
  });
  return id;
}

/** The two rows written at registration, in the registering transaction. */
export async function recordRegistrationConsent(
  tx: Tx,
  actor: ConsentActor,
  patientId: string,
  consent: RegistrationConsent,
  now: Date,
): Promise<void> {
  await recordConsent(tx, actor, { patientId, kind: 'data_processing', granted: true }, now);
  await recordConsent(tx, actor, { patientId, kind: 'whatsapp', granted: consent.whatsapp }, now);
}

export interface ConsentStatus {
  kind: ConsentKind;
  /** null = never asked. */
  granted: boolean | null;
  at: Date | null;
  capturedByName: string | null;
  noticeVersion: string | null;
}

/** The current answer for every consent kind of one patient (latest row wins). */
export async function currentConsents(
  q: Db | Tx,
  facilityId: string,
  patientId: string,
): Promise<ConsentStatus[]> {
  const rows = await q
    .select({
      kind: patientConsent.kind,
      granted: patientConsent.granted,
      at: patientConsent.at,
      noticeVersion: patientConsent.noticeVersion,
      capturedByName: appUser.fullName,
    })
    .from(patientConsent)
    .leftJoin(appUser, eq(appUser.id, patientConsent.capturedBy))
    .where(and(eq(patientConsent.facilityId, facilityId), eq(patientConsent.patientId, patientId)))
    .orderBy(desc(patientConsent.at), desc(patientConsent.id));
  return CONSENT_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    return {
      kind,
      granted: r ? r.granted : null,
      at: r ? r.at : null,
      capturedByName: r?.capturedByName ?? null,
      noticeVersion: r?.noticeVersion ?? null,
    };
  });
}
