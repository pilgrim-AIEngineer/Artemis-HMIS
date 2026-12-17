/**
 * Lab test setup (LAB-01, docs/16 §1): read and save a test's result lines and normal ranges, the
 * pathologist's "checked" stamp, and panels. Nothing is deleted (AGENTS.md rule 4): a removed line
 * or range is cancelled, an edited one updated in place so the audit trigger keeps old and new
 * values (rule 5). Any change to a checked test clears the stamp: a report never relies on a range
 * the pathologist has not seen.
 */
import {
  labPanelSaveSchema,
  labTestSetupSaveSchema,
  type LabOption,
  type LabRangeSex,
  type LabResultType,
  type LabTrimester,
} from '@hmis/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import {
  appUser,
  labPanel,
  labPanelItem,
  labParameter,
  labReferenceRange,
  labTest,
  service,
} from '../schema';
import type { Db } from './client';
import type { Tx } from './tx';

type Queryable = Db | Tx;

export type LabSetupErrorKey =
  | 'lab.error.notFound'
  | 'lab.error.stale'
  | 'lab.error.noParameters'
  | 'lab.error.panelCodeTaken'
  | 'lab.error.testNotFound'
  | 'lab.error.serviceNotFound';

export class LabSetupError extends Error {
  constructor(readonly key: LabSetupErrorKey) {
    super(key);
    this.name = 'LabSetupError';
  }
}

export interface LabActor {
  facilityId: string;
  userId: string;
}

export interface LabRangeView {
  id: string;
  sex: LabRangeSex;
  ageMinDays: number;
  ageMaxDays: number | null;
  trimester: LabTrimester | null;
  low: number | null;
  high: number | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  textRange: string | null;
}

export interface LabParameterView {
  id: string;
  code: string;
  name: string;
  section: string | null;
  unit: string | null;
  resultType: LabResultType;
  decimals: number | null;
  options: LabOption[];
  formula: string | null;
  deltaPercent: number | null;
  ranges: LabRangeView[];
}

export interface LabTestSetupView {
  id: string;
  code: string;
  name: string;
  department: string;
  sampleType: string | null;
  container: string | null;
  method: string | null;
  tatHours: number | null;
  isOutsourced: boolean;
  outsourceLab: string | null;
  isActive: boolean;
  checkedAt: Date | null;
  checkedByName: string | null;
  /** `updated_at` as Postgres prints it (microseconds kept), echoed back on save. */
  version: string;
  parameters: LabParameterView[];
}

export interface LabTestListRow {
  id: string;
  code: string;
  name: string;
  department: string;
  sampleType: string | null;
  isOutsourced: boolean;
  isActive: boolean;
  checkedAt: Date | null;
  parameterCount: number;
  /** Numeric / calculated lines without any normal range. */
  missingRangeCount: number;
}

const version = sql<string>`${labTest.updatedAt}::text`;

/** Every active lab test with how far its setup has got, by department then name. */
export async function listLabTestSetup(
  q: Queryable,
  facilityId: string,
): Promise<LabTestListRow[]> {
  const rows = await q.execute<{
    id: string;
    code: string;
    name: string;
    department: string;
    sample_type: string | null;
    is_outsourced: boolean;
    is_active: boolean;
    checked_at: string | null;
    parameter_count: number;
    missing_range_count: number;
  }>(sql`
    select t.id, t.code, t.name, t.department, t.sample_type, t.is_outsourced, t.is_active,
           t.checked_at,
           count(p.id)::int as parameter_count,
           count(p.id) filter (
             where p.result_type in ('numeric', 'formula')
               and not exists (
                 select 1 from ${labReferenceRange} r
                 where r.parameter_id = p.id and r.status = 'active'
               )
           )::int as missing_range_count
    from ${labTest} t
    left join ${labParameter} p on p.lab_test_id = t.id and p.status = 'active'
    where t.facility_id = ${facilityId} and t.status = 'active'
    group by t.id
    order by t.department, lower(t.name)
  `);
  return rows.rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    department: r.department,
    sampleType: r.sample_type,
    isOutsourced: r.is_outsourced,
    isActive: r.is_active,
    checkedAt: r.checked_at ? new Date(r.checked_at) : null,
    parameterCount: r.parameter_count,
    missingRangeCount: r.missing_range_count,
  }));
}

