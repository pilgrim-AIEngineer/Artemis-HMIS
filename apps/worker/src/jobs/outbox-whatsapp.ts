import { readFile } from 'node:fs/promises';
import {
  claimDueMessages,
  activeFacilityIds,
  deferMessage,
  ensureMessageTemplates,
  loadSendContext,
  markAttemptFailed,
  markSent,
  markSkippedNoConsent,
  readSetting,
  withTx,
  type Db,
  type ClaimedMessage,
} from '@hmis/db';
import type { Logger } from '@hmis/shared/logger';
import {
  isMessageKind,
  normalizeMobile,
  templateParams,
  type MessagingProviderKey,
  type OpsAlert,
} from '@hmis/shared';
import { z } from 'zod';
import { absolutePath } from '../files';
import { createProvider, MessagingError, type MessagingProvider } from '../messaging';
import { AlertThrottle, alertSinksFromEnv, dispatchAlerts, type AlertSinks } from '../ops/alerts';
import { defineJob } from './types';

export const OUTBOX_WHATSAPP_QUEUE = 'outbox.whatsapp';
/** Every minute: the counter only queues rows, this drains them whenever the internet allows. */
export const OUTBOX_WHATSAPP_CRON = '* * * * *';
/** A message waiting for an approved template or a working provider login is looked at again later. */
const DEFER_MS = 15 * 60 * 1000;

export interface OutboxDeps {
  db: Db;
  filesDir: string;
  logger: Logger;
  providerFor: (key: MessagingProviderKey) => MessagingProvider;
  now?: () => Date;
}

export interface OutboxRun {
  sent: number;
  retried: number;
  failed: number;
  skippedNoConsent: number;
  deferred: number;
  /**
   * What each facility's provider said about our login or account in this run: the short code of
   * its refusal, or `null` when it accepted a message. Absent = this run does not tell.
   */
  account: Record<string, string | null>;
}

const errorOf = (e: unknown): { message: string; retryable: boolean; accountLevel: boolean } =>
  e instanceof MessagingError
    ? { message: e.message, retryable: e.retryable, accountLevel: e.accountLevel }
    : // Never put the raw error text (it may echo a number or a body) into the row.
      { message: 'send_error', retryable: true, accountLevel: false };

/** Puts claimed messages back for `DEFER_MS` without counting the attempt. */
async function putBack(
  d: OutboxDeps,
  messages: readonly ClaimedMessage[],
  reason: string,
  now: Date,
  out: OutboxRun,
): Promise<void> {
  for (const m of messages) {
    await deferMessage(d.db, m, reason, new Date(now.getTime() + DEFER_MS));
    out.deferred += 1;
  }
}

/**
 * Sends one claimed message: consent re-check, template approval, then the provider. Returns the
 * short error code when the provider refused our login or account, so the caller stops the batch.
 */
async function sendOne(
  d: OutboxDeps,
  provider: MessagingProvider,
  m: ClaimedMessage,
  now: Date,
  out: OutboxRun,
): Promise<string | null> {
  const ctx = await loadSendContext(d.db, m);
  if (!ctx.consent) {
    await markSkippedNoConsent(d.db, m);
    out.skippedNoConsent += 1;
    return null;
  }
  const to = normalizeMobile(m.toMobile);
  if (!isMessageKind(m.kind) || !to) {
    await markAttemptFailed(
      d.db,
      m,
      { message: to ? 'unknown_template' : 'invalid_mobile', retryable: false },
      now,
    );
    out.failed += 1;
    return null;
  }
  if (provider.requiresApprovedTemplates && ctx.templateApproved !== true) {
    await putBack(d, [m], 'template_not_approved', now, out);
    return null;
  }
  const params = templateParams(m.kind, m.language, {
    ...m.variables,
    hospitalName: ctx.hospitalName,
    hospitalPhone: ctx.hospitalPhone,
  });
  try {
    const sent = await provider.sendTemplate({
      to,
      templateName: ctx.providerTemplateName,
      language: m.language,
      params,
      idempotencyKey: m.id,
    });
    await markSent(d.db, m, sent.providerMessageId, now);
    out.sent += 1;
    d.logger.info({ messageId: m.id, kind: m.kind }, 'message sent');
  } catch (e) {
    const err = errorOf(e);
    if (err.accountLevel) {
      await putBack(d, [m], err.message, now, out);
      return err.message;
    }
    const result = await markAttemptFailed(d.db, m, err, now);
    out[result === 'failed' ? 'failed' : 'retried'] += 1;
    d.logger.warn(
      { messageId: m.id, attempts: m.attempts, error: err.message, result },
      'message not sent',
    );
    return null;
  }
  if (m.documentId && ctx.documentPath) {
    try {
      const bytes = await readFile(absolutePath(d.filesDir, ctx.documentPath));
      await provider.sendDocument({
        to,
        bytes,
        filename: ctx.documentPath.split('/').pop() ?? 'document.pdf',
        mime: ctx.documentMime ?? 'application/pdf',
        idempotencyKey: m.id,
      });
    } catch (e) {
      // The text message is out; the attachment is not retried (it would repeat the text).
      const err = errorOf(e);
      d.logger.warn({ messageId: m.id, error: err.message }, 'message attachment not sent');
      if (err.accountLevel) return err.message;
    }
  }
  return null;
}

