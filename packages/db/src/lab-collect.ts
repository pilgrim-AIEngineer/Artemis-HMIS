/**
 * Lab sample collection (LAB-02, docs/16 §2 step 2). Lab orders arrive as `clinical_order` rows of
 * kind `lab` (from Rx transcription, or made at finalise for tests charged at the desk); a panel
 * order stands for each of its tests. The technician collects one tube at a time: the visit gets
 * a lab number on its first tube and each tube a letter (`123-A`, written by hand, docs/40 L-1).
 *
 * A test is collected only when its bill is paid or the visit is an emergency, labour, IPD or
 * day-care visit (docs/40 L-2); otherwise the technician must write why. A rejected tube stays on
 * record and its tests wait for a new tube, which notes the one it replaces.
 */
import {
  istDateString,
  LAB_MAX_TUBES,
  labCollectBasis,
  labCollectSchema,
  labRejectSchema,
  tubeKey,
  tubeLabel,
  tubeLetter,
  type LabCollectBasis,
  type LabCollectInput,
  type LabItemState,
  type LabRejectInput,
  type LabRejectReason,
  type LabSampleState,
} from '@hmis/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import {
  appUser,
  bill,
  billLine,
  clinicalOrder,
  doctorProfile,
  encounter,
  labOrder,
  labOrderItem,
  labPanel,
  labPanelItem,
  labSample,
  labTest,
  patient,
  service,
} from '../schema';
import type { Db } from './client';
import { allocateNumber } from './number-series';
import type { Tx } from './tx';

type Queryable = Db | Tx;

export type LabCollectErrorKey =
  | 'lab.error.visitNotFound'
  | 'lab.error.testNotOrdered'
  | 'lab.error.alreadyCollected'
  | 'lab.error.notPaid'
  | 'lab.error.mixedTubes'
  | 'lab.error.tooManyTubes'
  | 'lab.error.sampleNotFound'
  | 'lab.error.sampleNotCollected';

export class LabCollectError extends Error {
  constructor(readonly key: LabCollectErrorKey) {
    super(key);
    this.name = 'LabCollectError';
  }
}

export interface LabCollectActor {
  facilityId: string;
  userId: string;
}

/** Visit days an uncollected order stays on the worklist (rejected tubes stay until redrawn). */
export const LAB_WORKLIST_DAYS = 7;

/** One ordered test of a visit, with where it stands. */
interface TestRow {
  orderId: string;
  encounterId: string;
  orderStatus: string;
  orderedAt: Date;
  serviceName: string;
  /** Null when the order's service is linked to no lab test or panel. */
  testId: string | null;
  testName: string | null;
  testCode: string | null;
  container: string | null;
  sampleType: string | null;
  seq: number;
  basis: Exclude<LabCollectBasis, 'override'> | null;
  itemState: LabItemState | null;
  sampleId: string | null;
}

