/**
 * OPD-08: Rx templates (keep, list, cancel, link to the saved Rx) and predictive entry (the
 * doctor's dosing habits in the drug search, frequent diagnoses). Real Postgres, synthetic data.
 */
import type { SaveRxInput, SaveRxTemplateInput } from '@hmis/shared';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { auditLog, drug, prescription, rxTemplate, service } from '../schema';
import { IST, setupOpdFixture, type OpdFixture } from '../testing/opd';
import { markSeen, sendIn } from './queue';
import { attachRxScan, rxContext, saveRx, searchDrugs } from './rx';
import {
  cancelRxTemplate,
  listRxTemplates,
  RxTemplateError,
  saveRxTemplate,
  sheetRxTemplates,
} from './rx-templates';
import { issueToken } from './visits';

let fx: OpdFixture;
let day = 0;
const ids = {} as Record<'pcm' | 'folic' | 'cbc' | 'consult', string>;

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  const drugId = async (name: string, strength: string) =>
    (
      await fx.t.app
        .select({ id: drug.id })
        .from(drug)
        .where(
          and(
            eq(drug.facilityId, fx.f.facilityId),
            eq(drug.brandName, name),
            eq(drug.strength, strength),
          ),
        )
    )[0]!.id;
  const svc = async (code: string) =>
    (
      await fx.t.app
        .select({ id: service.id })
        .from(service)
        .where(and(eq(service.facilityId, fx.f.facilityId), eq(service.code, code)))
    )[0]!.id;
  ids.pcm = await drugId('Paracetamol', '650 mg');
  ids.folic = await drugId('Folic acid', '5 mg');
  ids.cbc = await svc('LAB-CBC');
  ids.consult = await svc('CONS-GYN-NEW');
});
afterAll(async () => {
  await fx.t.close();
});

const nextAt = () => {
  day += 1;
  return IST(`2028-08-${String(day).padStart(2, '0')}T10:00:00`);
};

async function seenVisit(at: Date, doctorId = fx.doctorA) {
  const pid = await fx.newPatient();
  const v = await fx.visit({ patientId: pid, doctorId }, at);
  const tok = v.tokenId
    ? { tokenId: v.tokenId }
    : await fx.run((tx) => issueToken(tx, fx.actor(), v.encounterId, 'manual_fee_pending', at));
  await fx.run((tx) => sendIn(tx, fx.actor(), tok.tokenId, at));
  await fx.run((tx) => markSeen(tx, fx.actor(), tok.tokenId, at));
  const { documentId } = await fx.run((tx) =>
    attachRxScan(
      tx,
      fx.actor(),
      {
        encounterId: v.encounterId,
        replacesDocumentId: null,
        file: { relPath: `x/${uuidv7()}.jpg`, sizeBytes: 10, sha256: 'c'.repeat(64) },
      },
      at,
    ),
  );
  return { encounterId: v.encounterId, documentId };
}

const item = (over: Partial<SaveRxInput['items'][number]> = {}): SaveRxInput['items'][number] => ({
  drugId: ids.folic,
  drugName: 'Folic acid 5 mg',
  form: 'tab',
  doseText: null,
  frequencyCode: null,
  pattern: '0-0-1',
  timing: 'af',
  route: null,
  durationValue: 1,
  durationUnit: 'm',
  quantity: null,
  instructionsEn: null,
  instructionsHi: null,
  sourceLine: null,
  ...over,
});

/** A template row: the Rx row without its quantity, typed text and source line. */
const itemT = (over: Partial<SaveRxInput['items'][number]> = {}) => {
  const { quantity: _q, instructionsEn: _e, sourceLine: _s, ...rest } = item(over);
  return rest;
};

const template = (over: Partial<SaveRxTemplateInput> = {}): SaveRxTemplateInput => ({
  code: 'ANC2',
  name: 'ANC 2nd trimester',
  doctorId: fx.doctorA,
  showOnSheet: true,
  body: {
    items: [itemT()],
    orderServiceIds: [ids.cbc],
    advice: ['Iron-rich diet'],
    diagnosis: 'ANC',
    followUpDays: 28,
  },
  ...over,
});