/** One test with its active lines (report order) and ranges; null when not found. */
export async function getLabTestSetup(
  q: Queryable,
  facilityId: string,
  testId: string,
): Promise<LabTestSetupView | null> {
  const [t] = await q
    .select({
      id: labTest.id,
      code: labTest.code,
      name: labTest.name,
      department: labTest.department,
      sampleType: labTest.sampleType,
      container: labTest.container,
      method: labTest.method,
      tatHours: labTest.tatHours,
      isOutsourced: labTest.isOutsourced,
      outsourceLab: labTest.outsourceLab,
      isActive: labTest.isActive,
      checkedAt: labTest.checkedAt,
      checkedByName: appUser.fullName,
      version,
    })
    .from(labTest)
    .leftJoin(appUser, eq(appUser.id, labTest.checkedBy))
    .where(
      and(eq(labTest.id, testId), eq(labTest.facilityId, facilityId), eq(labTest.status, 'active')),
    );
  if (!t) return null;
  const params = await q
    .select()
    .from(labParameter)
    .where(and(eq(labParameter.labTestId, testId), eq(labParameter.status, 'active')))
    .orderBy(asc(labParameter.seq), asc(labParameter.id));
  const ranges = params.length
    ? await q
        .select()
        .from(labReferenceRange)
        .where(
          and(
            inArray(
              labReferenceRange.parameterId,
              params.map((p) => p.id),
            ),
            eq(labReferenceRange.status, 'active'),
          ),
        )
        .orderBy(
          asc(labReferenceRange.trimester),
          asc(labReferenceRange.sex),
          asc(labReferenceRange.ageMinDays),
          asc(labReferenceRange.id),
        )
    : [];
  return {
    ...t,
    parameters: params.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      section: p.section,
      unit: p.unit,
      resultType: p.resultType as LabResultType,
      decimals: p.decimals,
      options: p.options,
      formula: p.formula,
      deltaPercent: p.deltaPercent,
      ranges: ranges
        .filter((r) => r.parameterId === p.id)
        .map((r) => ({
          id: r.id,
          sex: r.sex as LabRangeSex,
          ageMinDays: r.ageMinDays,
          ageMaxDays: r.ageMaxDays,
          // The table's check constraint keeps it to 1, 2 or 3.
          trimester: r.trimester as LabTrimester | null,
          low: r.low,
          high: r.high,
          criticalLow: r.criticalLow,
          criticalHigh: r.criticalHigh,
          textRange: r.textRange,
        })),
    })),
  };
}

/** Locks the test row and checks the caller saw its latest version. */
async function lockTest(tx: Tx, actor: LabActor, testId: string, expected: string) {
  const [row] = await tx
    .select({ id: labTest.id, version, checkedAt: labTest.checkedAt })
    .from(labTest)
    .where(
      and(
        eq(labTest.id, testId),
        eq(labTest.facilityId, actor.facilityId),
        eq(labTest.status, 'active'),
      ),
    )
    .for('update');
  if (!row) throw new LabSetupError('lab.error.notFound');
  if (row.version !== expected) throw new LabSetupError('lab.error.stale');
  return row;
}

const REMOVED = 'Removed from the test setup';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves a test's sample details, lines and ranges as shown on the setup screen. Lines and ranges
 * are matched by id: missing ones are cancelled, changed ones updated, new ones inserted. Returns
 * the saved setup; `changed` is false when the input matched what was stored.
 */
