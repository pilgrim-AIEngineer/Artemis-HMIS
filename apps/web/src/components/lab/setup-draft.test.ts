import { labTestSetupSaveSchema } from '@hmis/shared';
import { describe, expect, it } from 'vitest';
import {
  draftToInput,
  emptyParam,
  emptyRange,
  issuesByPath,
  paramsWithIssues,
  sameSetup,
  setupToDraft,
  type SetupView,
} from './setup-draft';

const view: SetupView = {
  id: '019a0000-0000-7000-8000-000000000001',
  version: '2026-12-17 10:00:00.123456+05:30',
  sampleType: 'Blood',
  container: null,
  method: null,
  tatHours: 4,
  isOutsourced: false,
  outsourceLab: null,
  parameters: [
    {
      id: '019a0000-0000-7000-8000-000000000002',
      code: 'HB',
      name: 'Haemoglobin',
      section: null,
      unit: 'g/dL',
      resultType: 'numeric',
      decimals: 1,
      options: [],
      formula: null,
      deltaPercent: null,
      ranges: [
        {
          id: '019a0000-0000-7000-8000-000000000003',
          sex: 'any',
          ageMinDays: 30,
          ageMaxDays: 4380,
          trimester: null,
          low: 1,
          high: 2,
          criticalLow: null,
          criticalHigh: null,
          textRange: null,
        },
        {
          id: '019a0000-0000-7000-8000-000000000004',
          sex: 'F',
          ageMinDays: 0,
          ageMaxDays: null,
          trimester: 3,
          low: 1.5,
          high: 2.5,
          criticalLow: 0.5,
          criticalHigh: null,
          textRange: null,
        },
      ],
    },
  ],
};

describe('setup draft', () => {
  it('round-trips a stored setup unchanged', () => {
    const d = setupToDraft(view);
    expect(d.parameters[0]!.ranges[0]).toMatchObject({
      ageMin: '1',
      ageMinUnit: 'm',
      ageMax: '12',
      ageMaxUnit: 'y',
    });
    const input = draftToInput(view.id, view.version, d);
    expect(input.parameters[0]!.ranges.map((r) => [r.ageMinDays, r.ageMaxDays])).toEqual([
      [30, 4380],
      [0, null],
    ]);
    expect(labTestSetupSaveSchema.safeParse(input).success).toBe(true);
    expect(sameSetup(view.id, d, setupToDraft(view))).toBe(true);
  });

  it('notices an edit, blank fields become null and junk numbers fail validation', () => {
    const d = setupToDraft(view);
    const edited = {
      ...d,
      tatHours: '',
      parameters: [
        {
          ...d.parameters[0]!,
          unit: '  ',
          ranges: [{ ...d.parameters[0]!.ranges[0]!, low: 'abc' }],
        },
      ],
    };
    expect(sameSetup(view.id, d, edited)).toBe(false);
    const input = draftToInput(view.id, view.version, edited);
    expect(input.tatHours).toBeNull();
    expect(input.parameters[0]!.unit).toBeNull();
    const parsed = labTestSetupSaveSchema.safeParse(input);
    expect(parsed.success).toBe(false);
    const errors = issuesByPath(parsed.error!.issues);
    expect([...errors.keys()]).toContain('parameters.0.ranges.0.low');
    expect(paramsWithIssues(errors)).toEqual(new Set([0]));
  });

  it('drops numbers from text lines and options from non-option lines', () => {
    const p = { ...emptyParam('COLOUR', 'Colour'), resultType: 'text' as const };
    p.ranges = [{ ...emptyRange(), low: '5', textRange: 'Pale yellow' }];
    p.options = [{ label: 'x', abnormal: false }];
    const input = draftToInput(view.id, view.version, { ...setupToDraft(view), parameters: [p] });
    expect(input.parameters[0]!.ranges[0]).toMatchObject({ low: null, textRange: 'Pale yellow' });
    expect(input.parameters[0]!.options).toEqual([]);
    expect(labTestSetupSaveSchema.safeParse(input).success).toBe(true);
  });

  it('accepts a decimal comma', () => {
    const d = setupToDraft(view);
    d.parameters[0]!.ranges[0]!.low = '0,8';
    expect(draftToInput(view.id, view.version, d).parameters[0]!.ranges[0]!.low).toBe(0.8);
  });
});
