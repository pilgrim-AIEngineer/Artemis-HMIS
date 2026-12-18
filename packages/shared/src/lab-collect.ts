/**
 * Lab sample collection (LAB-02, docs/16 §2 step 2). Tubes are labelled by hand (docs/40 L-1): a
 * visit gets one lab number and each tube a letter, written as `123-A`. Collection needs a paid
 * bill, except for emergencies (L-2); anything else needs a written reason.
 */
import { z } from 'zod';
import type { EncounterType, QueuePriority } from './visits';

export const LAB_SAMPLE_STATES = ['collected', 'rejected'] as const;
export type LabSampleState = (typeof LAB_SAMPLE_STATES)[number];

/** A test of a collected visit: in a good tube, or waiting for a new one after a rejection. */
export const LAB_ITEM_STATES = ['collected', 'recollect'] as const;
export type LabItemState = (typeof LAB_ITEM_STATES)[number];

/** Why a test could be collected: its bill was paid, the visit is an emergency, or a reason given. */
export const LAB_COLLECT_BASES = ['paid', 'emergency', 'override'] as const;
export type LabCollectBasis = (typeof LAB_COLLECT_BASES)[number];

export const LAB_REJECT_REASONS = [
  'haemolysed',
  'clotted',
  'insufficient',
  'wrong_container',
  'unlabelled',
  'marked_by_mistake',
  'other',
] as const;
export type LabRejectReason = (typeof LAB_REJECT_REASONS)[number];

/** Most tubes one visit can have (A–Z, then AA–AZ). */
export const LAB_MAX_TUBES = 52;
export const LAB_MAX_TUBE_TESTS = 40;

/** Visits whose samples may be taken before payment (docs/40 L-2). */
const EMERGENCY_TYPES: readonly EncounterType[] = ['emergency', 'ipd', 'daycare'];
const EMERGENCY_PRIORITIES: readonly QueuePriority[] = ['emergency', 'labour'];

export function isLabEmergency(type: string, priority: string | null): boolean {
  return (
    EMERGENCY_TYPES.includes(type as EncounterType) ||
    EMERGENCY_PRIORITIES.includes(priority as QueuePriority)
  );
}

/**
 * How an order may be collected without a reason: `paid` when it is on a final bill with nothing
 * left to pay, `emergency` for an emergency, labour, IPD or day-care visit; null = not yet.
 */
export function labCollectBasis(o: {
  billStatus: string | null;
  billBalancePaise: bigint | null;
  encounterType: string;
  encounterPriority: string | null;
}): Exclude<LabCollectBasis, 'override'> | null {
  if (o.billStatus === 'final' && o.billBalancePaise !== null && o.billBalancePaise <= 0n)
    return 'paid';
  if (isLabEmergency(o.encounterType, o.encounterPriority)) return 'emergency';
  return null;
}

/** Tube letters in collection order: A … Z, AA … AZ. */
export function tubeLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= LAB_MAX_TUBES) {
    throw new RangeError(`tube index ${index}`);
  }
  const A = 'A'.charCodeAt(0);
  return index < 26 ? String.fromCharCode(A + index) : `A${String.fromCharCode(A + index - 26)}`;
}

/** What the technician writes on the tube: `123-A`. */
export function tubeLabel(labSeq: number, letter: string): string {
  return `${labSeq}-${letter}`;
}

/**
 * Tests share a tube when they need the same container and sample. Unknown ones (setup not done)
 * each get a tube of their own rather than being guessed together.
 */
export function tubeKey(t: {
  labTestId: string;
  container: string | null;
  sampleType: string | null;
}): string {
  const norm = (s: string | null) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const c = norm(t.container);
  const s = norm(t.sampleType);
  return c || s ? `${c}|${s}` : `test:${t.labTestId}`;
}

/** Colour of the tube cap or container, for a dot beside it; null when not a known kind. */
export type TubeColour = 'lavender' | 'red' | 'grey' | 'blue' | 'yellow' | 'green' | 'white';
export function tubeColour(container: string | null): TubeColour | null {
  const c = (container ?? '').toLowerCase();
  if (!c) return null;
  if (c.includes('edta')) return 'lavender';
  if (c.includes('fluoride')) return 'grey';
  if (c.includes('citrate')) return 'blue';
  if (c.includes('heparin')) return 'green';
  if (c.includes('plain') || c.includes('sst') || c.includes('serum')) return 'red';
  if (c.includes('urine') || c.includes('stool') || c.includes('sterile')) return 'yellow';
  if (c.includes('swab')) return 'white';
  return null;
}

const uuid = z.uuid();

export const labCollectItemSchema = z.object({ clinicalOrderId: uuid, labTestId: uuid });
export type LabCollectItem = z.infer<typeof labCollectItemSchema>;

/** One tube: the tests going into it, and a reason when any of them is not paid for yet. */
export const labCollectSchema = z
  .object({
    encounterId: uuid,
    items: z.array(labCollectItemSchema).min(1).max(LAB_MAX_TUBE_TESTS),
    overrideReason: z
      .string()
      .trim()
      .max(200)
      .transform((s) => s || null)
      .nullish(),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.items.forEach((i, n) => {
      const k = `${i.clinicalOrderId}:${i.labTestId}`;
      if (seen.has(k))
        ctx.addIssue({
          code: 'custom',
          message: 'lab.validation.duplicateTest',
          path: ['items', n],
        });
      seen.add(k);
    });
    if (v.overrideReason != null && v.overrideReason.length < 3) {
      ctx.addIssue({
        code: 'custom',
        message: 'lab.validation.reasonShort',
        path: ['overrideReason'],
      });
    }
  });
export type LabCollectInput = z.input<typeof labCollectSchema>;

export const labRejectSchema = z
  .object({
    sampleId: uuid,
    reason: z.enum(LAB_REJECT_REASONS),
    note: z
      .string()
      .trim()
      .max(200)
      .transform((s) => s || null)
      .nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.reason === 'other' && !v.note) {
      ctx.addIssue({ code: 'custom', message: 'lab.validation.noteRequired', path: ['note'] });
    }
  });
export type LabRejectInput = z.input<typeof labRejectSchema>;

export const labVisitRefSchema = z.object({ encounterId: uuid });
