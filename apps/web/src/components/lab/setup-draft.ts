/**
 * Editable draft of one lab test's setup (LAB-01). Inputs hold text exactly as typed; `draftToInput`
 * turns it into the save payload that the shared zod schema validates, and `issuesByPath` maps zod
 * issues back onto the fields. Pure functions, unit-tested.
 */
import {
  fromAgeDays,
  isNumericResultType,
  toAgeDays,
  type LabAgeUnit,
  type LabOption,
  type LabRangeSex,
  type LabResultType,
} from '@hmis/shared';

export interface SetupRangeView {
  id: string;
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

export interface SetupParameterView {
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
  ranges: SetupRangeView[];
}

export interface SetupView {
  id: string;
  version: string;
  sampleType: string | null;
  container: string | null;
  method: string | null;
  tatHours: number | null;
  isOutsourced: boolean;
  outsourceLab: string | null;
  parameters: SetupParameterView[];
}

export interface RangeDraft {
  key: string;
  id: string | null;
  sex: LabRangeSex;
  ageMin: string;
  ageMinUnit: LabAgeUnit;
  ageMax: string;
  ageMaxUnit: LabAgeUnit;
  trimester: '' | '1' | '2' | '3';
  low: string;
  high: string;
  criticalLow: string;
  criticalHigh: string;
  textRange: string;
}

export interface ParamDraft {
  key: string;
  id: string | null;
  code: string;
  name: string;
  section: string;
  unit: string;
  resultType: LabResultType;
  decimals: string;
  options: LabOption[];
  formula: string;
  deltaPercent: string;
  ranges: RangeDraft[];
}

export interface SetupDraft {
  sampleType: string;
  container: string;
  method: string;
  tatHours: string;
  isOutsourced: boolean;
  outsourceLab: string;
  parameters: ParamDraft[];
}

let seq = 0;
export const newKey = (): string => `k${++seq}`;

const s = (v: string | null | undefined) => v ?? '';
const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));

export function emptyRange(): RangeDraft {
  return {
    key: newKey(),
    id: null,
    sex: 'any',
    ageMin: '0',
    ageMinUnit: 'y',
    ageMax: '',
    ageMaxUnit: 'y',
    trimester: '',
    low: '',
    high: '',
    criticalLow: '',
    criticalHigh: '',
    textRange: '',
  };
}

export function emptyParam(code = '', name = ''): ParamDraft {
  return {
    key: newKey(),
    id: null,
    code,
    name,
    section: '',
    unit: '',
    resultType: 'numeric',
    decimals: '',
    options: [],
    formula: '',
    deltaPercent: '',
    ranges: [],
  };
}

export function rangeToDraft(r: SetupRangeView): RangeDraft {
  const min = fromAgeDays(r.ageMinDays);
  const max = r.ageMaxDays === null ? null : fromAgeDays(r.ageMaxDays);
  return {
    key: newKey(),
    id: r.id,
    sex: r.sex,
    // A band starting at birth reads "0 y" next to an upper end in years.
    ageMin: String(min.value),
    ageMinUnit: r.ageMinDays === 0 ? (max?.unit ?? 'y') : min.unit,
    ageMax: max ? String(max.value) : '',
    ageMaxUnit: max?.unit ?? (r.ageMinDays === 0 ? 'y' : min.unit),
    trimester: r.trimester ? (String(r.trimester) as '1' | '2' | '3') : '',
    low: n(r.low),
    high: n(r.high),
    criticalLow: n(r.criticalLow),
    criticalHigh: n(r.criticalHigh),
    textRange: s(r.textRange),
  };
}

export function setupToDraft(v: SetupView): SetupDraft {
  return {
    sampleType: s(v.sampleType),
    container: s(v.container),
    method: s(v.method),
    tatHours: n(v.tatHours),
    isOutsourced: v.isOutsourced,
    outsourceLab: s(v.outsourceLab),
    parameters: v.parameters.map((p) => ({
      key: newKey(),
      id: p.id,
      code: p.code,
      name: p.name,
      section: s(p.section),
      unit: s(p.unit),
      resultType: p.resultType,
      decimals: n(p.decimals),
      options: p.options.map((o) => ({ ...o })),
      formula: s(p.formula),
      deltaPercent: n(p.deltaPercent),
      ranges: p.ranges.map(rangeToDraft),
    })),
  };
}

/** '' → null; otherwise a number (NaN for junk, which the schema reports as invalid). */
const num = (v: string): number | null => {
  const t = v.trim().replace(',', '.');
  return t === '' ? null : Number(t);
};
const int = (v: string): number | null => {
  const x = num(v);
  return x === null ? null : x;
};
const blank = (v: string): string | null => (v.trim() === '' ? null : v);

/** The save payload (unvalidated: the caller runs the shared zod schema on it). */
export function draftToInput(testId: string, version: string, d: SetupDraft) {
  return {
    testId,
    expectedUpdatedAt: version,
    sampleType: blank(d.sampleType),
    container: blank(d.container),
    method: blank(d.method),
    tatHours: int(d.tatHours),
    isOutsourced: d.isOutsourced,
    outsourceLab: d.isOutsourced ? blank(d.outsourceLab) : null,
    parameters: d.parameters.map((p) => {
      const numeric = isNumericResultType(p.resultType);
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        section: blank(p.section),
        unit: blank(p.unit),
        resultType: p.resultType,
        decimals: numeric ? int(p.decimals) : null,
        options: p.resultType === 'option' ? p.options : [],
        formula: p.resultType === 'formula' ? blank(p.formula) : null,
        deltaPercent: numeric ? int(p.deltaPercent) : null,
        ranges: p.ranges.map((r) => {
          const min = num(r.ageMin);
          const max = num(r.ageMax);
          return {
            id: r.id,
            sex: r.sex,
            ageMinDays: min === null ? 0 : toAgeDays(min, r.ageMinUnit),
            ageMaxDays: max === null ? null : toAgeDays(max, r.ageMaxUnit),
            trimester: r.trimester === '' ? null : Number(r.trimester),
            low: numeric ? num(r.low) : null,
            high: numeric ? num(r.high) : null,
            criticalLow: numeric ? num(r.criticalLow) : null,
            criticalHigh: numeric ? num(r.criticalHigh) : null,
            textRange: blank(r.textRange),
          };
        }),
      };
    }),
  };
}

/** Same content (keys of the draft rows ignored). */
export function sameSetup(testId: string, a: SetupDraft, b: SetupDraft): boolean {
  return (
    JSON.stringify(draftToInput(testId, '', a)) === JSON.stringify(draftToInput(testId, '', b))
  );
}

/** zod issues keyed by their dotted path ("parameters.2.ranges.0.low"); first message wins. */
export function issuesByPath(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of issues) {
    const k = i.path.map(String).join('.');
    if (!out.has(k)) out.set(k, i.message);
  }
  return out;
}

/** Indexes of lines that have at least one problem (to open them). */
export function paramsWithIssues(errors: ReadonlyMap<string, string>): Set<number> {
  const out = new Set<number>();
  for (const k of errors.keys()) {
    const m = /^parameters\.(\d+)/.exec(k);
    if (m) out.add(Number(m[1]));
  }
  return out;
}
