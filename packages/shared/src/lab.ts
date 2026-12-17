/**
 * Lab test setup (LAB-01, docs/16 §1): the result lines ("parameters") of each orderable test,
 * their normal ranges by sex, age and pregnancy trimester, critical limits, option lists and
 * calculated results.
 *
 * A test is what the doctor orders and the patient pays for (CBC); a parameter is one value the
 * lab enters and the report prints (Hb, TLC, platelets …). Single-value tests (TSH) have one
 * parameter. A panel (ANC profile) bundles orderable tests.
 *
 * Ranges and units come from the hospital's pathologist (docs/32 §5): the software ships names
 * only. A test's setup carries a "checked by" stamp that any later change clears.
 */
import { z } from 'zod';
import { noForbiddenTerms } from './compliance/forbidden-terms';
import { LAB_RESULT_TYPES } from './masters';
import { uuidSchema } from './primitives';

export type LabResultType = (typeof LAB_RESULT_TYPES)[number];

/** `any` applies to every patient; `F` / `M` match `patient.sex`. */
export const LAB_RANGE_SEXES = ['any', 'F', 'M'] as const;
export type LabRangeSex = (typeof LAB_RANGE_SEXES)[number];

export const LAB_TRIMESTERS = [1, 2, 3] as const;
export type LabTrimester = (typeof LAB_TRIMESTERS)[number];

/** Flags printed next to a result: low, high, critically low, critically high, normal. */
export const LAB_FLAGS = ['N', 'L', 'H', 'LL', 'HH'] as const;
export type LabFlag = (typeof LAB_FLAGS)[number];

/** Parameter codes double as names in formulas (`TC - HDL - TG / 5`), so they are identifiers. */
export const LAB_PARAM_CODE_RE = /^[A-Z][A-Z0-9_]{0,15}$/;
export const LAB_PANEL_CODE_RE = /^[A-Z][A-Z0-9-]{0,15}$/;
export const LAB_MAX_PARAMETERS = 40;
export const LAB_MAX_RANGES = 24;
export const LAB_MAX_OPTIONS = 20;
export const LAB_MAX_PANEL_TESTS = 30;
/** 150 years: the upper end of any age band. */
export const LAB_MAX_AGE_DAYS = 54_790;

const text = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min, 'validation.required')
    .max(max, 'validation.tooLong')
    .refine(...noForbiddenTerms('always'));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'validation.tooLong')
    .refine(...noForbiddenTerms('always'))
    .nullish()
    .transform((v) => v || null);

const limit = z
  .number()
  .finite()
  .min(-1_000_000_000)
  .max(1_000_000_000)
  .nullish()
  .transform((v) => (v === undefined ? null : v));

export const labOptionSchema = z.object({
  label: text(40),
  /** Printing this answer flags the result (e.g. urine protein "++"). */
  abnormal: z.boolean().default(false),
});
export type LabOption = z.infer<typeof labOptionSchema>;

export const labRangeInputSchema = z
  .object({
    id: uuidSchema.nullish().transform((v) => v ?? null),
    sex: z.enum(LAB_RANGE_SEXES).default('any'),
    ageMinDays: z.number().int().min(0).max(LAB_MAX_AGE_DAYS).default(0),
    /** Exclusive upper end; null = no upper end. */
    ageMaxDays: z
      .number()
      .int()
      .min(1)
      .max(LAB_MAX_AGE_DAYS)
      .nullish()
      .transform((v) => v ?? null),
    /** Null = not pregnant (or the test does not depend on pregnancy). */
    trimester: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .nullish()
      .transform((v) => v ?? null),
    low: limit,
    high: limit,
    criticalLow: limit,
    criticalHigh: limit,
    /** What the report prints in the range column when it is not just "low – high". */
    textRange: optText(80),
  })
  .superRefine((r, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (r.ageMaxDays !== null && r.ageMaxDays <= r.ageMinDays)
      issue('ageMaxDays', 'lab.validation.ageOrder');
    if (r.low !== null && r.high !== null && r.low > r.high)
      issue('high', 'lab.validation.lowHigh');
    if (r.criticalLow !== null && r.low !== null && r.criticalLow > r.low)
      issue('criticalLow', 'lab.validation.criticalLow');
    if (r.criticalHigh !== null && r.high !== null && r.criticalHigh < r.high)
      issue('criticalHigh', 'lab.validation.criticalHigh');
    if (r.criticalLow !== null && r.criticalHigh !== null && r.criticalLow >= r.criticalHigh)
      issue('criticalHigh', 'lab.validation.criticalHigh');
    if (
      r.low === null &&
      r.high === null &&
      r.criticalLow === null &&
      r.criticalHigh === null &&
      r.textRange === null
    )
      issue('low', 'lab.validation.rangeEmpty');
  });