/** One drain of the outbox for every facility. Safe to run concurrently (rows are claimed). */
export async function processOutbox(d: OutboxDeps): Promise<OutboxRun> {
  const out: OutboxRun = {
    sent: 0,
    retried: 0,
    failed: 0,
    skippedNoConsent: 0,
    deferred: 0,
    account: {},
  };
  for (const facilityId of await activeFacilityIds(d.db)) {
    const now = (d.now ?? (() => new Date()))();
    await withTx({ db: d.db, userId: null, facilityId }, (tx) =>
      ensureMessageTemplates(tx, facilityId),
    );
    const claim = await claimDueMessages(d.db, facilityId, now);
    if (claim.messages.length === 0) continue;
    const key = await readSetting(d.db, facilityId, 'whatsapp.provider');
    let provider: MessagingProvider;
    try {
      provider = d.providerFor(key);
    } catch (e) {
      // No login for the provider on this server: put everything back, try again later.
      await putBack(d, claim.messages, errorOf(e).message, now, out);
      continue;
    }
    const sentBefore = out.sent;
    for (const [i, m] of claim.messages.entries()) {
      const refusal = await sendOne(d, provider, m, now, out);
      if (refusal === null) continue;
      // The other messages would get the same answer: keep them queued without asking again.
      await putBack(d, claim.messages.slice(i + 1), refusal, now, out);
      out.account[facilityId] = refusal;
      d.logger.warn({ facilityId, error: refusal }, 'WhatsApp login or account refused');
      break;
    }
    if (out.sent > sentBefore) out.account[facilityId] ??= null;
    const { cap, sent } = claim.usage;
    if (cap > 0 && sent < cap * 0.8 && sent + out.sent >= cap * 0.8) {
      d.logger.warn({ facilityId, cap }, 'WhatsApp monthly cap: 80% used');
    }
  }
  return out;
}

const refusedAlert = (codes: readonly string[]): OpsAlert => ({
  code: 'whatsapp.refused',
  severity: 'warning',
  message:
    `WhatsApp refuses to send: its login or account needs attention (error ${codes.join(', ')}). ` +
    'Messages stay queued and are tried again every 15 minutes. ' +
    'After putting a new token in the server environment, restart the worker.',
});

/**
 * Alerts the vendor when a run was refused. The job runs every minute but refused messages come
 * back only after `DEFER_MS`, so most runs in between send nothing and do not tell whether the
 * problem is solved: the alert closes only once every refused facility has sent a message again.
 */
export function createRefusalAlerter(sinks: AlertSinks) {
  const throttle = new AlertThrottle(sinks.repeatMs);
  const refused = new Set<string>();
  return async (
    run: Pick<OutboxRun, 'account'>,
    opts: { logger: Logger; now: Date; fetchImpl?: typeof fetch },
  ): Promise<void> => {
    const codes = new Set<string>();
    for (const [facilityId, refusal] of Object.entries(run.account)) {
      if (refusal === null) {
        refused.delete(facilityId);
      } else {
        refused.add(facilityId);
        codes.add(refusal);
      }
    }
    if (codes.size === 0 && refused.size > 0) return;
    const active = codes.size > 0 ? [refusedAlert([...codes])] : [];
    await dispatchAlerts({ active, throttle, sinks, ...opts });
  };
}

const alertRefusal = createRefusalAlerter(alertSinksFromEnv(process.env));

export const outboxWhatsappJob = defineJob({
  name: OUTBOX_WHATSAPP_QUEUE,
  schema: z.object({}).strict(),
  async handle(_data, { db, filesDir, logger }) {
    const cache = new Map<MessagingProviderKey, MessagingProvider>();
    const run = await processOutbox({
      db,
      filesDir,
      logger,
      providerFor: (key) => {
        // The fake provider keeps its record in memory: one per process.
        const known = cache.get(key) ?? createProvider(key);
        cache.set(key, known);
        return known;
      },
    });
    await alertRefusal(run, { logger, now: new Date() });
    return run;
  },
});
