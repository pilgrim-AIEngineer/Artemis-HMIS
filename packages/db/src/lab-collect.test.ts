/**
 * LAB-02: sample collection — the payment gate (paid, emergency, written reason), one lab number
 * per visit with a letter per tube, tube grouping, desk-billed tests getting an order, panels,
 * rejection and redraw, audit. Real Postgres, synthetic data.
 */
import { rupeesToPaise, type TenderInput } from '@hmis/shared';
import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { auditLog, billLine, clinicalOrder, labOrderItem, labTest, service } from '../schema';
import { IST, setupOpdFixture, type OpdFixture } from '../testing/opd';
import { addBillLine, addOrdersToBill, collectPayment, getBillView } from './billing';
import {
  collectLabSample,
  getLabVisit,
  LabCollectError,
  labCollectionWorklist,
  rejectLabSample,
  type LabVisitView,
} from './lab-collect';
import { saveLabPanel } from './lab-setup';
import { setServiceRate } from './masters';

let fx: OpdFixture;
const svc = {} as Record<'cbc' | 'hb' | 'tsh' | 'rbs' | 'anc' | 'unlinked', string>;
const AT = IST('2028-06-10T10:00:00');
const actor = () => ({ ...fx.actor(), workstationId: fx.f.workstationId });

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  const byCode = async (code: string) =>
    (
      await fx.t.app
        .select({ id: service.id })
        .from(service)
        .where(and(eq(service.facilityId, fx.f.facilityId), eq(service.code, code)))
    )[0]!.id;
  svc.cbc = await byCode('LAB-CBC');
  svc.hb = await byCode('LAB-HB');
  svc.tsh = await byCode('LAB-TSH');
  svc.rbs = await byCode('LAB-RBS');
  // A service priced as the whole ANC profile, and one linked to no test at all.
  for (const [key, code] of [
    ['anc', 'T-LAB-ANC'],
    ['unlinked', 'T-LAB-NONE'],
  ] as const) {
    svc[key] = uuidv7();
    await fx.run((tx) =>
      tx.insert(service).values({
        id: svc[key],
        facilityId: fx.f.facilityId,
        code,
        name: key === 'anc' ? 'ANC profile' : 'Unlinked lab service',
        category: 'lab',
        sacCode: '999316',
        isExempt: true,
      }),
    );
  }
  for (const id of Object.values(svc)) {
    await fx.run((tx) =>
      setServiceRate(tx, {
        facilityId: fx.f.facilityId,
        serviceId: id,
        tariffId: fx.m.defaultTariffId,
        ratePaise: rupeesToPaise(200),
        effectiveFrom: '2026-01-01',
      }),
    );
  }
  const testIds = async (codes: string[]) =>
    Promise.all(
      codes.map(
        async (c) =>
          (
            await fx.t.app
              .select({ id: labTest.id })
              .from(labTest)
              .where(and(eq(labTest.facilityId, fx.f.facilityId), eq(labTest.code, c)))
          )[0]!.id,
      ),
    );
  const panelTests = await testIds(['HB', 'HIV', 'URINE-RM']);
  await fx.run((tx) =>
    saveLabPanel(tx, fx.actor(), {
      code: 'ANCX',
      name: 'ANC profile (priced)',
      serviceId: svc.anc,
      testIds: panelTests,
    }),
  );
});
afterAll(async () => {
  await fx.t.close();
});

/** A visit of a new patient with lab orders as Rx transcription places them. */
async function visitWithOrders(
  services: string[],
  over: { priority?: 'emergency' | 'labour' } = {},
  at = AT,
) {
  const v = await fx.visit({ patientId: await fx.newPatient(), ...over }, at);
  const orderIds: string[] = [];
  for (const serviceId of services) {
    const [s] = await fx.t.app
      .select({ labTestId: service.linkedLabTestId })
      .from(service)
      .where(eq(service.id, serviceId));
    const id = uuidv7();
    await fx.run(async (tx) =>
      tx.insert(clinicalOrder).values({
        id,
        facilityId: fx.f.facilityId,
        encounterId: v.encounterId,
        patientId: (
          await tx.execute<{ patient_id: string }>(
            sql`select patient_id from encounter where id = ${v.encounterId}`,
          )
        ).rows[0]!.patient_id,
        kind: 'lab',
        serviceId,
        labTestId: s!.labTestId,
        enteredBy: fx.actor().userId,
      }),
    );
    orderIds.push(id);
  }
  return { ...v, orderIds };
}

/** Puts the visit's orders on its bill and pays it in full (which finalises it). */
async function billAndPay(billId: string, orderIds: string[], extraServices: string[] = []) {
  if (orderIds.length) {
    await fx.run((tx) =>
      addOrdersToBill(tx, actor(), { billId, orderIds, idempotencyKey: uuidv7() }, AT),
    );
  }
  for (const serviceId of extraServices) {
    await fx.run((tx) =>
      addBillLine(tx, actor(), { billId, serviceId, qty: '1', idempotencyKey: uuidv7() }, AT),
    );
  }
  const b = (await getBillView(fx.t.app, fx.f.facilityId, billId))!;
  const tenders: TenderInput[] = [{ mode: 'cash', amountPaise: b.balancePaise }];
  await fx.run((tx) =>
    collectPayment(tx, actor(), { billId, tenders, idempotencyKey: uuidv7() }, AT, {
      mayFinalize: true,
    }),
  );
}

