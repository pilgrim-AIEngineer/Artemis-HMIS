/**
 * Rx templates / "Rx sets" (OPD-08, docs/11 §2.3): list, save (create or replace) and cancel.
 * Applying a template happens on the transcription screen; this module only keeps them. Nothing is
 * deleted (AGENTS.md rule 4): a template is cancelled with a reason, and replacing one updates the
 * row so the audit trigger keeps the old body (rule 5).
 */
import {
  cancelRxTemplateSchema,
  isOrderableCategory,
  saveRxTemplateSchema,
  type RxTemplateBody,
  type RxTemplateView,
  type SaveRxTemplateInput,
} from '@hmis/shared';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { doctorProfile, drug, rxTemplate, service } from '../schema';
import type { Db } from './client';
import type { Tx } from './tx';

type Queryable = Db | Tx;

export type RxTemplateErrorKey =
  | 'rxTemplate.notFound'
  | 'rxTemplate.codeTaken'
  | 'rxTemplate.doctorNotFound'
  | 'rxTemplate.drugNotFound'
  | 'rxTemplate.orderNotOrderable';

export class RxTemplateError extends Error {
  constructor(readonly key: RxTemplateErrorKey) {
    super(key);
    this.name = 'RxTemplateError';
  }
}

export interface RxTemplateActor {
  facilityId: string;
  userId: string;
}

const ORDERABLE = ['lab', 'usg', 'procedure', 'cardiology'];
const kindOf: Record<string, string> = {
  lab: 'lab',
  usg: 'usg',
  procedure: 'procedure',
  cardiology: 'cardiology_test',
};

/**
 * Active templates, the given doctor's own first and then the shared ones (`doctor_id` null), each
 * by code. Without a doctor (manage screen) every active template is listed. Drug and service
 * names are resolved here so a template whose drug was deactivated is still shown and applied as
 * free text, and an inactive service is left out.
 */
export async function listRxTemplates(
  q: Queryable,
  facilityId: string,
  doctorId: string | null,
): Promise<RxTemplateView[]> {
  const rows = await q
    .select({
      id: rxTemplate.id,
      code: rxTemplate.code,
      name: rxTemplate.name,
      doctorId: rxTemplate.doctorId,
      doctorName: doctorProfile.displayName,
      showOnSheet: rxTemplate.showOnSheet,
      body: rxTemplate.body,
      updatedAt: rxTemplate.updatedAt,
    })
    .from(rxTemplate)
    .leftJoin(doctorProfile, eq(doctorProfile.id, rxTemplate.doctorId))
    .where(
      and(
        eq(rxTemplate.facilityId, facilityId),
        eq(rxTemplate.status, 'active'),
        doctorId ? or(eq(rxTemplate.doctorId, doctorId), isNull(rxTemplate.doctorId)) : undefined,
      ),
    )
    .orderBy(sql`${rxTemplate.doctorId} is null`, asc(rxTemplate.code));
  if (rows.length === 0) return [];

  const drugIds = [
    ...new Set(rows.flatMap((r) => r.body.items.flatMap((i) => (i.drugId ? [i.drugId] : [])))),
  ];
  const activeDrugs = new Set(
    drugIds.length
      ? (
          await q
            .select({ id: drug.id })
            .from(drug)
            .where(
              and(
                inArray(drug.id, drugIds),
                eq(drug.facilityId, facilityId),
                eq(drug.status, 'active'),
                eq(drug.isActive, true),
              ),
            )
        ).map((d) => d.id)
      : [],
  );
  const serviceIds = [...new Set(rows.flatMap((r) => r.body.orderServiceIds))];
  const svcs = serviceIds.length
    ? await q
        .select({ id: service.id, name: service.name, category: service.category })
        .from(service)
        .where(
          and(
            inArray(service.id, serviceIds),
            eq(service.facilityId, facilityId),
            eq(service.status, 'active'),
            eq(service.isActive, true),
            inArray(service.category, ORDERABLE),
          ),
        )
    : [];
  const svcById = new Map(svcs.map((s) => [s.id, s]));

  return rows.map((r) => ({
    ...r,
    inactiveDrugIds: r.body.items.flatMap((i) =>
      i.drugId && !activeDrugs.has(i.drugId) ? [i.drugId] : [],
    ),
    services: r.body.orderServiceIds.flatMap((id) => {
      const s = svcById.get(id);
      return s ? [{ id: s.id, name: s.name, kind: kindOf[s.category] ?? s.category }] : [];
    }),
  }));
}

/** Codes of the templates printed as tick boxes on a doctor's OPD sheet. */
export async function sheetRxTemplates(
  q: Queryable,
  facilityId: string,
  doctorId: string,
): Promise<{ code: string; name: string }[]> {
  return q
    .select({ code: rxTemplate.code, name: rxTemplate.name })
    .from(rxTemplate)
    .where(
      and(
        eq(rxTemplate.facilityId, facilityId),
        eq(rxTemplate.status, 'active'),
        eq(rxTemplate.showOnSheet, true),
        or(eq(rxTemplate.doctorId, doctorId), isNull(rxTemplate.doctorId)),
      ),
    )
    .orderBy(sql`${rxTemplate.doctorId} is null`, asc(rxTemplate.code));
}

