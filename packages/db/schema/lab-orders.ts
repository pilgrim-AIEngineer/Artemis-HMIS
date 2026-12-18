/**
 * Lab orders and samples (LAB-02, docs/04 §8, docs/16 §2). A visit's lab work gets one
 * `lab_order` with a lab number (`LB/26-27/000123`, written on tubes as `123`); each tube is a
 * `lab_sample` with a letter (`123-A`); `lab_order_item` is one ordered test, pointing at the tube
 * it is in. A rejected tube stays on record; its tests move to the new tube (`replaces_sample_id`).
 * Nothing is deleted (AGENTS.md rule 4); audit/touch triggers come from the `_audit` migration.
 */
import {
  LAB_COLLECT_BASES,
  LAB_ITEM_STATES,
  LAB_REJECT_REASONS,
  LAB_SAMPLE_STATES,
} from '@hmis/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { clinicalOrder } from './clinical';
import { auditColumns, cancelChecks, cancelColumns, idColumn, sqlIn } from './columns';
import { labTest } from './masters';
import { patient } from './patient';
import { appUser, facilityRef } from './platform';
import { encounter } from './visit';

export const labOrder = pgTable(
  'lab_order',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    /** `LB/26-27/000123` from the `lab_order` number series. */
    number: text().notNull(),
    /** The series value (`123`): what is written on the tubes. */
    seq: integer().notNull(),
    encounterId: uuid()
      .notNull()
      .references(() => encounter.id),
    patientId: uuid()
      .notNull()
      .references(() => patient.id),
    ...cancelColumns(),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_order_number_key').on(t.facilityId, t.number),
    // One lab number per visit: tests collected later join the same order.
    uniqueIndex('lab_order_encounter_key')
      .on(t.encounterId)
      .where(sql`${t.status} = 'active'`),
    index('lab_order_patient_idx').on(t.patientId),
    check('lab_order_seq', sql`${t.seq} > 0`),
    ...cancelChecks('lab_order', t),
  ],
);

export const labSample = pgTable(
  'lab_sample',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    labOrderId: uuid()
      .notNull()
      .references(() => labOrder.id),
    /** Tube letter within the order: A … Z, AA … AZ. */
    letter: text().notNull(),
    /** Copied from the tests at collection, so later setup edits do not rewrite history. */
    container: text(),
    sampleType: text(),
    state: text().notNull().default('collected'),
    collectedAt: timestamp({ withTimezone: true }).notNull(),
    collectedBy: uuid()
      .notNull()
      .references(() => appUser.id),
    /** The rejected tube this one was drawn again for. */
    replacesSampleId: uuid().references((): AnyPgColumn => labSample.id),
    rejectReason: text(),
    rejectNote: text(),
    rejectedBy: uuid().references(() => appUser.id),
    rejectedAt: timestamp({ withTimezone: true }),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_sample_letter_key').on(t.labOrderId, t.letter),
    index('lab_sample_collected_idx').on(t.facilityId, t.collectedAt),
    check('lab_sample_letter', sql`${t.letter} ~ '^A?[A-Z]$'`),
    check('lab_sample_state', sqlIn(t.state, LAB_SAMPLE_STATES)),
    check(
      'lab_sample_reject_reason',
      sql`${t.rejectReason} is null or ${sqlIn(t.rejectReason, LAB_REJECT_REASONS)}`,
    ),
    check(
      'lab_sample_rejected_fields',
      sql`(${t.state} = 'rejected') = (${t.rejectReason} is not null and ${t.rejectedAt} is not null and ${t.rejectedBy} is not null)`,
    ),
  ],
);

export const labOrderItem = pgTable(
  'lab_order_item',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    labOrderId: uuid()
      .notNull()
      .references(() => labOrder.id),
    clinicalOrderId: uuid()
      .notNull()
      .references(() => clinicalOrder.id),
    labTestId: uuid()
      .notNull()
      .references(() => labTest.id),
    /** The tube the test is in now (after a rejection: the redrawn one once collected). */
    labSampleId: uuid()
      .notNull()
      .references(() => labSample.id),
    state: text().notNull().default('collected'),
    /** Why it could be collected (docs/40 L-2): `paid`, `emergency`, or `override` with a reason. */
    collectBasis: text().notNull(),
    overrideReason: text(),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_order_item_test_key').on(t.clinicalOrderId, t.labTestId),
    index('lab_order_item_order_idx').on(t.labOrderId),
    index('lab_order_item_sample_idx').on(t.labSampleId),
    check('lab_order_item_state', sqlIn(t.state, LAB_ITEM_STATES)),
    check('lab_order_item_basis', sqlIn(t.collectBasis, LAB_COLLECT_BASES)),
    check(
      'lab_order_item_override',
      sql`(${t.collectBasis} = 'override') = (${t.overrideReason} is not null)`,
    ),
  ],
);
