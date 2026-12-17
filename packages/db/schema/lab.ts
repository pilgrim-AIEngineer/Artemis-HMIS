/**
 * Lab test setup (LAB-01, docs/04 §8, docs/16 §1). `lab_test` (in masters) is the orderable,
 * billable test; `lab_parameter` holds the values entered and printed for it (CBC → Hb, TLC …),
 * `lab_reference_range` their normal ranges and critical limits by sex, age band and pregnancy
 * trimester, and `lab_panel` bundles orderable tests (ANC profile). Rows are soft-cancelled, never
 * deleted (AGENTS.md rule 4); audit/touch triggers are attached in the `_audit` migration.
 */
import { LAB_RANGE_SEXES, LAB_RESULT_TYPES, type LabOption } from '@hmis/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, cancelChecks, cancelColumns, idColumn, sqlIn } from './columns';
import { labTest, service } from './masters';
import { facilityRef } from './platform';

/** Lab values; JS numbers are precise enough for any analyte and avoid string handling. */
const labValue = () => numeric({ mode: 'number' });

export const labParameter = pgTable(
  'lab_parameter',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    labTestId: uuid()
      .notNull()
      .references(() => labTest.id),
    /** Report order within the test. */
    seq: integer().notNull(),
    /** Identifier used in formulas (`HB`, `TLC`), upper case, unique within the test. */
    code: text().notNull(),
    name: text().notNull(),
    /** Report sub-heading (e.g. "Differential count"). */
    section: text(),
    unit: text(),
    resultType: text().notNull().default('numeric'),
    decimals: smallint(),
    /** `option` results: the answers offered, each marked abnormal or not. */
    options: jsonb().$type<LabOption[]>().notNull().default([]),
    /** `formula` results: arithmetic over other parameter codes of the test. */
    formula: text(),
    /** Result entry warns when a value moved more than this % since the patient's last one. */
    deltaPercent: smallint(),
    /** Analyser channel code for a later machine link (docs/16 §5). */
    machineCode: text(),
    ...cancelColumns(),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_parameter_code_key')
      .on(t.labTestId, sql`lower(${t.code})`)
      .where(sql`${t.status} = 'active'`),
    index('lab_parameter_test_idx').on(t.labTestId, t.seq),
    check('lab_parameter_code_format', sql`${t.code} ~ '^[A-Z][A-Z0-9_]{0,15}$'`),
    check('lab_parameter_result_type', sqlIn(t.resultType, LAB_RESULT_TYPES)),
    check('lab_parameter_decimals', sql`${t.decimals} is null or ${t.decimals} between 0 and 4`),
    check('lab_parameter_options_array', sql`jsonb_typeof(${t.options}) = 'array'`),
    check('lab_parameter_formula', sql`(${t.resultType} = 'formula') = (${t.formula} is not null)`),
    check(
      'lab_parameter_delta',
      sql`${t.deltaPercent} is null or ${t.deltaPercent} between 1 and 1000`,
    ),
    ...cancelChecks('lab_parameter', t),
  ],
);

export const labReferenceRange = pgTable(
  'lab_reference_range',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    parameterId: uuid()
      .notNull()
      .references(() => labParameter.id),
    /** `any`, `F` or `M` (as `patient.sex`). */
    sex: text().notNull().default('any'),
    ageMinDays: integer().notNull().default(0),
    /** Exclusive; null = no upper end. */
    ageMaxDays: integer(),
    /** 1–3 for a pregnancy-specific range; null otherwise. */
    trimester: smallint(),
    low: labValue(),
    high: labValue(),
    criticalLow: labValue(),
    criticalHigh: labValue(),
    textRange: text(),
    ...cancelColumns(),
    ...auditColumns(),
  },
  (t) => [
    index('lab_reference_range_parameter_idx').on(t.parameterId),
    check('lab_reference_range_sex', sqlIn(t.sex, LAB_RANGE_SEXES)),
    check(
      'lab_reference_range_age',
      sql`${t.ageMinDays} >= 0 and (${t.ageMaxDays} is null or ${t.ageMaxDays} > ${t.ageMinDays})`,
    ),
    check(
      'lab_reference_range_trimester',
      sql`${t.trimester} is null or ${t.trimester} between 1 and 3`,
    ),
    check(
      'lab_reference_range_limits',
      sql`(${t.low} is null or ${t.high} is null or ${t.low} <= ${t.high})
        and (${t.criticalLow} is null or ${t.low} is null or ${t.criticalLow} <= ${t.low})
        and (${t.criticalHigh} is null or ${t.high} is null or ${t.criticalHigh} >= ${t.high})`,
    ),
    ...cancelChecks('lab_reference_range', t),
  ],
);

export const labPanel = pgTable(
  'lab_panel',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    code: text().notNull(),
    name: text().notNull(),
    /** A billing service when the panel is priced as a whole; null = each test is charged. */
    serviceId: uuid().references(() => service.id),
    ...cancelColumns(),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_panel_code_key')
      .on(t.facilityId, sql`lower(${t.code})`)
      .where(sql`${t.status} = 'active'`),
    check('lab_panel_code_format', sql`${t.code} ~ '^[A-Z][A-Z0-9-]{0,15}$'`),
    ...cancelChecks('lab_panel', t),
  ],
);

export const labPanelItem = pgTable(
  'lab_panel_item',
  {
    id: idColumn(),
    facilityId: facilityRef(),
    panelId: uuid()
      .notNull()
      .references(() => labPanel.id),
    labTestId: uuid()
      .notNull()
      .references(() => labTest.id),
    seq: integer().notNull(),
    ...cancelColumns(),
    ...auditColumns(),
  },
  (t) => [
    uniqueIndex('lab_panel_item_key')
      .on(t.panelId, t.labTestId)
      .where(sql`${t.status} = 'active'`),
    index('lab_panel_item_test_idx').on(t.labTestId),
    ...cancelChecks('lab_panel_item', t),
  ],
);
