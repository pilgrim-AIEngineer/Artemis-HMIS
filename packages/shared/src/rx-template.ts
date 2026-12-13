import { z } from 'zod';
import { noForbiddenTerms } from './compliance/forbidden-terms';
import { DRUG_FORMS } from './masters';
import { uuidSchema } from './primitives';
import {
  DURATION_UNITS,
  FREQUENCY_CODES,
  PATTERN_RE,
  RX_MAX_ITEMS,
  RX_MAX_ORDERS,
  RX_ROUTES,
  RX_TIMINGS,
  type DurationUnit,
  type FrequencyCode,
  type RxRoute,
  type RxTiming,
} from './rx';

/**
 * Rx templates ("Rx sets", OPD-08, docs/11 §2.3): a named set of medicine rows, orders, complaints,
 * diagnosis, advice and a follow-up interval that the assistant applies in one step. A gynae OPD
 * repeats the same sets all day (ANC by trimester, PCOS, post-LSCS …), so a template typed once
 * replaces six shorthand lines. The doctor can tick a template's short code on the paper sheet.
 *
 * Templates hold what the doctors decided; the software ships none (clinical content, docs/32 §5).
 * Applying a template only fills the screen: every row stays editable and is saved as typed.
 */

/** Short code the doctor ticks on the sheet and the assistant types after `/` (e.g. `ANC2`). */
export const RX_TEMPLATE_CODE_RE = /^[A-Za-z][A-Za-z0-9-]{0,9}$/;
export const RX_TEMPLATE_MAX = 200;
/** Templates of one doctor printed as tick boxes on the OPD sheet. */
export const RX_TEMPLATES_ON_SHEET = 8;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'validation.tooLong')
    .refine(...noForbiddenTerms('always'));
const optText = (max: number) =>
  text(max)
    .nullish()
    .transform((s) => s || null);

export const rxTemplateItemSchema = z
  .object({
    drugId: uuidSchema.nullable(),
    drugName: text(120).pipe(z.string().min(1, 'validation.required')),
    form: z.enum(DRUG_FORMS).nullable(),
    doseText: optText(40),
    frequencyCode: z.enum(FREQUENCY_CODES).nullable(),
    pattern: z.string().regex(PATTERN_RE, 'validation.rx.pattern').nullable(),
    timing: z.enum(RX_TIMINGS).nullable(),
    route: z.enum(RX_ROUTES).nullable(),
    durationValue: z.number().int().min(1).max(365).nullable(),
    durationUnit: z.enum(DURATION_UNITS).nullable(),
    /** A Hindi instruction the assistant reworded; null = built from the row. */
    instructionsHi: optText(300),
  })
  .refine((i) => (i.durationValue === null) === (i.durationUnit === null), {
    message: 'validation.rx.duration',
    path: ['durationValue'],
  });
export type RxTemplateItem = z.output<typeof rxTemplateItemSchema>;

export const rxTemplateBodySchema = z.object({
  items: z.array(rxTemplateItemSchema).max(RX_MAX_ITEMS).default([]),
  orderServiceIds: z
    .array(uuidSchema)
    .max(RX_MAX_ORDERS)
    .default([])
    .transform((a) => [...new Set(a)]),
  complaints: z
    .array(text(80).pipe(z.string().min(1)))
    .max(20)
    .default([]),
  diagnosis: optText(300),
  advice: z
    .array(text(120).pipe(z.string().min(1)))
    .max(20)
    .default([]),
  adviceText: optText(500),
  /** Follow-up after N days, applied only when the visit has no follow-up date yet. */
  followUpDays: z
    .number()
    .int()
    .min(1)
    .max(365)
    .nullish()
    .transform((v) => v ?? null),
});
export type RxTemplateBody = z.output<typeof rxTemplateBodySchema>;

/** At least one thing to apply. */
export const isEmptyTemplateBody = (b: RxTemplateBody) =>
  b.items.length === 0 &&
  b.orderServiceIds.length === 0 &&
  b.complaints.length === 0 &&
  b.advice.length === 0 &&
  !b.diagnosis &&
  !b.adviceText &&
  b.followUpDays === null;