export type LabRangeInput = z.infer<typeof labRangeInputSchema>;

const NUMERIC_TYPES: ReadonlySet<LabResultType> = new Set(['numeric', 'formula']);
export const isNumericResultType = (t: LabResultType): boolean => NUMERIC_TYPES.has(t);

export const labParameterInputSchema = z
  .object({
    id: uuidSchema.nullish().transform((v) => v ?? null),
    code: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .pipe(z.string().regex(LAB_PARAM_CODE_RE, 'lab.validation.code')),
    name: text(80),
    /** Sub-heading on the report (e.g. "Differential count", "Microscopy"). */
    section: optText(40),
    unit: optText(30),
    resultType: z.enum(LAB_RESULT_TYPES).default('numeric'),
    decimals: z
      .number()
      .int()
      .min(0)
      .max(4)
      .nullish()
      .transform((v) => v ?? null),
    options: z.array(labOptionSchema).max(LAB_MAX_OPTIONS).default([]),
    formula: optText(200),
    /** Warn at result entry when the value moved more than this % since the last result. */
    deltaPercent: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .nullish()
      .transform((v) => v ?? null),
    ranges: z.array(labRangeInputSchema).max(LAB_MAX_RANGES).default([]),
  })
  .superRefine((p, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (p.resultType === 'option') {
      if (p.options.length < 2) issue(['options'], 'lab.validation.options');
      const seen = new Set<string>();
      p.options.forEach((o, i) => {
        const k = o.label.toLowerCase();
        if (seen.has(k)) issue(['options', i, 'label'], 'lab.validation.duplicate');
        seen.add(k);
      });
    }
    if (p.resultType === 'formula') {
      if (!p.formula) issue(['formula'], 'lab.validation.formulaRequired');
      else {
        const parsed = parseLabFormula(p.formula);
        if (!parsed.ok) issue(['formula'], 'lab.validation.formula');
      }
    }
    if (!isNumericResultType(p.resultType)) {
      p.ranges.forEach((r, i) => {
        if (r.low !== null || r.high !== null || r.criticalLow !== null || r.criticalHigh !== null)
          issue(['ranges', i, 'low'], 'lab.validation.textOnly');
      });
    }
    for (const [, b] of findRangeOverlaps(p.ranges)) {
      issue(['ranges', b, 'ageMinDays'], 'lab.validation.overlap');
    }
  });
export type LabParameterInput = z.infer<typeof labParameterInputSchema>;

export const labTestSetupSaveSchema = z
  .object({
    testId: uuidSchema,
    /** `lab_test.updated_at` as read; a newer one means someone else saved meanwhile. */
    expectedUpdatedAt: z.string().min(10).max(40),
    sampleType: optText(40),
    container: optText(40),
    method: optText(80),
    tatHours: z
      .number()
      .int()
      .min(0)
      .max(720)
      .nullish()
      .transform((v) => v ?? null),
    isOutsourced: z.boolean().default(false),
    outsourceLab: optText(80),
    parameters: z.array(labParameterInputSchema).min(1).max(LAB_MAX_PARAMETERS),
  })
  .superRefine((t, ctx) => {
    const codes = new Map<string, number>();
    t.parameters.forEach((p, i) => {
      if (codes.has(p.code))
        ctx.addIssue({
          code: 'custom',
          path: ['parameters', i, 'code'],
          message: 'lab.validation.duplicate',
        });
      else codes.set(p.code, i);
    });
    const problem = checkFormulaRefs(t.parameters);
    if (problem)
      ctx.addIssue({
        code: 'custom',
        path: ['parameters', problem.index, 'formula'],
        message: problem.message,
      });
  });
export type LabTestSetupSave = z.infer<typeof labTestSetupSaveSchema>;

export const labPanelSaveSchema = z.object({
  id: uuidSchema.nullish().transform((v) => v ?? null),
  code: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(LAB_PANEL_CODE_RE, 'lab.validation.panelCode')),
  name: text(80, 2),
  /** A billing service when the panel has a price of its own; null = each test is charged. */
  serviceId: uuidSchema.nullish().transform((v) => v ?? null),
  testIds: z
    .array(uuidSchema)
    .min(2, 'lab.validation.panelTests')
    .max(LAB_MAX_PANEL_TESTS)
    .refine((ids) => new Set(ids).size === ids.length, 'lab.validation.duplicate'),
});
export type LabPanelSave = z.infer<typeof labPanelSaveSchema>;

// --- age bands --------------------------------------------------------------------------------