const visit = async (encounterId: string) =>
  (await getLabVisit(fx.t.app, fx.f.facilityId, encounterId))!;
const pendingFor = (v: LabVisitView, code: string) =>
  v.pending.find((t) => t.tests.some((x) => x.code === code))!;
const collect = (v: LabVisitView, codes: string[], overrideReason?: string, at = AT) => {
  const items = v.pending
    .flatMap((t) => t.tests)
    .filter((t) => codes.includes(t.code))
    .map((t) => ({ clinicalOrderId: t.clinicalOrderId, labTestId: t.labTestId }));
  return fx.run((tx) =>
    collectLabSample(tx, fx.actor(), { encounterId: v.encounterId, items, overrideReason }, at),
  );
};
async function errorKey(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof LabCollectError) return e.key;
    throw e;
  }
  throw new Error('expected an error');
}
const worklistRow = async (encounterId: string, at = AT) =>
  (await labCollectionWorklist(fx.t.app, fx.f.facilityId, at)).find(
    (r) => r.encounterId === encounterId,
  );

describe('payment gate', () => {
  it('holds an unpaid OPD order until paid, unless a reason is written', async () => {
    const v = await visitWithOrders([svc.hb]);
    expect((await worklistRow(v.encounterId))?.bucket).toBe('payment');
    const before = await visit(v.encounterId);
    expect(pendingFor(before, 'HB').tests[0]!.basis).toBeNull();
    expect(await errorKey(collect(before, ['HB']))).toBe('lab.error.notPaid');

    const r = await collect(before, ['HB'], 'Doctor asked for it before the bill');
    expect(r.label).toMatch(/^\d+-A$/);
    const [item] = await fx.t.app
      .select()
      .from(labOrderItem)
      .where(eq(labOrderItem.clinicalOrderId, v.orderIds[0]!));
    expect(item).toMatchObject({
      collectBasis: 'override',
      overrideReason: 'Doctor asked for it before the bill',
      state: 'collected',
    });
    // The order was never billed: it stays `ordered` so the desk can still bill it.
    const [o] = await fx.t.app
      .select({ status: clinicalOrder.status })
      .from(clinicalOrder)
      .where(eq(clinicalOrder.id, v.orderIds[0]!));
    expect(o!.status).toBe('ordered');
    expect(r.visit.tubes[0]!.overrideReason).toBe('Doctor asked for it before the bill');
  });

  it('lets emergency and labour visits be collected before payment', async () => {
    for (const priority of ['emergency', 'labour'] as const) {
      const v = await visitWithOrders([svc.hb], { priority });
      const lv = await visit(v.encounterId);
      expect(lv.emergency).toBe(true);
      expect(pendingFor(lv, 'HB').tests[0]!.basis).toBe('emergency');
      expect((await worklistRow(v.encounterId))?.bucket).toBe('ready');
      const r = await collect(lv, ['HB']);
      expect(r.visit.pending).toEqual([]);
    }
  });
});