export async function saveLabTestSetup(
  tx: Tx,
  actor: LabActor,
  raw: unknown,
  now = new Date(),
): Promise<{ setup: LabTestSetupView; changed: boolean }> {
  const input = labTestSetupSaveSchema.parse(raw);
  await lockTest(tx, actor, input.testId, input.expectedUpdatedAt);
  const before = (await getLabTestSetup(tx, actor.facilityId, input.testId))!;
  let changed = false;

  const testFields = {
    sampleType: input.sampleType,
    container: input.container,
    method: input.method,
    tatHours: input.tatHours,
    isOutsourced: input.isOutsourced,
    outsourceLab: input.isOutsourced ? input.outsourceLab : null,
  };
  const testBefore = {
    sampleType: before.sampleType,
    container: before.container,
    method: before.method,
    tatHours: before.tatHours,
    isOutsourced: before.isOutsourced,
    outsourceLab: before.outsourceLab,
  };
  if (!same(testFields, testBefore)) changed = true;

  const known = new Map(before.parameters.map((p) => [p.id, p]));
  for (const p of input.parameters) {
    if (p.id && !known.has(p.id)) throw new LabSetupError('lab.error.notFound');
    for (const r of p.ranges) {
      if (r.id && !known.get(p.id ?? '')?.ranges.some((x) => x.id === r.id))
        throw new LabSetupError('lab.error.notFound');
    }
  }
  const cancel = {
    status: 'cancelled',
    cancelReason: REMOVED,
    cancelledBy: actor.userId,
    cancelledAt: now,
  };

  // Removed lines (and their ranges) go first so their codes are free for the rest.
  const keptIds = new Set(input.parameters.flatMap((p) => (p.id ? [p.id] : [])));
  const removed = before.parameters.filter((p) => !keptIds.has(p.id));
  if (removed.length) {
    changed = true;
    const ids = removed.map((p) => p.id);
    await tx
      .update(labReferenceRange)
      .set(cancel)
      .where(
        and(inArray(labReferenceRange.parameterId, ids), eq(labReferenceRange.status, 'active')),
      );
    await tx.update(labParameter).set(cancel).where(inArray(labParameter.id, ids));
  }

  // A kept line whose code changes may take another kept line's old code: park those codes first.
  const renamed = input.parameters.filter((p) => p.id && known.get(p.id)!.code !== p.code);
  for (const [i, p] of renamed.entries()) {
    await tx
      .update(labParameter)
      .set({ code: `TMP_${i}_${uuidv7().slice(-6).toUpperCase()}` })
      .where(eq(labParameter.id, p.id!));
  }

  for (const [i, p] of input.parameters.entries()) {
    const fields = {
      seq: (i + 1) * 10,
      code: p.code,
      name: p.name,
      section: p.section,
      unit: p.unit,
      resultType: p.resultType,
      decimals: p.decimals,
      options: p.resultType === 'option' ? p.options : [],
      formula: p.resultType === 'formula' ? p.formula : null,
      deltaPercent: p.deltaPercent,
    };
    let parameterId = p.id;
    if (!parameterId) {
      parameterId = uuidv7();
      changed = true;
      await tx.insert(labParameter).values({
        id: parameterId,
        facilityId: actor.facilityId,
        labTestId: input.testId,
        ...fields,
      });
    } else {
      const old = known.get(parameterId)!;
      const oldFields = {
        seq: (before.parameters.indexOf(old) + 1) * 10,
        code: old.code,
        name: old.name,
        section: old.section,
        unit: old.unit,
        resultType: old.resultType,
        decimals: old.decimals,
        options: old.options,
        formula: old.formula,
        deltaPercent: old.deltaPercent,
      };
      if (!same(fields, oldFields)) {
        changed = true;
        await tx.update(labParameter).set(fields).where(eq(labParameter.id, parameterId));
      }
    }

    const oldRanges = new Map((known.get(p.id ?? '')?.ranges ?? []).map((r) => [r.id, r]));
    const keptRanges = new Set(p.ranges.flatMap((r) => (r.id ? [r.id] : [])));
    const droppedRanges = [...oldRanges.keys()].filter((id) => !keptRanges.has(id));
    if (droppedRanges.length) {
      changed = true;
      await tx
        .update(labReferenceRange)
        .set(cancel)
        .where(inArray(labReferenceRange.id, droppedRanges));
    }
    for (const r of p.ranges) {
      const rf = {
        sex: r.sex,
        ageMinDays: r.ageMinDays,
        ageMaxDays: r.ageMaxDays,
        trimester: r.trimester,
        low: r.low,
        high: r.high,
        criticalLow: r.criticalLow,
        criticalHigh: r.criticalHigh,
        textRange: r.textRange,
      };
      if (!r.id) {
        changed = true;
        await tx.insert(labReferenceRange).values({
          id: uuidv7(),
          facilityId: actor.facilityId,
          parameterId,
          ...rf,
        });
      } else {
        const { id: _id, ...old } = oldRanges.get(r.id)!;
        if (!same(rf, old)) {
          changed = true;
          await tx.update(labReferenceRange).set(rf).where(eq(labReferenceRange.id, r.id));
        }
      }
    }
  }

  if (changed) {
    await tx
      .update(labTest)
      .set({ ...testFields, checkedBy: null, checkedAt: null })
      .where(eq(labTest.id, input.testId));
  }
  return { setup: (await getLabTestSetup(tx, actor.facilityId, input.testId))!, changed };
}

