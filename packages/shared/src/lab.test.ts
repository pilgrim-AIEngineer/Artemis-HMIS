import { describe, expect, it } from 'vitest';
import {
  bandAgeDays,
  checkFormulaRefs,
  evalLabFormula,
  findRangeOverlaps,
  flagNumeric,
  formatRange,
  formulaRefs,
  fromAgeDays,
  labPanelSaveSchema,
  labParameterInputSchema,
  labRangeInputSchema,
  labTestSetupSaveSchema,
  parseLabFormula,
  pickReferenceRange,
  toAgeDays,
  type LabRangeLike,
} from './lab';

const r = (over: Partial<LabRangeLike> & { id?: string }): LabRangeLike & { id?: string } => ({
  sex: 'any',
  ageMinDays: 0,
  ageMaxDays: null,
  trimester: null,
  low: null,
  high: null,
  criticalLow: null,
  criticalHigh: null,
  textRange: null,
  ...over,
});

const Y = 365;

// Illustrative fixtures only; real ranges come from the hospital's pathologist (docs/32 §5).
const HB = [
  r({ id: 'newborn', ageMinDays: 0, ageMaxDays: 30, low: 1, high: 2 }),
  r({ id: 'child', ageMinDays: 30, ageMaxDays: 12 * Y, low: 3, high: 4 }),
  r({ id: 'adultF', sex: 'F', ageMinDays: 12 * Y, low: 5, high: 6 }),
  r({ id: 'adultM', sex: 'M', ageMinDays: 12 * Y, low: 7, high: 8 }),
  r({ id: 'preg1', sex: 'F', ageMinDays: 12 * Y, trimester: 1, low: 9, high: 10 }),
  r({ id: 'preg3', sex: 'F', ageMinDays: 12 * Y, trimester: 3, low: 11, high: 12 }),
];

describe('pickReferenceRange', () => {
  const pick = (sex: 'F' | 'M' | 'O' | null, ageDays: number | null, trimester: number | null) =>
    pickReferenceRange(HB, { sex, ageDays, trimester })?.id ?? null;

  it('chooses by age band (lower bound inclusive, upper bound exclusive)', () => {
    expect(pick('F', 0, null)).toBe('newborn');
    expect(pick('F', 29, null)).toBe('newborn');
    expect(pick('F', 30, null)).toBe('child');
    expect(pick('M', 12 * Y - 1, null)).toBe('child');
  });

  it('chooses by sex for adults', () => {
    expect(pick('F', 30 * Y, null)).toBe('adultF');
    expect(pick('M', 30 * Y, null)).toBe('adultM');
  });

  it('uses the trimester row for a pregnant patient when there is one', () => {
    expect(pick('F', 25 * Y, 1)).toBe('preg1');
    expect(pick('F', 25 * Y, 3)).toBe('preg3');
  });

  it('falls back to the non-pregnancy row when the trimester has none', () => {
    expect(pick('F', 25 * Y, 2)).toBe('adultF');
  });

  it('never uses trimester rows for a patient who is not pregnant', () => {
    expect(pick('F', 25 * Y, null)).toBe('adultF');
  });

  it('returns null when no row applies (sex O, unknown age)', () => {
    expect(pick('O', 30 * Y, null)).toBeNull();
    expect(pick('F', null, null)).toBeNull();
  });

  it('prefers exact sex over any, then the narrower age band', () => {
    const rows = [
      r({ id: 'any-all' }),
      r({ id: 'any-narrow', ageMinDays: 18 * Y, ageMaxDays: 60 * Y }),
      r({ id: 'f-all', sex: 'F' }),
    ];
    const p = (sex: 'F' | 'M') =>
      pickReferenceRange(rows, { sex, ageDays: 30 * Y, trimester: null })?.id;
    expect(p('F')).toBe('f-all');
    expect(p('M')).toBe('any-narrow');
  });

  it('with unknown age uses only an all-ages row', () => {
    const rows = [r({ id: 'adult', ageMinDays: 18 * Y }), r({ id: 'all' })];
    expect(pickReferenceRange(rows, { sex: 'F', ageDays: null, trimester: null })?.id).toBe('all');
  });
});

