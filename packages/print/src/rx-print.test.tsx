/**
 * OPD-09 typed prescription and the OPD-08 additions to the OPD sheet (Rx-set ticks, last visit's
 * diagnosis and drugs). Synthetic patients only. Set `HMIS_PRINT_SAMPLES_DIR` to also write the
 * rendered HTML there for a visual check.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  attachRxScan,
  createPregnancy,
  issueToken,
  markSeen,
  saveRx,
  saveRxTemplate,
  sendIn,
} from '@hmis/db';
import { createPregnancySchema } from '@hmis/shared';
import { drug, encounter, patient, service } from '@hmis/db/schema';
import { IST, setupOpdFixture, type OpdFixture } from '@hmis/db/testing/opd';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { embeddedFontCss } from './node';
import { renderPrintHtml } from './render';
import { durationEn, howToTakeEn, preparePrintDocument, weekdayOf } from './server';
import { OPD_SHEET_TEMPLATE, RX_PRINT_TEMPLATE } from './templates/meta';

let fx: OpdFixture;
let patientId: string;
let firstEncounter: string;
let prescriptionId: string;

const sample = (name: string, html: string) => {
  const dir = process.env.HMIS_PRINT_SAMPLES_DIR;
  if (dir) writeFileSync(join(dir, name), html);
};

async function seen(at: Date) {
  const v = await fx.visit({ patientId, doctorId: fx.doctorA }, at);
  const tok = v.tokenId
    ? { tokenId: v.tokenId }
    : await fx.run((tx) => issueToken(tx, fx.actor(), v.encounterId, 'manual_fee_pending', at));
  await fx.run((tx) => sendIn(tx, fx.actor(), tok.tokenId, at));
  await fx.run((tx) => markSeen(tx, fx.actor(), tok.tokenId, at));
  return v.encounterId;
}

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  patientId = await fx.newPatient();
  await fx.t.app
    .update(patient)
    .set({ firstName: 'Sunita', lastName: 'Verma', nameHi: 'सुनीता वर्मा', dob: '1998-04-02' })
    .where(eq(patient.id, patientId));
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
  const folic = await drugId('Folic acid', '5 mg');
  const pcm = await drugId('Paracetamol', '650 mg');
  const cbc = await svc('LAB-CBC');

  const at = IST('2028-06-02T10:15:00');
  firstEncounter = await seen(at);
  const { documentId } = await fx.run((tx) =>
    attachRxScan(
      tx,
      fx.actor(),
      {
        encounterId: firstEncounter,
        replacesDocumentId: null,
        file: { relPath: `x/${uuidv7()}.jpg`, sizeBytes: 10, sha256: 'b'.repeat(64) },
      },
      at,
    ),
  );
  const r = await fx.run((tx) =>
    saveRx(
      tx,
      fx.actor(),
      {
        encounterId: firstEncounter,
        idempotencyKey: uuidv7(),
        scanDocumentId: documentId,
        items: [
          {
            drugId: folic,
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
            sourceLine: 'folic 0-0-1 af 1m',
          },
          {
            drugId: pcm,
            drugName: 'Paracetamol 650 mg',
            form: 'tab',
            doseText: null,
            frequencyCode: 'SOS',
            pattern: null,
            timing: 'af',
            route: null,
            durationValue: null,
            durationUnit: null,
            quantity: 6,
            instructionsEn: null,
            instructionsHi: null,
            sourceLine: 'pcm 650 sos af',
          },
        ],
        orders: [{ serviceId: cbc }],
        note: {
          complaints: ['Weakness'],
          diagnosis: 'Anaemia, mild',
          advice: ['Iron-rich diet'],
        },
        followUpDate: '2028-07-02',
      },
      at,
      () => 0.99,
    ),
  );
  prescriptionId = r.prescriptionId;
  await fx.run((tx) =>
    saveRxTemplate(tx, fx.actor(), {
      code: 'anaem',
      name: 'Anaemia (mild)',
      doctorId: fx.doctorA,
      showOnSheet: true,
      body: { items: [], orderServiceIds: [cbc], advice: ['Iron-rich diet'] },
    }),
  );
  await fx.run((tx) =>
    saveRxTemplate(tx, fx.actor(), {
      code: 'HIDDEN',
      name: 'Not on the sheet',
      doctorId: null,
      showOnSheet: false,
      body: { items: [], followUpDays: 7 },
    }),
  );
});
afterAll(async () => {
  await fx.t.close();
});

const prepare = (template: string, entityId: string) =>
  preparePrintDocument({
    db: fx.t.app,
    facilityId: fx.f.facilityId,
    template,
    entityId,
    copyNo: 1,
    printedAt: IST('2028-06-02T11:00:00'),
    printedByName: 'Asha Singh',
  });

describe('typed prescription print (OPD-09)', () => {
  it('prints rows with Hindi instructions, tests, advice, follow-up and who typed it', async () => {
    const doc = (await prepare(RX_PRINT_TEMPLATE, prescriptionId))!;
    expect(doc.template.paper).toBe('a5');
    expect(doc.meta.docRef).toBe(`E:${firstEncounter}`);
    const html = renderPrintHtml(doc, embeddedFontCss());
    sample('rx-print.html', html);
    expect(html).toContain('Sunita Verma');
    expect(html).toContain('Folic acid 5 mg');
    expect(html).toContain('0-0-1 · after food');
    expect(html).toContain('1 month');
    expect(html).toContain('खाने के बाद'); // Hindi instruction line
    expect(html).toContain('Anaemia, mild');
    expect(html).toContain('Iron-rich diet');
    expect(html).toContain('02-Jul-2028');
    expect(html).toContain('रविवार / Sunday');
    expect(html).toMatch(/Typed by/);
    expect(html).not.toContain('SUPERSEDED');
  });

  it('is not printed for a restricted visit', async () => {
    await fx.t.owner
      .update(encounter)
      .set({ isRestricted: true })
      .where(eq(encounter.id, firstEncounter));
    try {
      expect(await prepare(RX_PRINT_TEMPLATE, prescriptionId)).toBeNull();
    } finally {
      await fx.t.owner
        .update(encounter)
        .set({ isRestricted: false })
        .where(eq(encounter.id, firstEncounter));
    }
  });

  it('formats the how-to-take cell, duration and weekday', () => {
    expect(
      howToTakeEn({
        doseText: '5 ml',
        pattern: null,
        frequencyCode: 'TDS',
        timing: 'bf',
        route: 'oral',
      }),
    ).toBe('5 ml · TDS · before food');
    expect(
      howToTakeEn({
        doseText: null,
        pattern: '0-0-1',
        frequencyCode: null,
        timing: null,
        route: 'pv',
      }),
    ).toBe('0-0-1 · vaginal');
    expect(durationEn(1, 'w')).toBe('1 week');
    expect(durationEn(3, 'm')).toBe('3 months');
    expect(durationEn(null, null)).toBeNull();
    expect(weekdayOf('2028-02-29')).toEqual({ hi: 'मंगलवार', en: 'Tuesday' });
  });
});

describe('OPD sheet additions (OPD-08, REG-06)', () => {
  it('shows the last visit’s diagnosis and drugs, Rx-set tick boxes and follow-up ticks', async () => {
    const next = await seen(IST('2028-07-02T09:40:00'));
    const doc = (await prepare(OPD_SHEET_TEMPLATE, next))!;
    const html = renderPrintHtml(doc, embeddedFontCss());
    sample('opd-sheet.html', html);
    expect(html).toContain('Dx: Anaemia, mild');
    expect(html).toContain('Folic acid 5 mg, Paracetamol 650 mg');
    expect(html).toContain('data-testid="sheet-rx-sets"');
    expect(html).toContain('ANAEM');
    expect(html).not.toContain('HIDDEN'); // not marked for the sheet
    expect(html).toContain('data-testid="sheet-follow"');
    expect(html).toContain('℞');
  });

  it('keeps the pregnancy block together with the new sections', async () => {
    const at = IST('2028-07-09T09:40:00');
    await fx.run((tx) =>
      createPregnancy(
        tx,
        { facilityId: fx.f.facilityId, userId: fx.f.userId, mtp: { view: false, edit: false } },
        createPregnancySchema.parse({
          patientId,
          idempotencyKey: uuidv7(),
          lmp: '2028-02-01',
          bloodGroupRh: 'O-',
        }),
        at,
      ),
    );
    const next = await seen(at);
    const html = renderPrintHtml((await prepare(OPD_SHEET_TEMPLATE, next))!, embeddedFontCss());
    sample('opd-sheet-anc.html', html);
    expect(html).toContain('data-testid="sheet-pregnancy"');
    expect(html).toContain('data-testid="sheet-rx-sets"');
  });
});
