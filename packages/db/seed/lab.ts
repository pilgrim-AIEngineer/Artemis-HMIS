/**
 * LAB-01 seed (docs/33 §6): result lines for every lab test that has none yet, and the panels of
 * docs/16 §1. Idempotent: a test that ever had lines (even all removed later) is left alone, and
 * a panel code already present is not touched. Units and ranges stay empty for the pathologist.
 * LAB-02: the usual sample and tube are suggested for unchecked tests that have neither.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { labPanel, labPanelItem, labParameter, labTest } from '../schema';
import type { Tx } from '../src/tx';
import { LAB_PANELS, LAB_PARAMETERS, singleParameterCode } from './data/lab-parameters';
import { LAB_TUBES } from './data/lab-tests';

export async function seedLabSetup(
  tx: Tx,
  facilityId: string,
): Promise<{ lab_parameter: number; lab_panel: number; lab_test_tube: number }> {
  let tubes = 0;
  for (const [code, [sampleType, container]] of Object.entries(LAB_TUBES)) {
    const done = await tx
      .update(labTest)
      .set({ sampleType, container })
      .where(
        and(
          eq(labTest.facilityId, facilityId),
          sql`upper(${labTest.code}) = ${code}`,
          isNull(labTest.sampleType),
          isNull(labTest.container),
          isNull(labTest.checkedAt),
        ),
      )
      .returning({ id: labTest.id });
    tubes += done.length;
  }
  const tests = await tx
    .select({
      id: labTest.id,
      code: labTest.code,
      name: labTest.name,
      resultType: labTest.resultType,
      unit: labTest.unit,
      decimals: labTest.decimals,
    })
    .from(labTest)
    .where(
      and(
        eq(labTest.facilityId, facilityId),
        eq(labTest.status, 'active'),
        sql`not exists (select 1 from ${labParameter} p where p.lab_test_id = ${labTest.id})`,
      ),
    );

  const rows: (typeof labParameter.$inferInsert)[] = [];
  for (const t of tests) {
    const seeded = LAB_PARAMETERS[t.code.toUpperCase()];
    if (seeded) {
      seeded.forEach((p, i) =>
        rows.push({
          id: uuidv7(),
          facilityId,
          labTestId: t.id,
          seq: (i + 1) * 10,
          code: p.code,
          name: p.name,
          section: p.section ?? null,
          resultType: p.resultType ?? 'numeric',
          options: p.options ?? [],
          formula: p.formula ?? null,
        }),
      );
    } else {
      const resultType = t.resultType === 'formula' ? 'numeric' : t.resultType;
      rows.push({
        id: uuidv7(),
        facilityId,
        labTestId: t.id,
        seq: 10,
        code: singleParameterCode(t.code),
        name: t.name,
        unit: t.unit,
        decimals: t.decimals !== null && t.decimals <= 4 ? t.decimals : null,
        resultType,
      });
    }
  }
  if (rows.length > 0) await tx.insert(labParameter).values(rows);

  const existingPanels = new Set(
    (
      await tx
        .select({ code: labPanel.code })
        .from(labPanel)
        .where(eq(labPanel.facilityId, facilityId))
    ).map((p) => p.code.toUpperCase()),
  );
  const wanted = LAB_PANELS.filter((p) => !existingPanels.has(p.code));
  let panels = 0;
  if (wanted.length > 0) {
    const codes = [...new Set(wanted.flatMap((p) => p.tests))];
    const ids = new Map(
      (
        await tx
          .select({ id: labTest.id, code: labTest.code })
          .from(labTest)
          .where(
            and(
              eq(labTest.facilityId, facilityId),
              eq(labTest.status, 'active'),
              inArray(sql`upper(${labTest.code})`, codes),
            ),
          )
      ).map((t) => [t.code.toUpperCase(), t.id]),
    );
    for (const p of wanted) {
      const testIds = p.tests.map((c) => ids.get(c)).filter((x): x is string => !!x);
      if (testIds.length < 2) continue;
      const panelId = uuidv7();
      await tx.insert(labPanel).values({ id: panelId, facilityId, code: p.code, name: p.name });
      panels += 1;
      await tx.insert(labPanelItem).values(
        testIds.map((labTestId, i) => ({
          id: uuidv7(),
          facilityId,
          panelId,
          labTestId,
          seq: (i + 1) * 10,
        })),
      );
    }
  }
  return { lab_parameter: rows.length, lab_panel: panels, lab_test_tube: tubes };
}
