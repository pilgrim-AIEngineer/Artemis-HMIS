import { describe, expect, it } from 'vitest';
import {
  isLabEmergency,
  labCollectBasis,
  labCollectSchema,
  labRejectSchema,
  LAB_MAX_TUBES,
  tubeColour,
  tubeKey,
  tubeLabel,
  tubeLetter,
} from './lab-collect';

const ID = '01900000-0000-7000-8000-000000000001';
const ID2 = '01900000-0000-7000-8000-000000000002';

describe('payment gate (docs/40 L-2)', () => {
  const base = {
    billStatus: null,
    billBalancePaise: null,
    encounterType: 'opd',
    encounterPriority: 'normal',
  };
  it('is paid only on a final bill with nothing left to pay', () => {
    expect(labCollectBasis({ ...base, billStatus: 'final', billBalancePaise: 0n })).toBe('paid');
    expect(labCollectBasis({ ...base, billStatus: 'final', billBalancePaise: -100n })).toBe('paid');
    expect(labCollectBasis({ ...base, billStatus: 'final', billBalancePaise: 1n })).toBeNull();
    expect(labCollectBasis({ ...base, billStatus: 'draft', billBalancePaise: 0n })).toBeNull();
    expect(labCollectBasis({ ...base, billStatus: 'cancelled', billBalancePaise: 0n })).toBeNull();
    expect(labCollectBasis(base)).toBeNull();
  });
  it('lets emergency, labour, IPD and day-care visits go first', () => {
    expect(labCollectBasis({ ...base, encounterPriority: 'emergency' })).toBe('emergency');
    expect(labCollectBasis({ ...base, encounterPriority: 'labour' })).toBe('emergency');
    for (const type of ['emergency', 'ipd', 'daycare'])
      expect(isLabEmergency(type, 'normal')).toBe(true);
    expect(isLabEmergency('opd', 'elderly')).toBe(false);
    expect(isLabEmergency('opd', 'vip')).toBe(false);
    expect(isLabEmergency('opd', null)).toBe(false);
  });
});

describe('tubes', () => {
  it('letters A–Z then AA–AZ', () => {
    expect([0, 1, 25, 26, 51].map(tubeLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AZ']);
    expect(() => tubeLetter(LAB_MAX_TUBES)).toThrow();
    expect(() => tubeLetter(-1)).toThrow();
    expect(tubeLabel(123, 'B')).toBe('123-B');
  });
  it('groups by container and sample, never guessing unknown ones together', () => {
    const k = (container: string | null, sampleType: string | null, labTestId = ID) =>
      tubeKey({ labTestId, container, sampleType });
    expect(k('EDTA', 'Whole blood')).toBe(k(' edta ', 'whole  blood', ID2));
    expect(k('EDTA', 'Whole blood')).not.toBe(k('Fluoride', 'Plasma'));
    expect(k(null, null, ID)).not.toBe(k(null, null, ID2));
    expect(k(null, 'Urine', ID)).toBe(k('', 'urine', ID2));
  });
  it('colours known tube kinds', () => {
    expect(tubeColour('EDTA')).toBe('lavender');
    expect(tubeColour('Plain / SST')).toBe('red');
    expect(tubeColour('Fluoride')).toBe('grey');
    expect(tubeColour('Citrate')).toBe('blue');
    expect(tubeColour('Sterile container')).toBe('yellow');
    expect(tubeColour('Mystery')).toBeNull();
    expect(tubeColour(null)).toBeNull();
  });
});

describe('inputs', () => {
  const item = { clinicalOrderId: ID, labTestId: ID2 };
  it('collect: no duplicates, a short reason is refused, blank means none', () => {
    expect(
      labCollectSchema.parse({ encounterId: ID, items: [item], overrideReason: '  ' })
        .overrideReason,
    ).toBeNull();
    expect(labCollectSchema.safeParse({ encounterId: ID, items: [item, item] }).success).toBe(
      false,
    );
    expect(labCollectSchema.safeParse({ encounterId: ID, items: [] }).success).toBe(false);
    const short = labCollectSchema.safeParse({
      encounterId: ID,
      items: [item],
      overrideReason: 'ok',
    });
    expect(short.success ? null : short.error.issues[0]!.message).toBe(
      'lab.validation.reasonShort',
    );
  });
  it('reject: "other" needs a note', () => {
    expect(labRejectSchema.safeParse({ sampleId: ID, reason: 'haemolysed' }).success).toBe(true);
    const r = labRejectSchema.safeParse({ sampleId: ID, reason: 'other', note: ' ' });
    expect(r.success ? null : r.error.issues[0]!.message).toBe('lab.validation.noteRequired');
    expect(
      labRejectSchema.safeParse({ sampleId: ID, reason: 'other', note: 'Tube cracked' }).success,
    ).toBe(true);
    expect(labRejectSchema.safeParse({ sampleId: ID, reason: 'lost' }).success).toBe(false);
  });
});
