/**
 * LAB-01: lab test setup (seeded lines and panels, save with diff, checked stamp, stale saves,
 * panels, audit). Real Postgres, synthetic data; ranges are illustrative, not clinical.
 */
import type { LabParameterInput, LabTestSetupSave } from '@hmis/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { auditLog, labParameter, labReferenceRange, labTest } from '../schema';
import { seedLabSetup } from '../seed/lab';
import { setupOpdFixture, type OpdFixture } from '../testing/opd';
import {
  cancelLabPanel,
  getLabTestSetup,
  LabSetupError,
  listLabPanels,
  listLabServices,
  listLabTestSetup,
  markLabTestChecked,
  saveLabPanel,
  saveLabTestSetup,
  type LabTestSetupView,
} from './lab-setup';

let fx: OpdFixture;
const testId = async (code: string) =>
  (
    await fx.t.app
      .select({ id: labTest.id })
      .from(labTest)
      .where(and(eq(labTest.facilityId, fx.f.facilityId), eq(labTest.code, code)))
  )[0]!.id;

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
});
afterAll(async () => {
  await fx.t.close();
});

const load = async (code: string) =>
  (await getLabTestSetup(fx.t.app, fx.f.facilityId, await testId(code)))!;

/** The setup as the screen would send it back, with edits applied by `edit`. */
function asInput(
  s: LabTestSetupView,
  edit: (ps: LabParameterInput[]) => LabParameterInput[] = (ps) => ps,
): LabTestSetupSave {
  return {
    testId: s.id,
    expectedUpdatedAt: s.version,
    sampleType: s.sampleType,
    container: s.container,
    method: s.method,
    tatHours: s.tatHours,
    isOutsourced: s.isOutsourced,
    outsourceLab: s.outsourceLab,
    parameters: edit(
      s.parameters.map((p) => ({
        ...p,
        ranges: p.ranges.map((r) => ({ ...r })),
      })),
    ),
  };
}

const save = (input: LabTestSetupSave) => fx.run((tx) => saveLabTestSetup(tx, fx.actor(), input));

describe('seed', () => {
  it('gives every seeded test result lines, multi-value tests their own, and is idempotent', async () => {
    const cbc = await load('CBC');
    expect(cbc.parameters.map((p) => p.code)).toEqual([
      'HB',
      'TLC',
      'NEUT',
      'LYMPH',
      'MONO',
      'EOS',
      'BASO',
      'PLT',
      'RBC',
      'PCV',
      'MCV',
      'MCH',
      'MCHC',
      'RDW',
    ]);
    expect(cbc.parameters.every((p) => p.ranges.length === 0 && p.unit === null)).toBe(true);
    const tsh = await load('TSH');
    expect(tsh.parameters.map((p) => [p.code, p.name, p.resultType])).toEqual([
      ['TSH', 'TSH', 'numeric'],
    ]);
    const lft = await load('LFT');
    expect(lft.parameters.find((p) => p.code === 'IBIL')?.formula).toBe('TBIL - DBIL');

    const list = await listLabTestSetup(fx.t.app, fx.f.facilityId);
    expect(list.every((t) => t.parameterCount > 0 && t.checkedAt === null)).toBe(true);
    expect(list.find((t) => t.code === 'CBC')?.missingRangeCount).toBe(14);

    const again = await fx.run((tx) => seedLabSetup(tx, fx.f.facilityId));
    expect(again).toEqual({ lab_parameter: 0, lab_panel: 0, lab_test_tube: 0 });
  });

  it('seeds the ANC, pre-op and thyroid panels', async () => {
    const panels = await listLabPanels(fx.t.app, fx.f.facilityId);
    expect(panels.map((p) => p.code)).toEqual(['ANC', 'PREOP', 'THYROID']);
    expect(panels.find((p) => p.code === 'THYROID')?.tests.map((t) => t.code)).toEqual([
      'TSH',
      'FT3-FT4',
    ]);
  });
});

