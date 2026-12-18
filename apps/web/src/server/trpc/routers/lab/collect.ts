import {
  collectLabSample,
  getLabVisit,
  LabCollectError,
  labCollectionWorklist,
  rejectLabSample,
} from '@hmis/db';
import { labCollectSchema, labRejectSchema, labVisitRefSchema } from '@hmis/shared';
import { appError, protectedProcedure, router } from '../../init';

/**
 * Lab sample collection (LAB-02, docs/16 §2 step 2): the worklist, a visit's tests by tube,
 * collecting a tube and rejecting one. All need `lab.sample.collect` (lab technician,
 * pathologist). The payment rule (docs/40 L-2) is checked in `collectLabSample`, not here.
 */
const collect = protectedProcedure.meta({ permission: 'lab.sample.collect' });

async function mapped<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof LabCollectError) {
      const code =
        err.key === 'lab.error.visitNotFound' || err.key === 'lab.error.sampleNotFound'
          ? 'NOT_FOUND'
          : err.key === 'lab.error.alreadyCollected' || err.key === 'lab.error.sampleNotCollected'
            ? 'CONFLICT'
            : 'BAD_REQUEST';
      throw appError(code, `errors.${err.key}`);
    }
    throw err;
  }
}

export const labCollectRouter = router({
  /** Visits with lab work this week, in the order the counter works them. */
  worklist: collect.query(({ ctx }) =>
    ctx.tx((tx) => labCollectionWorklist(tx, ctx.auth.facilityId, ctx.now())),
  ),

  /** One visit: tests still to collect by tube, and the tubes taken. */
  visit: collect.input(labVisitRefSchema).query(({ ctx, input }) =>
    ctx.tx(async (tx) => {
      const v = await getLabVisit(tx, ctx.auth.facilityId, input.encounterId);
      if (!v) throw appError('NOT_FOUND', 'errors.lab.error.visitNotFound');
      return v;
    }),
  ),

  /** Collect one tube with the given tests. */
  collect: collect
    .input(labCollectSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          collectLabSample(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input,
            ctx.now(),
          ),
        ),
      ),
    ),

  /** Reject a collected tube; its tests wait for a new one. */
  reject: collect
    .input(labRejectSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          rejectLabSample(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input,
            ctx.now(),
          ),
        ),
      ),
    ),
});
