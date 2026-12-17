'use client';

import { formatDateTime, formatINR, totalOfModes } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { ConfirmMoneyDialog } from '@hmis/ui/components/confirm-money-dialog';
import { Input } from '@hmis/ui/components/input';
import { Label } from '@hmis/ui/components/label';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, CircleAlert, CircleCheck, Clock } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { PrintButton } from '@/components/print/print-button';
import { PrintOnMount } from '@/components/print/print-on-mount';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { cn } from '@hmis/ui/lib/utils';
import { amountWords, CardHead, DifferenceText, ModeTiles } from './parts';

/**
 * Facility day close (admin / owner, BIL-06, docs/12 §6): every cashier's close of the day with
 * expected vs counted and the reasons, who still has an open counter, totals by mode, department
 * and doctor, and where the UPI reconciliation stands. Closing locks the day: later payments go
 * to the next business day. The A4 summary prints from here.
 */
export function FacilityCloseScreen({ initialDate }: { initialDate?: string }) {
  const t = useTranslations('dayClose');
  const locale = useLocale() === 'hi' ? 'hi' : 'en';
  const errorText = useErrorText();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [date, setDate] = useState(initialDate ?? '');
  const view = useQuery(trpc.dayClose.facility.queryOptions(date ? { date } : {}));
  const [confirming, setConfirming] = useState(false);
  const [acknowledge, setAcknowledge] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [closedId, setClosedId] = useState<string | null>(null);
  const key = useRef<{ sig: string; key: string } | null>(null);

  const close = useMutation(
    trpc.dayClose.closeFacility.mutationOptions({
      onSuccess: (r) => {
        setConfirming(false);
        setClosedId(r.dayCloseId);
        void qc.invalidateQueries({ queryKey: trpc.dayClose.facility.queryKey() });
      },
      onError: (e) => setError(errorText(e)),
    }),
  );

  const v = view.data;
  if (view.isPending) return <div className="h-64 animate-pulse rounded-2xl bg-muted" aria-busy />;
  if (!v) return <FormStatus error={errorText(view.error)} />;

  const hasPending = v.pending.length > 0;
  const noteMissing = hasPending && acknowledge && note.trim().length < 3;
  const canClose = !v.close && (!hasPending || (acknowledge && !noteMissing));

  const submit = () => {
    if (close.isPending) return;
    const input = {
      closeDate: v.date,
      acknowledgePending: hasPending && acknowledge,
      note: hasPending && acknowledge ? note.trim() : undefined,
    };
    const sig = JSON.stringify(input);
    if (key.current?.sig !== sig) key.current = { sig, key: crypto.randomUUID() };
    setError(null);
    close.mutate({ ...input, idempotencyKey: key.current.key });
  };

  const upiDone = v.upiStatus === 'reconciled';
  const blockedBy = v.close
    ? null
    : hasPending && !acknowledge
      ? t('ackFirst')
      : noteMissing
        ? t('noteFirst')
        : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('facilityTitle')}
          </h1>
          <p className="text-muted-foreground">
            {v.lastClosedDate ? t('lastClosed', { date: v.lastClosedDate }) : t('neverClosed')}
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="close-date">{t('businessDate')}</Label>
          <Input
            id="close-date"
            type="date"
            data-testid="close-date"
            className="w-48"
            value={v.date}
            onChange={(e) => {
              setClosedId(null);
              setAcknowledge(false);
              setDate(e.target.value);
            }}
          />
        </div>
      </div>

      {v.close && (
        <section
          className="space-y-3 rounded-2xl bg-emerald-50 p-5 text-emerald-950 ring-1 ring-emerald-600/25 ring-inset"
          role="status"
          data-testid="facility-closed"
        >
          <p className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <CheckCircle2 aria-hidden className="size-7 shrink-0 text-money" />
            {t('facilityClosed', {
              at: formatDateTime(v.close.closedAt),
              name: v.close.closedByName ?? '',
            })}
          </p>
          {v.close.note && <p className="text-lg">{v.close.note}</p>}
          {closedId && (
            <PrintOnMount key={closedId} template="facility-close" entityId={closedId} />
          )}
          <PrintButton
            template="facility-close"
            entityId={v.close.id}
            label={t('printSummary')}
            variant="outline"
            shortcut={false}
          />
        </section>
      )}

      <ModeTiles totals={v.totals} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <section
            aria-labelledby="users-h"
            className="overflow-hidden rounded-2xl border bg-card shadow-card"
          >
            <CardHead
              id="users-h"
              title={t('counters')}
              note={t('countersClosed', { count: v.userCloses.length })}
            />
            {v.userCloses.length === 0 ? (
              <p className="px-5 py-6 text-center text-muted-foreground">{t('noCounters')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full" data-testid="user-closes">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-sm text-muted-foreground">
                      <th className="px-5 py-2 font-medium">{t('counter')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('expectedCash')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('countedCash')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('difference')}</th>
                      <th className="px-3 py-2">
                        <span className="sr-only">{t('printSlip')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {v.userCloses.map((c) => (
                      <tr key={c.id} className="align-top" data-testid="user-close-row">
                        <th scope="row" className="px-5 py-3 text-left font-normal">
                          <span className="block font-semibold">{c.userName}</span>
                          <span className="block text-sm text-muted-foreground">
                            {t('closedAtLine', { at: formatDateTime(c.closedAt) })}
                          </span>
                          {c.differenceReason && (
                            <span className="mt-1 block text-sm">
                              <span className="text-muted-foreground">{t('reason')}: </span>
                              {c.differenceReason}
                            </span>
                          )}
                        </th>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatINR(c.totals.cashPaise)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatINR(c.cashCountedPaise)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <DifferenceText paise={c.differencePaise} />
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <PrintButton
                            template="day-close"
                            entityId={c.id}
                            label={t('printSlip')}
                            variant="ghost"
                            shortcut={false}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t bg-muted/40 font-semibold">
                      <td className="px-5 py-3">{t('total')}</td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {formatINR(v.totals.cashPaise)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {formatINR(v.cashCountedPaise)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <DifferenceText paise={v.differencePaise} testId="facility-difference" />
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <div className="grid gap-6 md:grid-cols-2">
            <Breakdown title={t('byDepartment')} rows={v.byDepartment} />
            <Breakdown title={t('byDoctor')} rows={v.byDoctor} />
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20">
          <section
            aria-labelledby="ready-h"
            className="overflow-hidden rounded-2xl border bg-card shadow-raised"
          >
            <h2 id="ready-h" className="px-5 pt-4 eyebrow">
              {v.close ? t('dayChecks') : t('beforeClose')}
            </h2>
            <ul className="divide-y">
              <li className="flex gap-3 px-5 py-3.5">
                {hasPending ? (
                  <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-600" />
                ) : (
                  <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-money" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {hasPending
                      ? t('countersOpen', { count: v.pending.length })
                      : t('allCountersClosed')}
                  </p>
                  {hasPending && (
                    <div
                      className="mt-2 space-y-2 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-600/30 ring-inset"
                      data-testid="pending-counters"
                    >
                      <p className="sr-only">{t('pendingTitle')}</p>
                      <ul className="space-y-1.5">
                        {v.pending.map((p) => (
                          <li key={p.userId} className="flex items-start gap-2">
                            <Clock aria-hidden className="mt-1 size-4 shrink-0" />
                            <span>
                              <span className="block font-semibold">{p.userName}</span>
                              <span className="block text-sm tabular-nums">
                                {t('pendingLine', {
                                  count: p.paymentCount,
                                  cash: formatINR(p.cashPaise),
                                })}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="text-sm">{t('pendingHelp')}</p>
                    </div>
                  )}
                </div>
              </li>
              <li className="flex gap-3 px-5 py-3.5">
                {upiDone ? (
                  <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-money" />
                ) : (
                  <CircleAlert
                    aria-hidden
                    className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 id="upi-h" className="font-medium">
                    {t('upiStatus')}
                  </h3>
                  <p className="text-sm text-muted-foreground" data-testid="upi-status">
                    {t(`upiState.${v.upiStatus}`)}
                    {v.upiDifferencePaise !== null && v.upiDifferencePaise !== 0n && (
                      <>
                        {' · '}
                        <DifferenceText paise={v.upiDifferencePaise} />
                      </>
                    )}
                  </p>
                  <Button asChild variant="link" className="h-auto min-h-11 px-0">
                    <Link href={`/billing/upi-reconciliation?date=${v.date}`}>
                      {t('openUpi')}
                      <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                </div>
              </li>
            </ul>

            {!v.close && (
              <div className="space-y-3 border-t bg-muted/30 p-5">
                {hasPending && (
                  <div className="space-y-3">
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-primary"
                        data-testid="acknowledge-pending"
                        checked={acknowledge}
                        onChange={(e) => setAcknowledge(e.target.checked)}
                      />
                      <span>{t('acknowledge')}</span>
                    </label>
                    {acknowledge && (
                      <div className="space-y-2">
                        <Label htmlFor="pending-note">{t('noteLabel')}</Label>
                        <Input
                          id="pending-note"
                          data-testid="pending-note"
                          maxLength={200}
                          value={note}
                          aria-invalid={(noteMissing && note !== '') || undefined}
                          onChange={(e) => setNote(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                )}
                <FormStatus error={confirming ? null : error} className="empty:hidden" />
                <Button
                  size="lg"
                  className="w-full"
                  data-testid="facility-close-submit"
                  disabled={!canClose || close.isPending}
                  aria-describedby={blockedBy ? 'facility-blocked' : undefined}
                  onClick={() => {
                    setError(null);
                    setConfirming(true);
                  }}
                >
                  {t('closeDay')}
                </Button>
                {blockedBy && (
                  <p
                    id="facility-blocked"
                    className={cn('text-center text-sm text-muted-foreground')}
                  >
                    {blockedBy}
                  </p>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      <ConfirmMoneyDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmFacilityTitle', { date: v.date })}
        amountText={formatINR(totalOfModes(v.totals))}
        words={amountWords(totalOfModes(v.totals), locale)}
        confirmLabel={t('confirmCloseDay')}
        cancelLabel={t('back')}
        closeLabel={t('back')}
        onConfirm={submit}
        pending={close.isPending}
        error={error}
      >
        <p className="text-lg">{t('confirmFacilityHelp')}</p>
      </ConfirmMoneyDialog>
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: string; netPaise: bigint }[];
}) {
  const t = useTranslations('dayClose');
  const max = rows.reduce((m, r) => (r.netPaise > m ? r.netPaise : m), 0n);
  return (
    <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
      <CardHead title={title} />
      <ul className="divide-y">
        {rows.length === 0 && (
          <li className="px-5 py-4 text-center text-muted-foreground">{t('nothing')}</li>
        )}
        {rows.map((r) => (
          <li key={r.key} className="space-y-1.5 px-5 py-3">
            <div className="flex justify-between gap-4">
              <span className="min-w-0 truncate">{r.label || t('unattributed')}</span>
              <span className="font-semibold tabular-nums">{formatINR(r.netPaise)}</span>
            </div>
            {max > 0n && r.netPaise > 0n && (
              <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary/70"
                  style={{ width: `${Number((r.netPaise * 1000n) / max) / 10}%` }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