describe('saveLabTestSetup', () => {
  it('saves units and ranges, reads them back, and reports no change for an identical save', async () => {
    const before = await load('HB');
    const { setup, changed } = await save(
      asInput({ ...before, sampleType: 'Blood', container: 'EDTA' }, ([hb]) => [
        {
          ...hb!,
          unit: 'g/dL',
          decimals: 1,
          ranges: [
            {
              id: null,
              sex: 'F',
              ageMinDays: 4380,
              ageMaxDays: null,
              trimester: null,
              low: 1.5,
              high: 2.5,
              criticalLow: 0.5,
              criticalHigh: null,
              textRange: null,
            },
            {
              id: null,
              sex: 'F',
              ageMinDays: 4380,
              ageMaxDays: null,
              trimester: 3,
              low: 1,
              high: 2,
              criticalLow: null,
              criticalHigh: null,
              textRange: null,
            },
          ],
        },
      ]),
    );
    expect(changed).toBe(true);
    expect(setup.container).toBe('EDTA');
    expect(setup.parameters[0]!.unit).toBe('g/dL');
    expect(setup.parameters[0]!.ranges.map((r) => [r.trimester, r.low, r.high])).toEqual([
      [3, 1, 2],
      [null, 1.5, 2.5],
    ]);
    expect(setup.version).not.toBe(before.version);

    const again = await save(asInput(setup));
    expect(again.changed).toBe(false);
    expect(again.setup.version).toBe(setup.version);
  });

  it('refuses a save based on an old version', async () => {
    const s = await load('ESR');
    await save(asInput(s, ([p]) => [{ ...p!, unit: 'mm/h' }]));
    await expect(save(asInput(s, ([p]) => [{ ...p!, unit: 'mm' }]))).rejects.toMatchObject({
      key: 'lab.error.stale',
    });
  });

  it('cancels removed lines and ranges instead of deleting, and keeps codes free for reuse', async () => {
    const s = await load('LIPID');
    const vldl = s.parameters.find((p) => p.code === 'VLDL')!;
    const withRange = (
      await save(
        asInput(s, (ps) =>
          ps.map((p) =>
            p.code === 'VLDL'
              ? {
                  ...p,
                  ranges: [
                    {
                      id: null,
                      sex: 'any',
                      ageMinDays: 0,
                      ageMaxDays: null,
                      trimester: null,
                      low: 1,
                      high: 2,
                      criticalLow: null,
                      criticalHigh: null,
                      textRange: null,
                    },
                  ],
                }
              : p,
          ),
        ),
      )
    ).setup;
    // Drop VLDL and rename LDL to VLDL in the same save.
    const { setup } = await save(
      asInput(withRange, (ps) =>
        ps
          .filter((p) => p.code !== 'VLDL')
          .map((p) => (p.code === 'LDL' ? { ...p, code: 'VLDL' } : p)),
      ),
    );
    expect(setup.parameters.map((p) => p.code)).toEqual(['TC', 'TG', 'HDL', 'VLDL']);
    const [old] = await fx.t.app
      .select({ status: labParameter.status, reason: labParameter.cancelReason })
      .from(labParameter)
      .where(eq(labParameter.id, vldl.id));
    expect(old).toEqual({ status: 'cancelled', reason: 'Removed from the test setup' });
    const ranges = await fx.t.app
      .select({ status: labReferenceRange.status })
      .from(labReferenceRange)
      .where(eq(labReferenceRange.parameterId, vldl.id));
    expect(ranges).toEqual([{ status: 'cancelled' }]);
  });

  it('adds a calculated line and rejects ids from another test', async () => {
    const s = await load('LIPID');
    const { setup } = await save(
      asInput(s, (ps) => [
        ...ps,
        {
          id: null,
          code: 'TC_HDL',
          name: 'TC / HDL ratio',
          section: null,
          unit: null,
          resultType: 'formula',
          decimals: 1,
          options: [],
          formula: 'TC / HDL',
          deltaPercent: null,
          ranges: [],
        },
      ]),
    );
    expect(setup.parameters.at(-1)).toMatchObject({ code: 'TC_HDL', formula: 'TC / HDL' });

    const other = await load('TSH');
    await expect(
      save(asInput(setup, (ps) => [...ps, { ...other.parameters[0]!, code: 'X' }])),
    ).rejects.toBeInstanceOf(LabSetupError);
  });

  it('is audited', async () => {
    const s = await load('UREA');
    await save(asInput(s, ([p]) => [{ ...p!, unit: 'mg/dL' }]));
    const [row] = await fx.t.app
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(and(eq(auditLog.tableName, 'lab_parameter'), eq(auditLog.rowId, s.parameters[0]!.id)));
    expect(row!.n).toBeGreaterThanOrEqual(2);
  });
});

describe('checked stamp', () => {
  it('records who checked and is cleared by the next change', async () => {
    const s = await load('CREAT');
    const checked = await fx.run((tx) => markLabTestChecked(tx, fx.actor(), s.id, s.version));
    expect(checked.checkedAt).not.toBeNull();
    expect(checked.checkedByName).toBeTruthy();

    const same = await save(asInput(checked));
    expect(same.setup.checkedAt).not.toBeNull();

    const edited = await save(asInput(checked, ([p]) => [{ ...p!, decimals: 2 }]));
    expect(edited.setup.checkedAt).toBeNull();
    expect(edited.setup.checkedByName).toBeNull();
  });

  it('refuses to check from an old version', async () => {
    const s = await load('URIC');
    await save(asInput(s, ([p]) => [{ ...p!, unit: 'mg/dL' }]));
    await expect(
      fx.run((tx) => markLabTestChecked(tx, fx.actor(), s.id, s.version)),
    ).rejects.toMatchObject({ key: 'lab.error.stale' });
  });
});

describe('panels', () => {
  it('creates, reorders, prices and cancels a panel', async () => {
    const [fbs, ppbs, hba1c] = await Promise.all([testId('FBS'), testId('PPBS'), testId('HBA1C')]);
    const created = await fx.run((tx) =>
      saveLabPanel(tx, fx.actor(), { code: 'sugar', name: 'Sugar profile', testIds: [fbs, ppbs] }),
    );
    expect(created.code).toBe('SUGAR');

    const svc = (await listLabServices(fx.t.app, fx.f.facilityId)).find(
      (x) => x.code === 'LAB-HBA1C',
    )!;
    const updated = await fx.run((tx) =>
      saveLabPanel(tx, fx.actor(), {
        id: created.id,
        code: 'SUGAR',
        name: 'Sugar profile',
        serviceId: svc.id,
        testIds: [hba1c, fbs],
      }),
    );
    expect(updated.tests.map((t) => t.code)).toEqual(['HBA1C', 'FBS']);
    expect(updated.serviceName).toBe(svc.name);

    await expect(
      fx.run((tx) =>
        saveLabPanel(tx, fx.actor(), { code: 'ANC', name: 'Duplicate', testIds: [fbs, ppbs] }),
      ),
    ).rejects.toMatchObject({ key: 'lab.error.panelCodeTaken' });

    await fx.run((tx) => cancelLabPanel(tx, fx.actor(), created.id, 'Not used'));
    expect((await listLabPanels(fx.t.app, fx.f.facilityId)).some((p) => p.id === created.id)).toBe(
      false,
    );
  });
});