/** The visit's lab orders expanded to tests (`encounterIds` null = the worklist window). */
async function testRows(
  q: Queryable,
  facilityId: string,
  scope: { encounterIds: string[] } | { sinceDate: string },
): Promise<TestRow[]> {
  const where =
    'encounterIds' in scope
      ? scope.encounterIds.length
        ? sql`o.encounter_id in (${sql.join(
            scope.encounterIds.map((id) => sql`${id}`),
            sql`, `,
          )})`
        : sql`false`
      : sql`(e.visit_date >= ${scope.sinceDate}
             or exists (select 1 from ${labOrderItem} ri
                        where ri.clinical_order_id = o.id and ri.state = 'recollect'))`;
  const rows = await q.execute<{
    order_id: string;
    encounter_id: string;
    order_status: string;
    ordered_at: string;
    service_name: string;
    test_id: string | null;
    test_name: string | null;
    test_code: string | null;
    container: string | null;
    sample_type: string | null;
    seq: number;
    bill_status: string | null;
    balance_paise: string | null;
    encounter_type: string;
    encounter_priority: string | null;
    item_state: LabItemState | null;
    sample_id: string | null;
  }>(sql`
    with ord as (
      select o.id, o.encounter_id, o.status, o.created_at, o.lab_test_id, s.name as service_name,
             coalesce(o.lab_panel_id, (
               select p.id from ${labPanel} p
               where p.service_id = o.service_id and p.status = 'active'
               order by p.id limit 1
             )) as panel_id,
             b.status as bill_status, b.balance_paise, e.type as encounter_type,
             e.priority as encounter_priority
      from ${clinicalOrder} o
      join ${service} s on s.id = o.service_id
      join ${encounter} e on e.id = o.encounter_id
      left join ${billLine} bl on bl.id = o.bill_line_id
      left join ${bill} b on b.id = bl.bill_id
      where o.facility_id = ${facilityId} and o.kind = 'lab' and o.status <> 'cancelled'
        and e.status <> 'cancelled' and ${where}
    )
    select ord.id as order_id, ord.encounter_id, ord.status as order_status,
           ord.created_at as ordered_at, ord.service_name,
           t.id as test_id, t.name as test_name, t.code as test_code, t.container, t.sample_type,
           coalesce(pi.seq, 0)::int as seq, ord.bill_status, ord.balance_paise::text,
           ord.encounter_type, ord.encounter_priority,
           i.state as item_state, i.lab_sample_id as sample_id
    from ord
    left join ${labPanelItem} pi
      on ord.lab_test_id is null and pi.panel_id = ord.panel_id and pi.status = 'active'
    left join ${labTest} t on t.id = coalesce(ord.lab_test_id, pi.lab_test_id)
    left join ${labOrderItem} i on i.clinical_order_id = ord.id and i.lab_test_id = t.id
    order by ord.created_at, ord.id, coalesce(pi.seq, 0), t.name
  `);
  return rows.rows.map((r) => ({
    orderId: r.order_id,
    encounterId: r.encounter_id,
    orderStatus: r.order_status,
    orderedAt: new Date(r.ordered_at),
    serviceName: r.service_name,
    testId: r.test_id,
    testName: r.test_name,
    testCode: r.test_code,
    container: r.container,
    sampleType: r.sample_type,
    seq: r.seq,
    basis: labCollectBasis({
      billStatus: r.bill_status,
      billBalancePaise: r.balance_paise === null ? null : BigInt(r.balance_paise),
      encounterType: r.encounter_type,
      encounterPriority: r.encounter_priority,
    }),
    itemState: r.item_state,
    sampleId: r.sample_id,
  }));
}

// ---------------------------------------------------------------- worklist

export type LabWorklistBucket = 'recollect' | 'ready' | 'payment' | 'done';

export interface LabWorklistRow {
  encounterId: string;
  visitNo: string;
  visitDate: string;
  patient: {
    id: string;
    name: string;
    nameHi: string | null;
    uhid: string;
    sex: string;
    dob: string;
  };
  doctorName: string | null;
  doctorNameHi: string | null;
  emergency: boolean;
  /** `123` once the first tube is collected. */
  labSeq: number | null;
  labNumber: string | null;
  bucket: LabWorklistBucket;
  /** Tests ready to collect now (paid or emergency). */
  ready: number;
  /** Tests waiting for payment. */
  awaitingPayment: number;
  recollect: number;
  collected: number;
  /** Orders whose service is linked to no lab test. */
  unlinked: number;
  firstOrderedAt: Date;
  lastCollectedAt: Date | null;
}

/**
 * Visits with lab work in the last week, one row each, sorted for the counter: redraws first,
 * then ready to collect (emergencies first, then oldest order), waiting for payment, and visits
 * fully collected today. Fully collected visits of earlier days drop off.
 */
