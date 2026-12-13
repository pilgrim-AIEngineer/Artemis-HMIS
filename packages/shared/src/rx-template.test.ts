import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from './compliance/forbidden-terms';
import {
  fillFromHabit,
  isEmptyTemplateBody,
  lineHasDosing,
  matchTemplates,
  rxTemplateBodySchema,
  saveRxTemplateSchema,
  templateCommand,
  type RxHabit,
} from './rx-template';
import { parseRxShorthand } from './rx-shorthand';

const T = [
  { code: 'ANC1', name: 'ANC 1st trimester' },
  { code: 'ANC2', name: 'ANC 2nd trimester' },
  { code: 'PCOS', name: 'PCOS' },
  { code: 'LSCS', name: 'Post-LSCS' },
  { code: 'UTI', name: 'Urine infection (pregnancy safe)' },
];

describe('templateCommand (OPD-08)', () => {
  it('reads the text after a leading slash', () => {
    expect(templateCommand('/anc2')).toBe('anc2');
    expect(templateCommand('  /  ')).toBe('');
    expect(templateCommand('/')).toBe('');
    expect(templateCommand('dolo 650 /2')).toBeNull();
    expect(templateCommand('/anc 2')).toBeNull();
  });
});

describe('matchTemplates', () => {
  it('ranks exact code, then code prefix, then name word, then name text', () => {
    expect(matchTemplates(T, 'anc2').map((t) => t.code)).toEqual(['ANC2']);
    // "pregnANCy" contains the text too, so it comes last.
    expect(matchTemplates(T, 'anc').map((t) => t.code)).toEqual(['ANC1', 'ANC2', 'UTI']);
    expect(matchTemplates(T, 'lscs').map((t) => t.code)).toEqual(['LSCS']);
    expect(matchTemplates(T, 'preg').map((t) => t.code)).toEqual(['UTI']);
    expect(matchTemplates(T, 'trim').map((t) => t.code)).toEqual(['ANC1', 'ANC2']);
    expect(matchTemplates(T, 'xyz')).toEqual([]);
  });
  it('lists everything for an empty query, in the given order', () => {
    expect(matchTemplates(T, '')).toEqual(T);
  });
});

describe('saveRxTemplateSchema', () => {
  const base = {
    code: 'anc2',
    name: 'ANC 2nd trimester',
    doctorId: null,
    body: { advice: ['Iron-rich diet'] },
  };
  it('upper-cases the code and fills defaults', () => {
    const v = saveRxTemplateSchema.parse(base);
    expect(v.code).toBe('ANC2');
    expect(v.id).toBeNull();
    expect(v.showOnSheet).toBe(false);
    expect(v.body).toMatchObject({ items: [], orderServiceIds: [], followUpDays: null });
  });
  it('rejects bad codes and empty templates', () => {
    expect(saveRxTemplateSchema.safeParse({ ...base, code: '2ANC' }).success).toBe(false);
    expect(saveRxTemplateSchema.safeParse({ ...base, code: 'ANC 2' }).success).toBe(false);
    expect(saveRxTemplateSchema.safeParse({ ...base, code: 'ABCDEFGHIJK' }).success).toBe(false);
    expect(saveRxTemplateSchema.safeParse({ ...base, body: {} }).success).toBe(false);
  });
  it('runs the forbidden-term guard on template text (rule 7)', () => {
    const bad = FORBIDDEN_TERMS.find((t) => t.tier === 'always')!.examples[0]!;
    const r = saveRxTemplateSchema.safeParse({ ...base, body: { adviceText: bad } });
    expect(r.success).toBe(false);
  });
  it('drops repeated orders and checks duration pairs', () => {
    const id = '0190f000-0000-7000-8000-000000000001';
    expect(rxTemplateBodySchema.parse({ orderServiceIds: [id, id] }).orderServiceIds).toEqual([id]);
    const item = {
      drugId: null,
      drugName: 'Folic acid 5 mg',
      form: 'tab',
      doseText: null,
      frequencyCode: null,
      pattern: '0-0-1',
      timing: 'af',
      route: null,
      durationValue: 3,
      durationUnit: null,
    };
    expect(rxTemplateBodySchema.safeParse({ items: [item] }).success).toBe(false);
    expect(isEmptyTemplateBody(rxTemplateBodySchema.parse({}))).toBe(true);
  });
});

describe('dosing habits (predictive entry)', () => {
  const habit: RxHabit = {
    doseText: null,
    frequencyCode: null,
    pattern: '1-0-1',
    timing: 'af',
    route: null,
    durationValue: 1,
    durationUnit: 'm',
    uses: 12,
  };
  it('offers a habit only when the line says nothing about how to take it', () => {
    expect(lineHasDosing(parseRxShorthand('folvite'))).toBe(false);
    expect(lineHasDosing(parseRxShorthand('folvite bd'))).toBe(true);
    expect(lineHasDosing(parseRxShorthand('folvite 1-0-1'))).toBe(true);
    expect(lineHasDosing(parseRxShorthand('folvite x5d'))).toBe(true);
  });
  it('fills only the empty fields: what was typed wins', () => {
    const row = {
      doseText: null,
      frequencyCode: null,
      pattern: null,
      timing: 'bf' as const,
      route: null,
      durationValue: null,
      durationUnit: null,
    };
    expect(fillFromHabit(row, habit)).toEqual({
      ...row,
      pattern: '1-0-1',
      timing: 'bf',
      durationValue: 1,
      durationUnit: 'm',
    });
    // A code typed without a pattern keeps the code; the habit's pattern is not added on top.
    const coded = fillFromHabit({ ...row, frequencyCode: 'OD' as const }, habit);
    expect(coded.frequencyCode).toBe('OD');
    expect(coded.pattern).toBeNull();
    // A typed duration keeps its own unit.
    const dur = fillFromHabit({ ...row, durationValue: 5, durationUnit: 'd' as const }, habit);
    expect(dur).toMatchObject({ durationValue: 5, durationUnit: 'd' });
  });
});