const errKey = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof RxTemplateError ? e.key : String(e)),
  );

describe('Rx templates (OPD-08)', () => {
  it('saves, lists the doctor’s own before shared ones, and keeps codes unique', async () => {
    const a = await fx.run((tx) => saveRxTemplate(tx, fx.actor(), template()));
    expect(a.code).toBe('ANC2');
    await fx.run((tx) =>
      saveRxTemplate(
        tx,
        fx.actor(),
        template({ code: 'all1', name: 'Shared set', doctorId: null, showOnSheet: false }),
      ),
    );
    await fx.run((tx) =>
      saveRxTemplate(
        tx,
        fx.actor(),
        template({ code: 'B1', name: 'Doctor B set', doctorId: fx.doctorB }),
      ),
    );
    const forA = await fx.run((tx) => listRxTemplates(tx, fx.f.facilityId, fx.doctorA));
    expect(forA.map((t) => t.code)).toEqual(['ANC2', 'ALL1']);
    expect(forA[0]!.services.map((s) => s.id)).toEqual([ids.cbc]);
    expect(forA[0]!.inactiveDrugIds).toEqual([]);
    const all = await fx.run((tx) => listRxTemplates(tx, fx.f.facilityId, null));
    expect(all.map((t) => t.code).sort()).toEqual(['ALL1', 'ANC2', 'B1']);
    // Only the sheet-marked ones of that doctor (or shared) print on the sheet.
    const sheet = await fx.run((tx) => sheetRxTemplates(tx, fx.f.facilityId, fx.doctorA));
    expect(sheet.map((t) => t.code)).toEqual(['ANC2']);

    expect(
      await errKey(
        fx.run((tx) => saveRxTemplate(tx, fx.actor(), template({ code: 'anc2', name: 'Other' }))),
      ),
    ).toBe('rxTemplate.codeTaken');
  });

  it('replaces a template in place (audited) and cancels it with a reason', async () => {
    const { id } = await fx.run((tx) =>
      saveRxTemplate(tx, fx.actor(), template({ code: 'PCOS', name: 'PCOS' })),
    );
    await fx.run((tx) =>
      saveRxTemplate(tx, fx.actor(), template({ id, code: 'PCOS', name: 'PCOS (new)' })),
    );
    const [row] = await fx.t.app.select().from(rxTemplate).where(eq(rxTemplate.id, id));
    expect(row!.name).toBe('PCOS (new)');
    const audits = await fx.t.owner
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.tableName, 'rx_template'), eq(auditLog.rowId, id)));
    expect(audits.length).toBeGreaterThanOrEqual(2);

    await fx.run((tx) =>
      cancelRxTemplate(tx, fx.actor(), { id, reason: 'Doctor stopped it' }, nextAt()),
    );
    const list = await fx.run((tx) => listRxTemplates(tx, fx.f.facilityId, fx.doctorA));
    expect(list.map((t) => t.code)).not.toContain('PCOS');
    // The code is free again once the old one is cancelled.
    await fx.run((tx) => saveRxTemplate(tx, fx.actor(), template({ code: 'PCOS', name: 'PCOS' })));
    expect(
      await errKey(
        fx.run((tx) => cancelRxTemplate(tx, fx.actor(), { id, reason: 'again' }, nextAt())),
      ),
    ).toBe('rxTemplate.notFound');
  });

  it('refuses drugs and services that are not in the master or not orderable', async () => {
    expect(
      await errKey(
        fx.run((tx) =>
          saveRxTemplate(
            tx,
            fx.actor(),
            template({
              code: 'X1',
              body: { items: [itemT({ drugId: uuidv7() })] },
            }),
          ),
        ),
      ),
    ).toBe('rxTemplate.drugNotFound');
    expect(
      await errKey(
        fx.run((tx) =>
          saveRxTemplate(
            tx,
            fx.actor(),
            template({ code: 'X2', body: { orderServiceIds: [ids.consult] } }),
          ),
        ),
      ),
    ).toBe('rxTemplate.orderNotOrderable');
  });

  it('shows a deactivated drug as inactive (applied as free text) instead of hiding the set', async () => {
    const { id } = await fx.run((tx) =>
      saveRxTemplate(
        tx,
        fx.actor(),
        template({
          code: 'PCM',
          name: 'Fever',
          body: { items: [itemT({ drugId: ids.pcm, drugName: 'Paracetamol 650 mg' })] },
        }),
      ),
    );
    await fx.t.owner.update(drug).set({ isActive: false }).where(eq(drug.id, ids.pcm));
    try {
      const list = await fx.run((tx) => listRxTemplates(tx, fx.f.facilityId, fx.doctorA));
      expect(list.find((t) => t.id === id)!.inactiveDrugIds).toEqual([ids.pcm]);
    } finally {
      await fx.t.owner.update(drug).set({ isActive: true }).where(eq(drug.id, ids.pcm));
    }
  });

  it('links the applied template to the saved Rx and ships templates in the screen context', async () => {
    const at = nextAt();
    const v = await seenVisit(at);
    const ctx = await fx.run((tx) => rxContext(tx, fx.f.facilityId, v.encounterId, at));
    const anc2 = ctx.templates.find((t) => t.code === 'ANC2')!;
    expect(anc2).toBeDefined();
    const r = await fx.run((tx) =>
      saveRx(
        tx,
        fx.actor(),
        {
          encounterId: v.encounterId,
          idempotencyKey: uuidv7(),
          scanDocumentId: v.documentId,
          items: [item()],
          orders: [],
          rxTemplateId: anc2.id,
        },
        at,
        () => 0.99,
      ),
    );
    const [rx] = await fx.t.app
      .select({ t: prescription.rxTemplateId })
      .from(prescription)
      .where(eq(prescription.id, r.prescriptionId));
    expect(rx!.t).toBe(anc2.id);
  });
});