export async function labCollectionWorklist(
  q: Queryable,
  facilityId: string,
  now: Date,
): Promise<LabWorklistRow[]> {
  const sinceDate = istDateString(new Date(now.getTime() - (LAB_WORKLIST_DAYS - 1) * 86_400_000));
  const tests = await testRows(q, facilityId, { sinceDate });
  const encounterIds = [...new Set(tests.map((t) => t.encounterId))];
  if (encounterIds.length === 0) return [];

  const visits = await q
    .select({
      id: encounter.id,
      number: encounter.number,
      visitDate: encounter.visitDate,
      type: encounter.type,
      priority: encounter.priority,
      patientId: patient.id,
      name: patient.fullName,
      nameHi: patient.nameHi,
      uhid: patient.uhid,
      sex: patient.sex,
      dob: patient.dob,
      doctorName: doctorProfile.displayName,
      doctorNameHi: doctorProfile.displayNameHi,
      labSeq: labOrder.seq,
      labNumber: labOrder.number,
    })
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .leftJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .leftJoin(labOrder, and(eq(labOrder.encounterId, encounter.id), eq(labOrder.status, 'active')))
    .where(and(eq(encounter.facilityId, facilityId), inArray(encounter.id, encounterIds)));
  const lastTube = await q
    .select({
      encounterId: labOrder.encounterId,
      at: sql<string>`max(${labSample.collectedAt})::text`,
    })
    .from(labSample)
    .innerJoin(labOrder, eq(labOrder.id, labSample.labOrderId))
    .where(and(inArray(labOrder.encounterId, encounterIds), eq(labOrder.status, 'active')))
    .groupBy(labOrder.encounterId);
  const lastAt = new Map(lastTube.map((r) => [r.encounterId, new Date(r.at)]));
  const today = istDateString(now);

  const out: LabWorklistRow[] = [];
  for (const v of visits) {
    const mine = tests.filter((t) => t.encounterId === v.id);
    const uncollected = mine.filter((t) => t.testId && t.itemState === null);
    const row: LabWorklistRow = {
      encounterId: v.id,
      visitNo: v.number,
      visitDate: v.visitDate,
      patient: {
        id: v.patientId,
        name: v.name,
        nameHi: v.nameHi,
        uhid: v.uhid,
        sex: v.sex,
        dob: v.dob,
      },
      doctorName: v.doctorName,
      doctorNameHi: v.doctorNameHi,
      emergency: mine.some((t) => t.basis === 'emergency'),
      labSeq: v.labSeq,
      labNumber: v.labNumber,
      bucket: 'done',
      ready: uncollected.filter((t) => t.basis).length,
      awaitingPayment: uncollected.filter((t) => !t.basis).length,
      recollect: mine.filter((t) => t.itemState === 'recollect').length,
      collected: mine.filter((t) => t.itemState === 'collected').length,
      unlinked: mine.filter((t) => !t.testId).length,
      firstOrderedAt: mine.reduce(
        (a, t) => (t.orderedAt < a ? t.orderedAt : a),
        mine[0]!.orderedAt,
      ),
      lastCollectedAt: lastAt.get(v.id) ?? null,
    };
    row.bucket =
      row.recollect > 0
        ? 'recollect'
        : row.ready > 0
          ? 'ready'
          : row.awaitingPayment > 0
            ? 'payment'
            : // Only unlinked orders: shown with the tests to collect, as something to sort out.
              row.collected === 0 && row.unlinked > 0
              ? 'ready'
              : 'done';
    if (
      row.bucket === 'done' &&
      !(row.lastCollectedAt && istDateString(row.lastCollectedAt) === today)
    ) {
      continue;
    }
    out.push(row);
  }
  const rank: Record<LabWorklistBucket, number> = { recollect: 0, ready: 1, payment: 2, done: 3 };
  return out.sort(
    (a, b) =>
      rank[a.bucket] - rank[b.bucket] ||
      (a.bucket === 'done'
        ? (b.lastCollectedAt?.getTime() ?? 0) - (a.lastCollectedAt?.getTime() ?? 0)
        : Number(b.emergency) - Number(a.emergency) ||
          a.firstOrderedAt.getTime() - b.firstOrderedAt.getTime()),
  );
}

// ---------------------------------------------------------------- one visit

export interface LabPendingTest {
  clinicalOrderId: string;
  labTestId: string;
  name: string;
  code: string;
  /** The ordered service when it is a panel (ANC profile), else null. */
  panelName: string | null;
  basis: Exclude<LabCollectBasis, 'override'> | null;
  /** Its tube was rejected: collected again without a payment check. */
  recollect: boolean;
}

export interface LabPendingTube {
  key: string;
  container: string | null;
  sampleType: string | null;
  tests: LabPendingTest[];
}