export const saveRxTemplateSchema = z
  .object({
    /** Set to replace an existing template (its rows are overwritten, the change is audited). */
    id: uuidSchema.nullish().transform((v) => v ?? null),
    code: z
      .string()
      .trim()
      .regex(RX_TEMPLATE_CODE_RE, 'validation.rxTemplate.code')
      .transform((c) => c.toUpperCase()),
    name: text(80).pipe(z.string().min(2, 'validation.required')),
    /** The doctor whose template this is; null = every doctor of the hospital. */
    doctorId: uuidSchema.nullable(),
    /** Printed as a tick box on that doctor's OPD sheet. */
    showOnSheet: z.boolean().default(false),
    body: rxTemplateBodySchema,
  })
  .refine((t) => !isEmptyTemplateBody(t.body), {
    message: 'validation.rxTemplate.empty',
    path: ['body'],
  });
export type SaveRxTemplateInput = z.input<typeof saveRxTemplateSchema>;

export const cancelRxTemplateSchema = z.object({
  id: uuidSchema,
  reason: z.string().trim().min(3, 'validation.reason').max(200, 'validation.tooLong'),
});

export const listRxTemplatesSchema = z.object({
  /** Only this doctor's templates and the shared ones; omitted = all (manage screen). */
  doctorId: uuidSchema.nullish(),
});

/** A template as the screens see it (the server resolves drug and service names). */
export interface RxTemplateView {
  id: string;
  code: string;
  name: string;
  doctorId: string | null;
  doctorName: string | null;
  showOnSheet: boolean;
  body: RxTemplateBody;
  /** Drugs of the rows that are no longer active in the master: applied as free text. */
  inactiveDrugIds: string[];
  /** Ordered services with their names; inactive services are left out. */
  services: { id: string; name: string; kind: string }[];
  updatedAt: Date;
}

/**
 * Templates matching what follows `/` in the shorthand line: exact code first, then code prefix,
 * then a word of the name starting with the text, then the name containing it. Empty text lists
 * every template (the doctor's own before the shared ones, as given).
 */
export function matchTemplates<T extends { code: string; name: string }>(
  templates: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...templates];
  const rank = (t: T): number => {
    const code = t.code.toLowerCase();
    const name = t.name.toLowerCase();
    if (code === q) return 0;
    if (code.startsWith(q)) return 1;
    if (name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) return 2;
    if (name.includes(q)) return 3;
    return -1;
  };
  return templates
    .map((t, i) => ({ t, r: rank(t), i }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}

/** `/anc2` → `anc2`; null when the line is not a template command. */
export function templateCommand(line: string): string | null {
  const m = /^\s*\/(\S*)\s*$/.exec(line);
  return m ? m[1]! : null;
}

// ---------------------------------------------------------------- dosing habits (predictive)

/** How the visit's doctor usually writes a drug (from their saved Rx), most frequent first. */
export interface RxHabit {
  doseText: string | null;
  frequencyCode: FrequencyCode | null;
  pattern: string | null;
  timing: RxTiming | null;
  route: RxRoute | null;
  durationValue: number | null;
  durationUnit: DurationUnit | null;
  /** Times written this way. */
  uses: number;
}

/** Habits shown per drug in the type-ahead. */
export const RX_HABITS_PER_DRUG = 3;

/** True when the typed line already says how to take the drug (no suggestion is offered). */
export function lineHasDosing(p: {
  frequencyCode: FrequencyCode | null;
  pattern: string | null;
  durationValue: number | null;
}): boolean {
  return p.frequencyCode !== null || p.pattern !== null || p.durationValue !== null;
}

/**
 * The row fields a habit fills in: only those the typed line left empty, so what the assistant
 * typed always wins over the suggestion.
 */
export function fillFromHabit<
  R extends {
    doseText: string | null;
    frequencyCode: FrequencyCode | null;
    pattern: string | null;
    timing: RxTiming | null;
    route: RxRoute | null;
    durationValue: number | null;
    durationUnit: DurationUnit | null;
  },
>(row: R, h: RxHabit): R {
  const hasDuration = row.durationValue !== null;
  return {
    ...row,
    doseText: row.doseText ?? h.doseText,
    frequencyCode: row.frequencyCode ?? (row.pattern ? null : h.frequencyCode),
    pattern: row.pattern ?? (row.frequencyCode ? null : h.pattern),
    timing: row.timing ?? h.timing,
    route: row.route ?? h.route,
    durationValue: hasDuration ? row.durationValue : h.durationValue,
    durationUnit: hasDuration ? row.durationUnit : h.durationUnit,
  };
}
