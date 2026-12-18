import { createCallerFactory, router } from './init';
import { adminRouter } from './routers/admin';
import { ancRouter } from './routers/anc';
import { authRouter } from './routers/auth';
import { billingRouter } from './routers/billing';
import { dayCloseRouter } from './routers/billing/day-close';
import { healthRouter } from './routers/health';
import { importerRouter } from './routers/importer';
import { labSetupRouter } from './routers/lab';
import { labCollectRouter } from './routers/lab/collect';
import { mastersRouter } from './routers/masters';
import { paedsRouter } from './routers/paeds';
import { patientsRouter } from './routers/patients';
import { printRouter } from './routers/print';
import { queueRouter } from './routers/queue';
import { reportsRouter } from './routers/reports';
import { rxRouter } from './routers/rx';
import { rxTemplatesRouter } from './routers/rx-templates';
import { timelineRouter } from './routers/timeline';
import { visitsRouter } from './routers/visits';
import { vitalsRouter } from './routers/vitals';

export const appRouter = router({
  health: healthRouter,
  auth: authRouter,
  admin: adminRouter,
  masters: mastersRouter,
  patients: patientsRouter,
  print: printRouter,
  visit: visitsRouter,
  queue: queueRouter,
  vitals: vitalsRouter,
  anc: ancRouter,
  paeds: paedsRouter,
  rx: rxRouter,
  rxTemplates: rxTemplatesRouter,
  timeline: timelineRouter,
  billing: billingRouter,
  dayClose: dayCloseRouter,
  reports: reportsRouter,
  importer: importerRouter,
  labSetup: labSetupRouter,
  labCollect: labCollectRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