/** The pathologist confirms the setup as it stands (docs/32 §5). */
export async function markLabTestChecked(
  tx: Tx,
  actor: LabActor,
  testId: string,
  expectedVersion: string,
  now = new Date(),
): Promise<LabTestSetupView> {
  await lockTest(tx, actor, testId, expectedVersion);
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(labParameter)
    .where(and(eq(labParameter.labTestId, testId), eq(labParameter.status, 'active')))) as [
    { n: number },
  ];
  if (n === 0) throw new LabSetupError('lab.error.noParameters');
  await tx
    .update(labTest)
    .set({ checkedBy: actor.userId, checkedAt: now })
    .where(eq(labTest.id, testId));
  return (await getLabTestSetup(tx, actor.facilityId, testId))!;
}

// --- panels -----------------------------------------------------------------------------------

export interface LabPanelView {
  id: string;
  code: string;
  name: string;
  serviceId: string | null;
  serviceName: string | null;
  tests: { id: string; code: string; name: string }[];
}

export async function listLabPanels(q: Queryable, facilityId: string): Promise<LabPanelView[]> {
  const panels = await q
    .select({
      id: labPanel.id,
      code: labPanel.code,
      name: labPanel.name,
      serviceId: labPanel.serviceId,
      serviceName: service.name,
    })
    .from(labPanel)
    .leftJoin(service, eq(service.id, labPanel.serviceId))
    .where(and(eq(labPanel.facilityId, facilityId), eq(labPanel.status, 'active')))
    .orderBy(asc(labPanel.code));
  if (!panels.length) return [];
  const items = await q
    .select({
      panelId: labPanelItem.panelId,
      id: labTest.id,
      code: labTest.code,
      name: labTest.name,
    })
    .from(labPanelItem)
    .innerJoin(labTest, eq(labTest.id, labPanelItem.labTestId))
    .where(
      and(
        inArray(
          labPanelItem.panelId,
          panels.map((p) => p.id),
        ),
        eq(labPanelItem.status, 'active'),
        eq(labTest.status, 'active'),
      ),
    )
    .orderBy(asc(labPanelItem.seq));
  return panels.map((p) => ({
    ...p,
    tests: items
      .filter((i) => i.panelId === p.id)
      .map(({ id, code, name }) => ({ id, code, name })),
  }));
}