describe('flagNumeric', () => {
  const range = r({ low: 10, high: 20, criticalLow: 5, criticalHigh: 30 });
  it.each([
    [10, 'N'],
    [20, 'N'],
    [15, 'N'],
    [9.9, 'L'],
    [20.1, 'H'],
    [5, 'LL'],
    [4, 'LL'],
    [30, 'HH'],
    [31, 'HH'],
  ] as const)('%s → %s', (v, flag) => {
    expect(flagNumeric(v, range)).toBe(flag);
  });

  it('is N without a range or without a limit on that side', () => {
    expect(flagNumeric(1000, null)).toBe('N');
    expect(flagNumeric(1000, r({ low: 10 }))).toBe('N');
    expect(flagNumeric(1, r({ high: 200 }))).toBe('N');
  });
});

describe('findRangeOverlaps', () => {
  it('finds rows for the same patients with overlapping ages', () => {
    expect(
      findRangeOverlaps([
        r({ ageMinDays: 0, ageMaxDays: 100 }),
        r({ ageMinDays: 50 }),
        r({ sex: 'F', ageMinDays: 50 }),
        r({ ageMinDays: 50, trimester: 1 }),
      ]),
    ).toEqual([[0, 1]]);
  });

  it('treats touching bands as not overlapping', () => {
    expect(findRangeOverlaps([r({ ageMaxDays: 30 }), r({ ageMinDays: 30 })])).toEqual([]);
  });
});

describe('age bands', () => {
  it('converts units', () => {
    expect(toAgeDays(18, 'y')).toBe(6570);
    expect(toAgeDays(6, 'm')).toBe(180);
    expect(fromAgeDays(6570)).toEqual({ value: 18, unit: 'y' });
    expect(fromAgeDays(180)).toEqual({ value: 6, unit: 'm' });
    expect(fromAgeDays(7)).toEqual({ value: 7, unit: 'd' });
    expect(fromAgeDays(0)).toEqual({ value: 0, unit: 'd' });
  });

  it('counts whole years as 365 days so an 18th birthday falls in an 18 y band', () => {
    expect(bandAgeDays('2008-12-17', '2026-12-17')).toBe(18 * 365);
    expect(bandAgeDays('2008-12-18', '2026-12-17')).toBe(17 * 365 + 364);
    expect(bandAgeDays('2026-12-10', '2026-12-17')).toBe(7);
    expect(bandAgeDays('2027-01-01', '2026-12-17')).toBe(0);
  });
});

describe('formatRange', () => {
  it('prints limits with the parameter decimals', () => {
    expect(formatRange(r({ low: 12, high: 15.5 }), 1)).toBe('12.0 – 15.5');
    expect(formatRange(r({ high: 200 }), null)).toBe('< 200');
    expect(formatRange(r({ low: 40 }), null)).toBe('> 40');
    expect(formatRange(r({ low: 1, textRange: 'Negative' }), null)).toBe('Negative');
    expect(formatRange(r({ criticalLow: 1 }), null)).toBeNull();
  });
});

describe('formulas', () => {
  const calc = (src: string, values: Record<string, number | null>) => {
    const p = parseLabFormula(src);
    if (!p.ok) throw new Error(`parse failed at ${p.at}`);
    return evalLabFormula(p.node, values);
  };

  it('evaluates arithmetic with precedence and brackets', () => {
    expect(calc('TC - HDL - TG / 5', { TC: 200, HDL: 50, TG: 150 })).toBe(120);
    expect(calc('(A + B) * 2', { A: 1, B: 2 })).toBe(6);
    expect(calc('-A + 2 ^ 3 ^ 2', { A: 1 })).toBe(511);
    expect(calc('2 ^ -1', {})).toBe(0.5);
  });

  it('supports MIN, MAX, LN, LOG10 and is case-insensitive', () => {
    expect(calc('max(a, 1)', { A: 0.5 })).toBe(1);
    expect(calc('MIN(A, 1, 2)', { A: 0.5 })).toBe(0.5);
    expect(calc('LOG10(100)', {})).toBe(2);
    expect(calc('LN(1)', {})).toBe(0);
  });

  it('gives null for missing inputs and undefined maths', () => {
    expect(calc('A / B', { A: 1, B: 0 })).toBeNull();
    expect(calc('A + B', { A: 1, B: null })).toBeNull();
    expect(calc('A + B', { A: 1 })).toBeNull();
    expect(calc('LN(A)', { A: 0 })).toBeNull();
  });

  it.each(['A +', '(A', 'A B', 'FOO(A)', 'LN(A, B)', 'MAX(A)', 'A ; B', '', 'eval("x")'])(
    'rejects %j',
    (src) => {
      expect(parseLabFormula(src).ok).toBe(false);
    },
  );

  it('lists referenced codes without patient variables', () => {
    const p = parseLabFormula('CREAT * AGE_YEARS * FEMALE + MAX(K, 1)');
    expect(p.ok && [...formulaRefs(p.node)].sort()).toEqual(['CREAT', 'K']);
  });

  it('checks references and loops between calculated parameters', () => {
    const P = (code: string, formula: string | null = null) => ({
      code,
      resultType: formula ? ('formula' as const) : ('numeric' as const),
      formula,
    });
    expect(checkFormulaRefs([P('TC'), P('HDL'), P('LDL', 'TC - HDL')])).toBeNull();
    expect(checkFormulaRefs([P('TC'), P('LDL', 'TC - HDL')])).toEqual({
      index: 1,
      message: 'lab.validation.formulaRef',
    });
    expect(checkFormulaRefs([P('A', 'A + 1')])?.message).toBe('lab.validation.formulaRef');
    expect(checkFormulaRefs([P('A', 'B + 1'), P('B', 'A + 1')])?.message).toBe(
      'lab.validation.formulaLoop',
    );
  });
});