describe('collection', () => {
  it('gives the visit one lab number and a letter per tube, grouped by tube type', async () => {
    const v = await visitWithOrders([svc.cbc, svc.tsh, svc.rbs]);
    await billAndPay(v.billId, v.orderIds);
    const lv = await visit(v.encounterId);
    expect(lv.labNumber).toBeNull();
    expect(lv.pending.map((t) => t.container).sort()).toEqual(['EDTA', 'Fluoride', 'Plain / SST']);
    expect(lv.pending.every((t) => t.tests.every((x) => x.basis === 'paid'))).toBe(true);
    expect((await worklistRow(v.encounterId))?.bucket).toBe('ready');

    expect(await errorKey(collect(lv, ['CBC', 'TSH']))).toBe('lab.error.mixedTubes');

    const a = await collect(lv, ['CBC']);
    const b = await collect(a.visit, ['TSH']);
    const seq = a.visit.labSeq!;
    expect(a.label).toBe(`${seq}-A`);
    expect(b.label).toBe(`${seq}-B`);
    expect(b.visit.labNumber).toMatch(/^LB\/\d\d-\d\d\/0*\d+$/);
    expect(b.visit.tubes.map((t) => [t.letter, t.container, t.tests.map((x) => x.code)])).toEqual([
      ['A', 'EDTA', ['CBC']],
      ['B', 'Plain / SST', ['TSH']],
    ]);
    expect(await errorKey(collect(lv, ['CBC']))).toBe('lab.error.alreadyCollected');

    const [cbc] = await fx.t.app
      .select({ status: clinicalOrder.status })
      .from(clinicalOrder)
      .where(eq(clinicalOrder.id, v.orderIds[0]!));
    expect(cbc!.status).toBe('in_progress');

    // RBS still to go; once it is in, the visit shows as collected today.
    expect((await worklistRow(v.encounterId))?.ready).toBe(1);
    await collect(b.visit, ['RBS']);
    const done = await worklistRow(v.encounterId);
    expect(done).toMatchObject({ bucket: 'done', collected: 3, labSeq: seq });
    // Fully collected visits of earlier days drop off the list.
    expect(await worklistRow(v.encounterId, IST('2028-06-11T10:00:00'))).toBeUndefined();
  });

  it('gives a lab test charged at the desk its own order on finalise', async () => {
    const v = await fx.visit({ patientId: await fx.newPatient() }, AT);
    await billAndPay(v.billId, [], [svc.hb]);
    const orders = await fx.t.app
      .select()
      .from(clinicalOrder)
      .where(eq(clinicalOrder.encounterId, v.encounterId));
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ kind: 'lab', status: 'billed', serviceId: svc.hb });
    const [line] = await fx.t.app
      .select({ orderId: billLine.clinicalOrderId })
      .from(billLine)
      .where(and(eq(billLine.billId, v.billId), eq(billLine.serviceId, svc.hb)));
    expect(line!.orderId).toBe(orders[0]!.id);
    expect((await worklistRow(v.encounterId))?.bucket).toBe('ready');
  });

  it('links an unbilled order rather than making a second one', async () => {
    const v = await visitWithOrders([svc.hb]);
    // The cashier adds the test by hand instead of ticking the order.
    await billAndPay(v.billId, [], [svc.hb]);
    const orders = await fx.t.app
      .select()
      .from(clinicalOrder)
      .where(eq(clinicalOrder.encounterId, v.encounterId));
    expect(orders.map((o) => [o.id, o.status])).toEqual([[v.orderIds[0], 'billed']]);
  });

  it('expands a panel order into its tests, by tube', async () => {
    const v = await visitWithOrders([]);
    const id = uuidv7();
    await fx.run(async (tx) => {
      const [e] = (
        await tx.execute<{ patient_id: string }>(
          sql`select patient_id from encounter where id = ${v.encounterId}`,
        )
      ).rows;
      await tx.insert(clinicalOrder).values({
        id,
        facilityId: fx.f.facilityId,
        encounterId: v.encounterId,
        patientId: e!.patient_id,
        kind: 'lab',
        serviceId: svc.anc,
        enteredBy: fx.actor().userId,
      });
    });
    await billAndPay(v.billId, [id]);
    const lv = await visit(v.encounterId);
    const tests = lv.pending.flatMap((t) => t.tests);
    expect(tests.map((t) => t.code).sort()).toEqual(['HB', 'HIV', 'URINE-RM']);
    expect(tests.every((t) => t.panelName === 'ANC profile' && t.clinicalOrderId === id)).toBe(
      true,
    );
    expect(lv.pending).toHaveLength(3);
  });

  it('lists an ordered service that is linked to no lab test', async () => {
    const v = await visitWithOrders([svc.unlinked]);
    const lv = await visit(v.encounterId);
    expect(lv.unlinked).toEqual(['Unlinked lab service']);
    expect(lv.pending).toEqual([]);
    expect((await worklistRow(v.encounterId))?.unlinked).toBe(1);
  });
});

describe('rejection', () => {
  it('keeps the rejected tube and redraws its tests into a new one without a payment check', async () => {
    const v = await visitWithOrders([svc.cbc]);
    await billAndPay(v.billId, v.orderIds);
    const a = await collect(await visit(v.encounterId), ['CBC']);

    const after = await fx.run((tx) =>
      rejectLabSample(
        tx,
        fx.actor(),
        { sampleId: a.sampleId, reason: 'haemolysed', note: null },
        IST('2028-06-10T10:30:00'),
      ),
    );
    expect(after.tubes[0]).toMatchObject({ state: 'rejected', reject: { reason: 'haemolysed' } });
    expect(pendingFor(after, 'CBC').tests[0]!.recollect).toBe(true);
    expect((await worklistRow(v.encounterId))?.bucket).toBe('recollect');
    await expect(
      fx.run((tx) =>
        rejectLabSample(tx, fx.actor(), { sampleId: a.sampleId, reason: 'other' }, AT),
      ),
    ).rejects.toThrow();
    expect(
      await errorKey(
        fx.run((tx) =>
          rejectLabSample(tx, fx.actor(), { sampleId: a.sampleId, reason: 'clotted' }, AT),
        ),
      ),
    ).toBe('lab.error.sampleNotCollected');

    const b = await collect(after, ['CBC'], undefined, IST('2028-06-10T10:40:00'));
    expect(b.label).toBe(`${a.visit.labSeq}-B`);
    const tubes = b.visit.tubes;
    expect(tubes.map((t) => [t.letter, t.state, t.replacesLetter, t.replacedByLetter])).toEqual([
      ['A', 'rejected', null, 'B'],
      ['B', 'collected', 'A', null],
    ]);
    expect(tubes[1]!.tests.map((t) => t.code)).toEqual(['CBC']);

    // Who collected and rejected is in the audit log.
    const audit = await fx.t.app
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.tableName, 'lab_sample'), eq(auditLog.rowId, a.sampleId)));
    expect(audit.map((r) => r.action).sort()).toEqual(['I', 'U']);
  });
});