export async function saveLabPanel(
  tx: Tx,
  actor: LabActor,
  raw: unknown,
  now = new Date(),
): Promise<LabPanelView> {
  const input = labPanelSaveSchema.parse(raw);
  const tests = await tx
    .select({ id: labTest.id })
    .from(labTest)
    .where(
      and(
        inArray(labTest.id, input.testIds),
        eq(labTest.facilityId, actor.facilityId),
        eq(labTest.status, 'active'),
      ),
    );
  if (tests.length !== input.testIds.length) throw new LabSetupError('lab.error.testNotFound');
  if (input.serviceId) {
    const [s] = await tx
      .select({ id: service.id })
      .from(service)
      .where(
        and(
          eq(service.id, input.serviceId),
          eq(service.facilityId, actor.facilityId),
          eq(service.status, 'active'),
          eq(service.category, 'lab'),
        ),
      );
    if (!s) throw new LabSetupError('lab.error.serviceNotFound');
  }
  const [clash] = await tx
    .select({ id: labPanel.id })
    .from(labPanel)
    .where(
      and(
        eq(labPanel.facilityId, actor.facilityId),
        eq(labPanel.status, 'active'),
        sql`lower(${labPanel.code}) = lower(${input.code})`,
      ),
    );
  if (clash && clash.id !== input.id) throw new LabSetupError('lab.error.panelCodeTaken');

  let panelId = input.id;
  if (panelId) {
    const [old] = await tx
      .select({ id: labPanel.id })
      .from(labPanel)
      .where(
        and(
          eq(labPanel.id, panelId),
          eq(labPanel.facilityId, actor.facilityId),
          eq(labPanel.status, 'active'),
        ),
      )
      .for('update');
    if (!old) throw new LabSetupError('lab.error.notFound');
    await tx
      .update(labPanel)
      .set({ code: input.code, name: input.name, serviceId: input.serviceId })
      .where(eq(labPanel.id, panelId));
  } else {
    panelId = uuidv7();
    await tx.insert(labPanel).values({
      id: panelId,
      facilityId: actor.facilityId,
      code: input.code,
      name: input.name,
      serviceId: input.serviceId,
    });
  }

  const current = await tx
    .select({ id: labPanelItem.id, labTestId: labPanelItem.labTestId, seq: labPanelItem.seq })
    .from(labPanelItem)
    .where(and(eq(labPanelItem.panelId, panelId), eq(labPanelItem.status, 'active')));
  const byTest = new Map(current.map((c) => [c.labTestId, c]));
  const drop = current.filter((c) => !input.testIds.includes(c.labTestId)).map((c) => c.id);
  if (drop.length)
    await tx
      .update(labPanelItem)
      .set({
        status: 'cancelled',
        cancelReason: REMOVED,
        cancelledBy: actor.userId,
        cancelledAt: now,
      })
      .where(inArray(labPanelItem.id, drop));
  for (const [i, testId] of input.testIds.entries()) {
    const seq = (i + 1) * 10;
    const have = byTest.get(testId);
    if (!have)
      await tx
        .insert(labPanelItem)
        .values({ id: uuidv7(), facilityId: actor.facilityId, panelId, labTestId: testId, seq });
    else if (have.seq !== seq)
      await tx.update(labPanelItem).set({ seq }).where(eq(labPanelItem.id, have.id));
  }
  return (await listLabPanels(tx, actor.facilityId)).find((p) => p.id === panelId)!;
}

export async function cancelLabPanel(
  tx: Tx,
  actor: LabActor,
  panelId: string,
  reason: string,
  now = new Date(),
): Promise<void> {
  const res = await tx
    .update(labPanel)
    .set({ status: 'cancelled', cancelReason: reason, cancelledBy: actor.userId, cancelledAt: now })
    .where(
      and(
        eq(labPanel.id, panelId),
        eq(labPanel.facilityId, actor.facilityId),
        eq(labPanel.status, 'active'),
      ),
    )
    .returning({ id: labPanel.id });
  if (!res.length) throw new LabSetupError('lab.error.notFound');
}

/** Active lab billing services a panel may be priced as. */
export async function listLabServices(
  q: Queryable,
  facilityId: string,
): Promise<{ id: string; code: string; name: string }[]> {
  return q
    .select({ id: service.id, code: service.code, name: service.name })
    .from(service)
    .where(
      and(
        eq(service.facilityId, facilityId),
        eq(service.status, 'active'),
        eq(service.isActive, true),
        eq(service.category, 'lab'),
      ),
    )
    .orderBy(asc(service.name));
}