export interface LabTubeView {
  id: string;
  letter: string;
  /** `123-A` */
  label: string;
  container: string | null;
  sampleType: string | null;
  state: LabSampleState;
  collectedAt: Date;
  collectedByName: string;
  tests: { name: string; code: string }[];
  /** The letter of the rejected tube this one replaces. */
  replacesLetter: string | null;
  /** The letter of the tube drawn again for this one, once there is one. */
  replacedByLetter: string | null;
  reject: {
    reason: LabRejectReason;
    note: string | null;
    at: Date;
    byName: string;
  } | null;
  /** Some tests were collected without payment, with this reason. */
  overrideReason: string | null;
}

export interface LabVisitView {
  encounterId: string;
  visitNo: string;
  visitDate: string;
  visitType: string;
  priority: string;
  patient: {
    id: string;
    name: string;
    nameHi: string | null;
    uhid: string;
    sex: string;
    dob: string;
  };
  doctorName: string | null;
  doctorNameHi: string | null;
  emergency: boolean;
  labSeq: number | null;
  labNumber: string | null;
  pending: LabPendingTube[];
  tubes: LabTubeView[];
  /** Ordered services that are not linked to a lab test (fix in masters). */
  unlinked: string[];
}

export async function getLabVisit(
  q: Queryable,
  facilityId: string,
  encounterId: string,
): Promise<LabVisitView | null> {
  const [v] = await q
    .select({
      id: encounter.id,
      number: encounter.number,
      visitDate: encounter.visitDate,
      type: encounter.type,
      priority: encounter.priority,
      patientId: patient.id,
      name: patient.fullName,
      nameHi: patient.nameHi,
      uhid: patient.uhid,
      sex: patient.sex,
      dob: patient.dob,
      doctorName: doctorProfile.displayName,
      doctorNameHi: doctorProfile.displayNameHi,
      labOrderId: labOrder.id,
      labSeq: labOrder.seq,
      labNumber: labOrder.number,
    })
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .leftJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .leftJoin(labOrder, and(eq(labOrder.encounterId, encounter.id), eq(labOrder.status, 'active')))
    .where(and(eq(encounter.id, encounterId), eq(encounter.facilityId, facilityId)));
  if (!v) return null;

  const tests = await testRows(q, facilityId, { encounterIds: [encounterId] });
  const pending = new Map<string, LabPendingTube>();
  for (const t of tests) {
    if (!t.testId || t.itemState === 'collected') continue;
    const key = tubeKey({ labTestId: t.testId, container: t.container, sampleType: t.sampleType });
    const tube = pending.get(key) ?? {
      key,
      container: t.container,
      sampleType: t.sampleType,
      tests: [],
    };
    tube.tests.push({
      clinicalOrderId: t.orderId,
      labTestId: t.testId,
      name: t.testName!,
      code: t.testCode!,
      panelName: t.seq > 0 ? t.serviceName : null,
      basis: t.basis,
      recollect: t.itemState === 'recollect',
    });
    pending.set(key, tube);
  }

  const tubes: LabTubeView[] = [];
  if (v.labOrderId) {
    const collector = sql<string>`(select u.full_name from ${appUser} u where u.id = ${labSample.collectedBy})`;
    const rejecter = sql<
      string | null
    >`(select u.full_name from ${appUser} u where u.id = ${labSample.rejectedBy})`;
    const samples = await q
      .select({
        id: labSample.id,
        letter: labSample.letter,
        container: labSample.container,
        sampleType: labSample.sampleType,
        state: labSample.state,
        collectedAt: labSample.collectedAt,
        collectedByName: collector,
        replacesSampleId: labSample.replacesSampleId,
        rejectReason: labSample.rejectReason,
        rejectNote: labSample.rejectNote,
        rejectedAt: labSample.rejectedAt,
        rejectedByName: rejecter,
      })
      .from(labSample)
      .where(eq(labSample.labOrderId, v.labOrderId))
      .orderBy(labSample.collectedAt, labSample.letter);
    const items = await q
      .select({
        sampleId: labOrderItem.labSampleId,
        name: labTest.name,
        code: labTest.code,
        overrideReason: labOrderItem.overrideReason,
      })
      .from(labOrderItem)
      .innerJoin(labTest, eq(labTest.id, labOrderItem.labTestId))
      .where(eq(labOrderItem.labOrderId, v.labOrderId))
      .orderBy(labTest.name);
    const letterOf = new Map(samples.map((s) => [s.id, s.letter]));
    for (const s of samples) {
      const mine = items.filter((i) => i.sampleId === s.id);
      tubes.push({
        id: s.id,
        letter: s.letter,
        label: tubeLabel(v.labSeq!, s.letter),
        container: s.container,
        sampleType: s.sampleType,
        state: s.state as LabSampleState,
        collectedAt: s.collectedAt,
        collectedByName: s.collectedByName,
        tests: mine.map((i) => ({ name: i.name, code: i.code })),
        replacesLetter: s.replacesSampleId ? (letterOf.get(s.replacesSampleId) ?? null) : null,
        replacedByLetter: samples.find((x) => x.replacesSampleId === s.id)?.letter ?? null,
        reject:
          s.state === 'rejected'
            ? {
                reason: s.rejectReason as LabRejectReason,
                note: s.rejectNote,
                at: s.rejectedAt!,
                byName: s.rejectedByName ?? '',
              }
            : null,
        overrideReason: mine.find((i) => i.overrideReason)?.overrideReason ?? null,
      });
    }
  }

  return {
    encounterId: v.id,
    visitNo: v.number,
    visitDate: v.visitDate,
    visitType: v.type,
    priority: v.priority,
    patient: {
      id: v.patientId,
      name: v.name,
      nameHi: v.nameHi,
      uhid: v.uhid,
      sex: v.sex,
      dob: v.dob,
    },
    doctorName: v.doctorName,
    doctorNameHi: v.doctorNameHi,
    emergency: tests.some((t) => t.basis === 'emergency'),
    labSeq: v.labSeq,
    labNumber: v.labNumber,
    pending: [...pending.values()],
    tubes,
    unlinked: [...new Set(tests.filter((t) => !t.testId).map((t) => t.serviceName))],
  };
}

