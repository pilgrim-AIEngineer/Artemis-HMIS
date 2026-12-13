import {
  cancelRxTemplate,
  listRxTemplates,
  RxTemplateError,
  saveRxTemplate,
  templateDoctors,
} from '@hmis/db';
import { cancelRxTemplateSchema, listRxTemplatesSchema, saveRxTemplateSchema } from '@hmis/shared';
import { appError, protectedProcedure, router } from '../../init';

/**
 * Rx templates / "Rx sets" (OPD-08, docs/11 §2.3). Keeping them needs `rx.template.manage`
 * (doctor, doctor's assistant, owner); the transcription screen receives the doctor's templates
 * with `rx.context` under `rx.transcribe`.
 */
const manage = protectedProcedure.meta({ permission: 'rx.template.manage' });

async function mapped<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof RxTemplateError) {
      const code =
        err.key === 'rxTemplate.notFound'
          ? 'NOT_FOUND'
          : err.key === 'rxTemplate.codeTaken'
            ? 'CONFLICT'
            : 'BAD_REQUEST';
      throw appError(code, `errors.${err.key}`);
    }
    throw err;
  }
}

export const rxTemplatesRouter = router({
  /** Active templates (one doctor's and the shared ones, or all) and the doctors to pick from. */
  list: manage.input(listRxTemplatesSchema).query(({ ctx, input }) =>
    ctx.tx(async (tx) => ({
      templates: await listRxTemplates(tx, ctx.auth.facilityId, input.doctorId ?? null),
      doctors: await templateDoctors(tx, ctx.auth.facilityId),
    })),
  ),

  /** Create, or replace the template named by `id`. */
  save: manage
    .input(saveRxTemplateSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          saveRxTemplate(tx, { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId }, input),
        ),
      ),
    ),

  /** Take a template out of use, with a reason. */
  cancel: manage
    .input(cancelRxTemplateSchema)
    .mutation(({ ctx, input }) =>
      mapped(() =>
        ctx.tx((tx) =>
          cancelRxTemplate(
            tx,
            { facilityId: ctx.auth.facilityId, userId: ctx.auth.userId },
            input,
            ctx.now(),
          ),
        ),
      ),
    ),
});