describe('predictive entry (OPD-08)', () => {
  it('returns the doctor’s usual ways of writing a drug, most frequent first, and only theirs', async () => {
    const write = async (over: Partial<SaveRxInput['items'][number]>, doctorId = fx.doctorA) => {
      const at = nextAt();
      const v = await seenVisit(at, doctorId);
      await fx.run((tx) =>
        saveRx(
          tx,
          fx.actor(),
          {
            encounterId: v.encounterId,
            idempotencyKey: uuidv7(),
            scanDocumentId: v.documentId,
            items: [item({ drugId: ids.pcm, drugName: 'Paracetamol 650 mg', ...over })],
            orders: [],
            note: { diagnosis: 'Viral fever' },
          },
          at,
          () => 0.99,
        ),
      );
      return v.encounterId;
    };
    await write({ pattern: '1-1-1', timing: 'af', durationValue: 3, durationUnit: 'd' });
    await write({ pattern: '1-1-1', timing: 'af', durationValue: 3, durationUnit: 'd' });
    const last = await write({
      pattern: '1-0-1',
      timing: 'af',
      durationValue: 5,
      durationUnit: 'd',
    });
    // Another doctor's habit never shows for doctor A.
    await write(
      { pattern: '0-0-1', timing: null, durationValue: 2, durationUnit: 'd' },
      fx.doctorB,
    );
    await write(
      { pattern: '0-0-1', timing: null, durationValue: 2, durationUnit: 'd' },
      fx.doctorB,
    );
    await write(
      { pattern: '0-0-1', timing: null, durationValue: 2, durationUnit: 'd' },
      fx.doctorB,
    );

    const hits = await fx.run((tx) => searchDrugs(tx, fx.f.facilityId, last, { q: 'paracetamol' }));
    const pcm = hits.find((h) => h.id === ids.pcm)!;
    expect(pcm.habits.map((h) => [h.pattern, h.durationValue, h.uses])).toEqual([
      ['1-1-1', 3, 2],
      ['1-0-1', 5, 1],
    ]);
    const ctx = await fx.run((tx) => rxContext(tx, fx.f.facilityId, last, nextAt()));
    expect(ctx.diagnosisSuggestions[0]).toBe('Viral fever');
  });
});