export const LAB_AGE_UNITS = ['d', 'm', 'y'] as const;
export type LabAgeUnit = (typeof LAB_AGE_UNITS)[number];

/** Days in an age-band unit. A month is 30 days and a year 365, so bands read the way they are written. */
export const LAB_AGE_UNIT_DAYS: Record<LabAgeUnit, number> = { d: 1, m: 30, y: 365 };

export const toAgeDays = (value: number, unit: LabAgeUnit): number =>
  Math.round(value * LAB_AGE_UNIT_DAYS[unit]);

/** The largest unit that represents `days` exactly (0 → `0 d`). */
export function fromAgeDays(days: number): { value: number; unit: LabAgeUnit } {
  if (days > 0 && days % 365 === 0) return { value: days / 365, unit: 'y' };
  if (days > 0 && days % 30 === 0) return { value: days / 30, unit: 'm' };
  return { value: days, unit: 'd' };
}

/** A patient's age in days with whole calendar years counted as 365 days (matches the bands). */
export function bandAgeDays(dob: string, on: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [oy, om, od] = on.split('-').map(Number) as [number, number, number];
  let years = oy - by;
  if (om < bm || (om === bm && od < bd)) years -= 1;
  if (years < 0) return 0;
  const anniversary = Date.UTC(by + years, bm - 1, bd);
  const rest = Math.round((Date.UTC(oy, om - 1, od) - anniversary) / 86_400_000);
  return years * 365 + Math.min(rest, 364);
}

// --- range selection and flags -----------------------------------------------------------------

export interface LabRangeLike {
  sex: LabRangeSex;
  ageMinDays: number;
  ageMaxDays: number | null;
  trimester: number | null;
  low: number | null;
  high: number | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  textRange: string | null;
}

export interface LabPatientContext {
  sex: 'F' | 'M' | 'O' | null;
  ageDays: number | null;
  /** Current trimester when the patient has an active pregnancy, else null. */
  trimester: number | null;
}

const ageFits = (r: LabRangeLike, ageDays: number | null) =>
  ageDays === null
    ? r.ageMinDays === 0 && r.ageMaxDays === null
    : ageDays >= r.ageMinDays && (r.ageMaxDays === null || ageDays < r.ageMaxDays);

/**
 * The normal range that applies to this patient (docs/16 §1), or null when none does.
 * A row applies when age, sex and pregnancy fit. Pregnant patients use their trimester's row when
 * there is one and the non-pregnancy rows otherwise; others never use trimester rows. Among
 * applicable rows the most specific wins: trimester match, then exact sex over `any`, then the
 * narrowest age band.
 */
export function pickReferenceRange<R extends LabRangeLike>(
  ranges: readonly R[],
  patient: LabPatientContext,
): R | null {
  const sex = patient.sex === 'F' || patient.sex === 'M' ? patient.sex : null;
  const fits = ranges.filter(
    (r) =>
      (r.sex === 'any' || r.sex === sex) &&
      ageFits(r, patient.ageDays) &&
      (r.trimester === null || r.trimester === patient.trimester),
  );
  const width = (r: R) => (r.ageMaxDays ?? LAB_MAX_AGE_DAYS + 1) - r.ageMinDays;
  const score = (r: R) => [r.trimester === null ? 0 : 1, r.sex === 'any' ? 0 : 1, -width(r)];
  let best: R | null = null;
  for (const r of fits) {
    if (!best) {
      best = r;
      continue;
    }
    const a = score(r);
    const b = score(best);
    for (let i = 0; i < a.length; i++) {
      if (a[i]! > b[i]!) {
        best = r;
        break;
      }
      if (a[i]! < b[i]!) break;
    }
  }
  return best;
}

/**
 * Flag for a numeric result: at or beyond a critical limit is critical; strictly below `low` or
 * above `high` is L / H; otherwise N (also N when the range has no limits on that side).
 */
export function flagNumeric(value: number, range: LabRangeLike | null): LabFlag {
  if (!range) return 'N';
  if (range.criticalLow !== null && value <= range.criticalLow) return 'LL';
  if (range.criticalHigh !== null && value >= range.criticalHigh) return 'HH';
  if (range.low !== null && value < range.low) return 'L';
  if (range.high !== null && value > range.high) return 'H';
  return 'N';
}

/** Rows that apply to the same patients: same sex and trimester with overlapping ages. */
export function findRangeOverlaps(ranges: readonly LabRangeLike[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      const a = ranges[i]!;
      const b = ranges[j]!;
      if (a.sex !== b.sex || a.trimester !== b.trimester) continue;
      const aEnd = a.ageMaxDays ?? Infinity;
      const bEnd = b.ageMaxDays ?? Infinity;
      if (a.ageMinDays < bEnd && b.ageMinDays < aEnd) out.push([i, j]);
    }
  }
  return out;
}

