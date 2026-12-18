import {
  cancelLabPanel,
  getLabTestSetup,
  LabSetupError,
  listLabPanels,
  listLabTestSetup,
  markLabTestChecked,
  saveLabPanel,
  listLabServices,
  saveLabTestSetup,
} from '@hmis/db';
import {
  labPanelCancelSchema,
  labPanelSaveSchema,
  labTestCheckSchema,
  labTestRefSchema,
  labTestSetupSaveSchema,
} from '@hmis/shared';
import { appError, protectedProcedure, router } from '../../init';

/**
 * Lab test setup (LAB-01, docs/16 §1). Editing lines, ranges and panels needs `lab.master.manage`
 * (pathologist, owner); the "checked" stamp needs the signatory's `lab.result.verify`. Test codes,
 * names and billing links stay in the admin masters (`admin.masters.manage`).
 */
const manage = protectedProcedure.meta({ permission: 'lab.master.manage' });
const verify = protectedProcedure.meta({ permission: 'lab.result.verify' });

async function mapped<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof LabSetupError) {
      const code =
        err.key === 'lab.error.notFound'
          ? 'NOT_FOUND'
          : err.key === 'lab.error.stale' || err.key === 'lab.error.panelCodeTaken'
            ? 'CONFLICT'
            : 'BAD_REQUEST';
      throw appError(code, `errors.${err.key}`);
    }
    throw err;
  }
}

export const labSetupRouter = router({
  /** Every active lab test with its setup progress. */
  list: manage.query(({ ctx }) => ctx.tx((tx) => listLabTestSetup(tx, ctx.auth.facilityId))),

  /** One test's sample details, lines and ranges. */
  get: manage.input(labTestRefSchema).query(({ ctx, input }) =>
    ctx.tx(async (tx) => {
      const setup = await getLabTestSetup(tx, ctx.auth.facilityId, input.testId);
      if (!setup) throw appError('NOT_FOUND', 'errors.lab.error.notFound');
      return setup;
    }),
  ),

  /** Save lines and ranges as edited; clears the "checked" stamp when anything changed. */
  save: manage
    .input(labTestSetupSaveSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          saveLabTestSetup(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input,
            ctx.now(),
          ),
        ),
      ),
    ),

  /** The signatory confirms the setup as it stands. */
  markChecked: verify
    .input(labTestCheckSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          markLabTestChecked(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input.testId,
            input.expectedUpdatedAt,
            ctx.now(),
          ),
        ),
      ),
    ),

  panels: manage.query(({ ctx }) => ctx.tx((tx) => listLabPanels(tx, ctx.auth.facilityId))),

  /** Lab billing services a panel may be priced as. */
  panelServices: manage.query(({ ctx }) =>
    ctx.tx((tx) => listLabServices(tx, ctx.auth.facilityId)),
  ),

  savePanel: manage
    .input(labPanelSaveSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          saveLabPanel(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input,
            ctx.now(),
          ),
        ),
      ),
    ),

  cancelPanel: manage
    .input(labPanelCancelSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          cancelLabPanel(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input.id,
            input.reason,
            ctx.now(),
          ),
        ),
      ),
    ),
});