describe('input schemas', () => {
  it('validates range limits', () => {
    expect(labRangeInputSchema.safeParse({ low: 12, high: 15 }).success).toBe(true);
    expect(labRangeInputSchema.safeParse({ low: 15, high: 12 }).success).toBe(false);
    expect(labRangeInputSchema.safeParse({ low: 10, criticalLow: 12 }).success).toBe(false);
    expect(labRangeInputSchema.safeParse({ high: 10, criticalHigh: 9 }).success).toBe(false);
    expect(labRangeInputSchema.safeParse({ ageMinDays: 30, ageMaxDays: 30, low: 1 }).success).toBe(
      false,
    );
    expect(labRangeInputSchema.safeParse({}).success).toBe(false);
    expect(labRangeInputSchema.safeParse({ textRange: 'Negative' }).success).toBe(true);
  });

  it('upper-cases parameter codes and checks option, formula and overlap rules', () => {
    const ok = labParameterInputSchema.parse({ code: 'hb', name: 'Haemoglobin' });
    expect(ok.code).toBe('HB');
    expect(labParameterInputSchema.safeParse({ code: '1HB', name: 'Haemoglobin' }).success).toBe(
      false,
    );
    expect(
      labParameterInputSchema.safeParse({
        code: 'PROT',
        name: 'Protein',
        resultType: 'option',
        options: [{ label: 'Nil' }],
      }).success,
    ).toBe(false);
    expect(
      labParameterInputSchema.safeParse({ code: 'LDL', name: 'LDL', resultType: 'formula' })
        .success,
    ).toBe(false);
    expect(
      labParameterInputSchema.safeParse({
        code: 'COL',
        name: 'Colour',
        resultType: 'text',
        ranges: [{ low: 1 }],
      }).success,
    ).toBe(false);
    const overlap = labParameterInputSchema.safeParse({
      code: 'HB',
      name: 'Hb',
      ranges: [{ low: 1 }, { ageMinDays: 10, low: 2 }],
    });
    expect(overlap.success).toBe(false);
    expect(overlap.error?.issues[0]?.path).toEqual(['ranges', 1, 'ageMinDays']);
  });

  it('rejects duplicate codes and bad formula references across a test', () => {
    const base = {
      testId: '019a0000-0000-7000-8000-000000000001',
      expectedUpdatedAt: '2026-12-17T10:00:00.000Z',
    };
    expect(
      labTestSetupSaveSchema.safeParse({
        ...base,
        parameters: [
          { code: 'HB', name: 'Hb' },
          { code: 'hb', name: 'Hb again' },
        ],
      }).success,
    ).toBe(false);
    expect(
      labTestSetupSaveSchema.safeParse({
        ...base,
        parameters: [{ code: 'LDL', name: 'LDL', resultType: 'formula', formula: 'TC - HDL' }],
      }).success,
    ).toBe(false);
    expect(labTestSetupSaveSchema.safeParse({ ...base, parameters: [] }).success).toBe(false);
  });

  it('needs two distinct tests in a panel', () => {
    const id = '019a0000-0000-7000-8000-000000000001';
    expect(
      labPanelSaveSchema.safeParse({ code: 'anc', name: 'ANC profile', testIds: [id] }).success,
    ).toBe(false);
    expect(
      labPanelSaveSchema.safeParse({ code: 'anc', name: 'ANC profile', testIds: [id, id] }).success,
    ).toBe(false);
  });
});