/** "13.0 – 17.0", "< 5.0", "> 40", or the text range; null when nothing to print. */
export function formatRange(r: LabRangeLike, decimals: number | null): string | null {
  if (r.textRange) return r.textRange;
  const f = (n: number) => (decimals === null ? String(n) : n.toFixed(decimals));
  if (r.low !== null && r.high !== null) return `${f(r.low)} – ${f(r.high)}`;
  if (r.high !== null) return `< ${f(r.high)}`;
  if (r.low !== null) return `> ${f(r.low)}`;
  return null;
}

// --- calculated results (no eval) -----------------------------------------------------------------

/**
 * Formulas are arithmetic over other parameter codes of the same test: `+ - * / ^`, brackets,
 * numbers, MIN(a, b, …), MAX(…), LN(x), LOG10(x), and two patient values: AGE_YEARS and FEMALE
 * (1 for a female patient, else 0). Example (Friedewald LDL): `TC - HDL - TG / 5`.
 */
export const LAB_FORMULA_FUNCTIONS = ['MIN', 'MAX', 'LN', 'LOG10'] as const;
export const LAB_FORMULA_VARIABLES = ['AGE_YEARS', 'FEMALE'] as const;

export type LabFormulaNode =
  | { k: 'num'; v: number }
  | { k: 'ref'; name: string }
  | { k: 'neg'; a: LabFormulaNode }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: LabFormulaNode; b: LabFormulaNode }
  | { k: 'fn'; name: (typeof LAB_FORMULA_FUNCTIONS)[number]; args: LabFormulaNode[] };

export type LabFormulaParse = { ok: true; node: LabFormulaNode } | { ok: false; at: number };

type Tok =
  | { t: 'num'; v: number; at: number }
  | { t: 'id'; v: string; at: number }
  | { t: string; at: number };

function tokenize(src: string): Tok[] | number {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t') {
      i++;
      continue;
    }
    const num = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
    if (num) {
      toks.push({ t: 'num', v: Number(num[0]), at: i });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      toks.push({ t: 'id', v: id[0].toUpperCase(), at: i });
      i += id[0].length;
      continue;
    }
    if ('+-*/^(),'.includes(c)) {
      toks.push({ t: c, at: i });
      i++;
      continue;
    }
    return i;
  }
  return toks;
}

/** Parses a formula; `at` is the character where it stopped making sense. */
export function parseLabFormula(src: string): LabFormulaParse {
  if (src.length > 200) return { ok: false, at: 200 };
  const toks = tokenize(src);
  if (typeof toks === 'number') return { ok: false, at: toks };
  let p = 0;
  let depth = 0;
  class Fail extends Error {
    constructor(readonly at: number) {
      super('formula');
    }
  }
  const peek = () => toks[p];
  const fail = (): never => {
    throw new Fail(peek()?.at ?? src.length);
  };
  const eat = (t: string) => {
    if (peek()?.t !== t) fail();
    p++;
  };
  const expr = (): LabFormulaNode => {
    let a = term();
    while (peek()?.t === '+' || peek()?.t === '-') {
      const op = toks[p++]!.t as '+' | '-';
      a = { k: 'bin', op, a, b: term() };
    }
    return a;
  };
  const term = (): LabFormulaNode => {
    let a = unary();
    while (peek()?.t === '*' || peek()?.t === '/') {
      const op = toks[p++]!.t as '*' | '/';
      a = { k: 'bin', op, a, b: unary() };
    }
    return a;
  };
  const unary = (): LabFormulaNode => {
    if (peek()?.t === '-') {
      p++;
      return { k: 'neg', a: unary() };
    }
    if (peek()?.t === '+') {
      p++;
      return unary();
    }
    return power();
  };
  const power = (): LabFormulaNode => {
    const a = atom();
    if (peek()?.t === '^') {
      p++;
      return { k: 'bin', op: '^', a, b: unary() };
    }
    return a;
  };
  const atom = (): LabFormulaNode => {
    const tok = peek();
    if (!tok) return fail();
    if (++depth > 50) fail();
    try {
      if (tok.t === 'num') {
        p++;
        return { k: 'num', v: (tok as { v: number }).v };
      }
      if (tok.t === '(') {
        p++;
        const e = expr();
        eat(')');
        return e;
      }
      if (tok.t === 'id') {
        p++;
        const name = (tok as { v: string }).v;
        if (peek()?.t === '(') {
          if (!(LAB_FORMULA_FUNCTIONS as readonly string[]).includes(name)) fail();
          p++;
          const args = [expr()];
          while (peek()?.t === ',') {
            p++;
            args.push(expr());
          }
          eat(')');
          const unaryFn = name === 'LN' || name === 'LOG10';
          if (unaryFn ? args.length !== 1 : args.length < 2) fail();
          return { k: 'fn', name: name as (typeof LAB_FORMULA_FUNCTIONS)[number], args };
        }
        return { k: 'ref', name };
      }
      return fail();
    } finally {
      depth--;
    }
  };
  try {
    const node = expr();
    if (p !== toks.length) fail();
    return { ok: true, node };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, at: e.at };
    throw e;
  }
}