// ---------------------------------------------------------------- collect

export interface LabCollectResult {
  sampleId: string;
  /** `123-A` */
  label: string;
  visit: LabVisitView;
}

/**
 * Collects one tube with the given tests of a visit. Tests not collected before need a paid bill
 * or an emergency visit, else `overrideReason`; tests of a rejected tube go into the new one
 * without that check. All tests must need the same tube.
 */
export async function collectLabSample(
  tx: Tx,
  actor: LabCollectActor,
  raw: LabCollectInput,
  now: Date,
): Promise<LabCollectResult> {
  const input = labCollectSchema.parse(raw);
  const [enc] = await tx
    .select({ id: encounter.id, patientId: encounter.patientId })
    .from(encounter)
    .where(and(eq(encounter.id, input.encounterId), eq(encounter.facilityId, actor.facilityId)))
    .for('update');
  if (!enc) throw new LabCollectError('lab.error.visitNotFound');
  // The visit row lock serialises collections of one visit (lab number, tube letters).

  const tests = await testRows(tx, actor.facilityId, { encounterIds: [enc.id] });
  const picked = input.items.map((i) => {
    const t = tests.find((x) => x.orderId === i.clinicalOrderId && x.testId === i.labTestId);
    if (!t) throw new LabCollectError('lab.error.testNotOrdered');
    if (t.itemState === 'collected') throw new LabCollectError('lab.error.alreadyCollected');
    return t;
  });
  const keys = new Set(
    picked.map((t) =>
      tubeKey({ labTestId: t.testId!, container: t.container, sampleType: t.sampleType }),
    ),
  );
  if (keys.size > 1) throw new LabCollectError('lab.error.mixedTubes');
  const fresh = picked.filter((t) => t.itemState === null);
  const unpaid = fresh.some((t) => !t.basis);
  if (unpaid && !input.overrideReason) throw new LabCollectError('lab.error.notPaid');

  let [order] = await tx
    .select({ id: labOrder.id, seq: labOrder.seq })
    .from(labOrder)
    .where(and(eq(labOrder.encounterId, enc.id), eq(labOrder.status, 'active')));
  if (!order) {
    const num = await allocateNumber(tx, actor.facilityId, 'lab_order', now);
    order = { id: uuidv7(), seq: num.value };
    await tx.insert(labOrder).values({
      id: order.id,
      facilityId: actor.facilityId,
      number: num.formatted,
      seq: num.value,
      encounterId: enc.id,
      patientId: enc.patientId,
    });
  }
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(labSample)
    .where(eq(labSample.labOrderId, order.id));
  if ((count?.n ?? 0) >= LAB_MAX_TUBES) throw new LabCollectError('lab.error.tooManyTubes');
  const letter = tubeLetter(count?.n ?? 0);

  const first = picked[0]!;
  const sampleId = uuidv7();
  await tx.insert(labSample).values({
    id: sampleId,
    facilityId: actor.facilityId,
    labOrderId: order.id,
    letter,
    container: first.container,
    sampleType: first.sampleType,
    collectedAt: now,
    collectedBy: actor.userId,
    replacesSampleId: picked.find((t) => t.itemState === 'recollect')?.sampleId ?? null,
  });
  if (fresh.length > 0) {
    await tx.insert(labOrderItem).values(
      fresh.map((t) => {
        const basis: LabCollectBasis = t.basis ?? 'override';
        return {
          id: uuidv7(),
          facilityId: actor.facilityId,
          labOrderId: order.id,
          clinicalOrderId: t.orderId,
          labTestId: t.testId!,
          labSampleId: sampleId,
          collectBasis: basis,
          overrideReason: basis === 'override' ? input.overrideReason! : null,
        };
      }),
    );
  }
  for (const t of picked.filter((x) => x.itemState === 'recollect')) {
    await tx
      .update(labOrderItem)
      .set({ labSampleId: sampleId, state: 'collected' })
      .where(
        and(eq(labOrderItem.clinicalOrderId, t.orderId), eq(labOrderItem.labTestId, t.testId!)),
      );
  }
  // Billed orders move on; an order not billed yet (emergency) keeps `ordered` so billing still
  // finds it (docs/12 §2), and its lab state is read from its items.
  await tx
    .update(clinicalOrder)
    .set({ status: 'in_progress' })
    .where(
      and(
        inArray(clinicalOrder.id, [...new Set(picked.map((t) => t.orderId))]),
        eq(clinicalOrder.status, 'billed'),
      ),
    );

  const visit = (await getLabVisit(tx, actor.facilityId, enc.id))!;
  return { sampleId, label: tubeLabel(order.seq, letter), visit };
}

