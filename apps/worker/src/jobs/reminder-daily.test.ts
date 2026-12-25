import { writeSetting } from '@hmis/db';
import { clinicalNote, messageOutbox, patient, patientConsent } from '@hmis/db/schema';
import { IST, setupOpdFixture, type OpdFixture } from '@hmis/db/testing/opd';
import { addDays, parseIsoDate, reminderRunDate, toIsoDate } from '@hmis/shared';
import type { Logger } from '@hmis/shared/logger';
import { eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { createBoss, registerJobs } from '../boss';
import {
  REMINDER_DAILY_CRON,
  REMINDER_DAILY_QUEUE,
  REMINDER_DAILY_SCHEDULE,
  reminderDailyJob,
} from './reminder-daily';

let fx: OpdFixture;
let boss: PgBoss | undefined;

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', true));
});
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await fx.t.close();
});

const startBoss = async () => {
  boss = createBoss(fx.t.owner.$client.options.connectionString!);
  await boss.start();
  return boss;
};
const jobs = () => boss!.findJobs(REMINDER_DAILY_QUEUE);

it('a 19:00 missed while the worker was off gives one job after the start, not two', async () => {
  await (await startBoss()).createQueue(REMINDER_DAILY_QUEUE);
  await boss!.schedule(REMINDER_DAILY_QUEUE, REMINDER_DAILY_CRON, {}, REMINDER_DAILY_SCHEDULE);
  await boss!.stop({ graceful: false });
  // The last look at the schedule was 24 h ago: exactly one 19:00 lies in between.
  await fx.t.owner.execute(sql`update pgboss.version set cron_on = now() - interval '24 hours'`);
  await fx.t.owner.execute(sql`update pgboss.schedule set created_on = now() - interval '9 days'`);

  await startBoss();
  await vi.waitFor(async () => expect(await jobs()).toHaveLength(1), { timeout: 20_000 });
  await boss!.stop({ graceful: false });
  // Off again, over no 19:00 this time (the last look was a moment ago).
  await startBoss();
  await new Promise((r) => setTimeout(r, 6_000)); // the schedule is read at once, sent within 5 s
  expect(await jobs()).toHaveLength(1);
  await boss!.deleteAllJobs(REMINDER_DAILY_QUEUE);
}, 60_000);

it('a run with a failure is retried after a minute or more and tells nothing about the patient', async () => {
  const patientId = await fx.newPatient();
  const at = IST('2026-10-26T10:00:00');
  const own = { facilityId: fx.f.facilityId, patientId };
  await fx.run((tx) =>
    tx.insert(patientConsent).values({
      ...own,
      id: uuidv7(),
      kind: 'whatsapp',
      granted: true,
      at,
      method: 'verbal_recorded',
    }),
  );
  const { encounterId } = await fx.visit({ patientId }, at);
  const followUpDate = toIsoDate(addDays(parseIsoDate(reminderRunDate(new Date())), 2));
  await fx.t.owner
    .insert(clinicalNote)
    .values({ ...own, id: uuidv7(), encounterId, followUpDate, enteredBy: fx.f.userId });
  await fx.t.owner.execute(sql`alter table message_outbox add constraint test_fault check (false)`);

  const lines: unknown[] = [];
  const log = (...args: unknown[]) => void lines.push(args);
  const logger = { info: log, warn: log, error: log, child: () => logger } as unknown as Logger;
  await registerJobs(boss!, { logger, db: fx.t.app, filesDir: '/nonexistent' }, [reminderDailyJob]);
  const { retryLimit, retryDelay, retryBackoff } = REMINDER_DAILY_SCHEDULE;
  const id = (await boss!.send(
    REMINDER_DAILY_QUEUE,
    {},
    { retryLimit, retryDelay, retryBackoff },
  ))!;
  const job = await vi.waitFor(
    async () => {
      const [j] = await boss!.findJobs(REMINDER_DAILY_QUEUE, { id });
      expect(j).toMatchObject({ state: 'retry' });
      return j!;
    },
    { timeout: 15_000, interval: 200 },
  );
  expect(job.startAfter.getTime() - Date.now()).toBeGreaterThan(50_000);
  const [p] = await fx.t.owner.select().from(patient).where(eq(patient.id, patientId));
  const told = JSON.stringify([job.output, lines]);
  expect(told).toContain('follow-up 1, ANC 0, vaccine 0, other 0');
  for (const secret of [p!.fullName, p!.mobile!, patientId, 'insert into', 'params'])
    expect(told).not.toContain(secret);

  await fx.t.owner.execute(sql`alter table message_outbox drop constraint test_fault`);
  await fx.t.owner.execute(sql`update pgboss.job set start_after = now() where id = ${id}`);
  await vi.waitFor(
    async () =>
      expect(await boss!.findJobs(REMINDER_DAILY_QUEUE, { id })).toMatchObject([
        { state: 'completed' },
      ]),
    { timeout: 15_000 },
  );
  const rows = await fx.t.owner
    .select()
    .from(messageOutbox)
    .where(eq(messageOutbox.patientId, patientId));
  expect(rows).toHaveLength(1);
}, 60_000);