/** Parameter codes a formula reads (patient variables excluded). */
export function formulaRefs(node: LabFormulaNode): Set<string> {
  const out = new Set<string>();
  const walk = (n: LabFormulaNode) => {
    if (n.k === 'ref') {
      if (!(LAB_FORMULA_VARIABLES as readonly string[]).includes(n.name)) out.add(n.name);
    } else if (n.k === 'neg') walk(n.a);
    else if (n.k === 'bin') {
      walk(n.a);
      walk(n.b);
    } else if (n.k === 'fn') n.args.forEach(walk);
  };
  walk(node);
  return out;
}

/** The value, or null when an input is missing or the maths is undefined (÷0, log of ≤ 0). */
export function evalLabFormula(
  node: LabFormulaNode,
  values: Readonly<Record<string, number | null | undefined>>,
): number | null {
  const ev = (n: LabFormulaNode): number | null => {
    switch (n.k) {
      case 'num':
        return n.v;
      case 'ref': {
        const v = values[n.name];
        return v === undefined || v === null || !Number.isFinite(v) ? null : v;
      }
      case 'neg': {
        const a = ev(n.a);
        return a === null ? null : -a;
      }
      case 'bin': {
        const a = ev(n.a);
        const b = ev(n.b);
        if (a === null || b === null) return null;
        const r =
          n.op === '+'
            ? a + b
            : n.op === '-'
              ? a - b
              : n.op === '*'
                ? a * b
                : n.op === '/'
                  ? b === 0
                    ? NaN
                    : a / b
                  : a ** b;
        return Number.isFinite(r) ? r : null;
      }
      case 'fn': {
        const args = n.args.map(ev);
        if (args.some((x) => x === null)) return null;
        const xs = args as number[];
        const r =
          n.name === 'MIN'
            ? Math.min(...xs)
            : n.name === 'MAX'
              ? Math.max(...xs)
              : xs[0]! <= 0
                ? NaN
                : n.name === 'LN'
                  ? Math.log(xs[0]!)
                  : Math.log10(xs[0]!);
        return Number.isFinite(r) ? r : null;
      }
    }
  };
  return ev(node);
}

/**
 * Formula references must name other parameters of the same test that are not calculated from
 * this one (no loops). Returns the first offending parameter.
 */
export function checkFormulaRefs(
  params: readonly { code: string; resultType: LabResultType; formula: string | null }[],
): { index: number; message: string } | null {
  const codes = new Set(params.map((p) => p.code));
  const deps = new Map<string, Set<string>>();
  for (let i = 0; i < params.length; i++) {
    const p = params[i]!;
    if (p.resultType !== 'formula' || !p.formula) continue;
    const parsed = parseLabFormula(p.formula);
    if (!parsed.ok) return { index: i, message: 'lab.validation.formula' };
    const refs = formulaRefs(parsed.node);
    for (const r of refs) {
      if (r === p.code || !codes.has(r)) return { index: i, message: 'lab.validation.formulaRef' };
    }
    deps.set(p.code, refs);
  }
  const state = new Map<string, 1 | 2>();
  const loops = (c: string): boolean => {
    if (state.get(c) === 2) return false;
    if (state.get(c) === 1) return true;
    state.set(c, 1);
    for (const d of deps.get(c) ?? []) if (loops(d)) return true;
    state.set(c, 2);
    return false;
  };
  for (let i = 0; i < params.length; i++) {
    if (deps.has(params[i]!.code) && loops(params[i]!.code))
      return { index: i, message: 'lab.validation.formulaLoop' };
  }
  return null;
}

export const labTestRefSchema = z.object({ testId: uuidSchema });

export const labTestCheckSchema = z.object({
  testId: uuidSchema,
  expectedUpdatedAt: z.string().min(10).max(40),
});

export const labPanelCancelSchema = z.object({
  id: uuidSchema,
  reason: text(200, 3),
});