// ---------------------------------------------------------------- reject

/**
 * Rejects a collected tube (haemolysed, clotted …): the tube stays on record with the reason, and
 * its tests wait for a new tube.
 */
export async function rejectLabSample(
  tx: Tx,
  actor: LabCollectActor,
  raw: LabRejectInput,
  now: Date,
): Promise<LabVisitView> {
  const input = labRejectSchema.parse(raw);
  const [s] = await tx
    .select({ id: labSample.id, state: labSample.state, encounterId: labOrder.encounterId })
    .from(labSample)
    .innerJoin(labOrder, eq(labOrder.id, labSample.labOrderId))
    .where(and(eq(labSample.id, input.sampleId), eq(labSample.facilityId, actor.facilityId)))
    .for('update', { of: labSample });
  if (!s) throw new LabCollectError('lab.error.sampleNotFound');
  if (s.state !== 'collected') throw new LabCollectError('lab.error.sampleNotCollected');
  await tx
    .update(labSample)
    .set({
      state: 'rejected',
      rejectReason: input.reason,
      rejectNote: input.note ?? null,
      rejectedBy: actor.userId,
      rejectedAt: now,
    })
    .where(eq(labSample.id, s.id));
  await tx
    .update(labOrderItem)
    .set({ state: 'recollect' })
    .where(and(eq(labOrderItem.labSampleId, s.id), eq(labOrderItem.state, 'collected')));
  return (await getLabVisit(tx, actor.facilityId, s.encounterId))!;
}
