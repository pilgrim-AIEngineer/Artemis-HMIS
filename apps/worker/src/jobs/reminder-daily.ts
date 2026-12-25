import { queueDailyRemindersAll, ReminderRunError } from '@hmis/db';
import { REMINDER_RUN_HOUR_IST } from '@hmis/shared';
import type { ScheduleOptions } from 'pg-boss';
import { z } from 'zod';
import { defineJob } from './types';

export const REMINDER_DAILY_QUEUE = 'reminder.daily';
/** 19:00 every day, hospital time (docs/01 §2). */
export const REMINDER_DAILY_CRON = `0 ${REMINDER_RUN_HOUR_IST} * * *`;
/**
 * A 19:00 that passed while the worker was off is run once when it is back. A failed run is retried
 * after 1, 2, 4 … minutes (up to twice that, pg-boss adds a random part), over 4 hours or more.
 */
export const REMINDER_DAILY_SCHEDULE: ScheduleOptions = {
  tz: 'Asia/Kolkata',
  missed: 'once',
  retryLimit: 8,
  retryDelay: 60,
  retryBackoff: true,
};

/** Queues tomorrow morning's follow-up, ANC and vaccine reminders into the outbox (MSG-01). */
export const reminderDailyJob = defineJob({
  name: REMINDER_DAILY_QUEUE,
  schema: z.object({}).strict(),
  async handle(_data, { db, logger }) {
    try {
      const run = await queueDailyRemindersAll(db, new Date());
      logger.info({ facilities: Object.keys(run).length }, 'daily reminders queued');
      return run;
    } catch (e) {
      const failed = e instanceof ReminderRunError ? e.failed : undefined;
      logger.warn({ failed }, 'some daily reminders not queued');
      throw e;
    }
  },
});