async function checkBody(tx: Tx, facilityId: string, body: RxTemplateBody): Promise<void> {
  const drugIds = [...new Set(body.items.flatMap((i) => (i.drugId ? [i.drugId] : [])))];
  if (drugIds.length) {
    const found = await tx
      .select({ id: drug.id })
      .from(drug)
      .where(
        and(inArray(drug.id, drugIds), eq(drug.facilityId, facilityId), eq(drug.status, 'active')),
      );
    if (found.length !== drugIds.length) throw new RxTemplateError('rxTemplate.drugNotFound');
  }
  if (body.orderServiceIds.length) {
    const found = await tx
      .select({ id: service.id, category: service.category })
      .from(service)
      .where(
        and(
          inArray(service.id, body.orderServiceIds),
          eq(service.facilityId, facilityId),
          eq(service.status, 'active'),
        ),
      );
    if (
      found.length !== body.orderServiceIds.length ||
      found.some((s) => !isOrderableCategory(s.category))
    ) {
      throw new RxTemplateError('rxTemplate.orderNotOrderable');
    }
  }
}

/**
 * Creates a template, or replaces the one named by `id`. A code is unique among the active
 * templates of the hospital (case is ignored: codes are stored in capitals).
 */
export async function saveRxTemplate(
  tx: Tx,
  actor: RxTemplateActor,
  raw: SaveRxTemplateInput,
): Promise<{ id: string; code: string }> {
  const input = saveRxTemplateSchema.parse(raw);
  if (input.doctorId) {
    const [doc] = await tx
      .select({ id: doctorProfile.id })
      .from(doctorProfile)
      .where(
        and(eq(doctorProfile.id, input.doctorId), eq(doctorProfile.facilityId, actor.facilityId)),
      );
    if (!doc) throw new RxTemplateError('rxTemplate.doctorNotFound');
  }
  await checkBody(tx, actor.facilityId, input.body);

  // Serialise saves of one code so two assistants cannot both create it.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`rx_template:${actor.facilityId}:${input.code}`}, 0))`,
  );
  const [clash] = await tx
    .select({ id: rxTemplate.id })
    .from(rxTemplate)
    .where(
      and(
        eq(rxTemplate.facilityId, actor.facilityId),
        eq(rxTemplate.code, input.code),
        eq(rxTemplate.status, 'active'),
      ),
    );
  if (clash && clash.id !== input.id) throw new RxTemplateError('rxTemplate.codeTaken');

  const values = {
    code: input.code,
    name: input.name,
    doctorId: input.doctorId,
    showOnSheet: input.showOnSheet,
    body: input.body,
  };
  if (input.id) {
    const done = await tx
      .update(rxTemplate)
      .set(values)
      .where(
        and(
          eq(rxTemplate.id, input.id),
          eq(rxTemplate.facilityId, actor.facilityId),
          eq(rxTemplate.status, 'active'),
        ),
      )
      .returning({ id: rxTemplate.id });
    if (done.length === 0) throw new RxTemplateError('rxTemplate.notFound');
    return { id: input.id, code: input.code };
  }
  const id = uuidv7();
  await tx.insert(rxTemplate).values({ id, facilityId: actor.facilityId, ...values });
  return { id, code: input.code };
}

/** Takes a template out of use (kept on record with the reason). */
export async function cancelRxTemplate(
  tx: Tx,
  actor: RxTemplateActor,
  raw: { id: string; reason: string },
  now: Date,
): Promise<void> {
  const input = cancelRxTemplateSchema.parse(raw);
  const done = await tx
    .update(rxTemplate)
    .set({
      status: 'cancelled',
      cancelReason: input.reason,
      cancelledBy: actor.userId,
      cancelledAt: now,
    })
    .where(
      and(
        eq(rxTemplate.id, input.id),
        eq(rxTemplate.facilityId, actor.facilityId),
        eq(rxTemplate.status, 'active'),
      ),
    )
    .returning({ id: rxTemplate.id });
  if (done.length === 0) throw new RxTemplateError('rxTemplate.notFound');
}

/** Active doctors, for the "whose template" choice of the manage screen. */
export async function templateDoctors(
  q: Queryable,
  facilityId: string,
): Promise<{ id: string; displayName: string }[]> {
  return q
    .select({ id: doctorProfile.id, displayName: doctorProfile.displayName })
    .from(doctorProfile)
    .where(
      and(
        eq(doctorProfile.facilityId, facilityId),
        eq(doctorProfile.status, 'active'),
        eq(doctorProfile.isActive, true),
      ),
    )
    .orderBy(asc(doctorProfile.displayName));
}
