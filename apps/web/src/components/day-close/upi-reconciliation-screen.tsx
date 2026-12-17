'use client';

import {
  formatDate,
  formatDateTime,
  formatINR,
  matchUpiStatement,
  paiseToRupeeText,
  parseRupeeText,
  parseUpiStatement,
  upiDifference,
  type UpiStatementLine,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { ConfirmMoneyDialog } from '@hmis/ui/components/confirm-money-dialog';
import { Input } from '@hmis/ui/components/input';
import { Label } from '@hmis/ui/components/label';
import { MoneyInput } from '@hmis/ui/components/money-input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cn } from '@hmis/ui/lib/utils';
import { CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { amountWords, CardHead, DifferenceText, differenceTone } from './parts';

type View = NonNullable<ReturnType<typeof useUpiView>['data']>;

function useUpiView(date: string) {
  const trpc = useTRPC();
  return useQuery(trpc.dayClose.upi.view.queryOptions({ date }));
}

/**
 * Daily UPI reconciliation (BIL-06, docs/12 §3): the system's UPI total of a business day against
 * the total on the bank / UPI app statement. The cashier ticks the receipts they can see on the
 * statement, or pastes the statement lines (UTR and amount) and lets the screen match them by the
 * last digits of the UTR typed at the counter. A difference needs a reason before the day is
 * completed; a completed day cannot change.
 */
export function UpiReconciliationScreen({ initialDate }: { initialDate: string }) {
  const t = useTranslations('dayClose');
  const [date, setDate] = useState(initialDate);
  const view = useUpiView(date);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('upiTitle')}
          </h1>
          <p className="text-muted-foreground">{t('upiHelp')}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="upi-date">{t('businessDate')}</Label>
          <Input
            id="upi-date"
            type="date"
            data-testid="upi-date"
            className="w-48"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </div>
      </div>
      {view.isPending ? (
        <div className="h-64 animate-pulse rounded-2xl bg-muted" aria-busy />
      ) : view.data ? (
        // Remounted after every save so the form shows what the server holds.
        <UpiForm key={`${date}-${view.dataUpdatedAt}`} date={date} view={view.data} />
      ) : null}
    </div>
  );
}

function UpiForm({ date, view }: { date: string; view: View }) {
  const t = useTranslations('dayClose');
  const locale = useLocale() === 'hi' ? 'hi' : 'en';
  const errorText = useErrorText();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const frozen = view.status === 'reconciled';
  const [ticks, setTicks] = useState<Map<string, string | null>>(
    () => new Map(view.receipts.filter((r) => r.matched).map((r) => [r.paymentId, r.statementUtr])),
  );
  const [total, setTotal] = useState(
    view.statementTotalPaise === null
      ? ''
      : paiseToRupeeText(view.statementTotalPaise).replace(/,/g, ''),
  );
  const [reason, setReason] = useState(view.differenceReason ?? '');
  const [paste, setPaste] = useState('');
  const [matchInfo, setMatchInfo] = useState<{
    matched: number;
    leftReceipts: number;
    leftLines: UpiStatementLine[];
    bad: number;
  } | null>(null);
  const [pastedLines, setPastedLines] = useState<UpiStatementLine[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const attempt = useRef<{ sig: string; key: string } | null>(null);

  const statement = parseRupeeText(total) ?? 0n;
  const difference = upiDifference(view.systemTotalPaise, statement);
  // Until the statement total is typed there is nothing to compare: no "short", no reason yet.
  const entered = total.trim() !== '';
  const reasonMissing = entered && difference !== 0n && reason.trim().length < 3;
  const blockedBy = !entered ? t('statementFirst') : reasonMissing ? t('reasonFirst') : null;
  const sameDay = formatDate(date);
  /** The receipts are of one business day: show the time, and the date only when it differs. */
  const when = (at: Date) => {
    const full = formatDateTime(at);
    return full.startsWith(sameDay) ? full.slice(sameDay.length).trim() : full;
  };
  const tickedTotal = view.receipts
    .filter((r) => ticks.has(r.paymentId))
    .reduce((s, r) => s + r.amountPaise, 0n);

  const save = useMutation(
    trpc.dayClose.upi.save.mutationOptions({
      onSuccess: () => {
        setConfirming(false);
        setSaved(true);
        void qc.invalidateQueries({ queryKey: trpc.dayClose.upi.view.queryKey() });
        void qc.invalidateQueries({ queryKey: trpc.dayClose.facility.queryKey() });
      },
      onError: (e) => setError(errorText(e)),
    }),
  );

  const run = (complete: boolean) => {
    if (save.isPending) return;
    const input = {
      date,
      statementTotalPaise: statement.toString(),
      matches: [...ticks].map(([paymentId, statementUtr]) => ({
        paymentId,
        ...(statementUtr ? { statementUtr } : {}),
      })),
      differenceReason: entered && difference !== 0n ? reason.trim() : undefined,
      complete,
    };
    const sig = JSON.stringify(input);
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() };
    setError(null);
    setSaved(false);
    save.mutate({ ...input, idempotencyKey: attempt.current.key });
  };

  const matchPasted = () => {
    const parsed = parseUpiStatement(paste);
    const result = matchUpiStatement(
      view.receipts.map((r) => ({ id: r.paymentId, amountPaise: r.amountPaise, upiRef: r.upiRef })),
      parsed.lines,
    );
    setTicks((cur) => {
      const next = new Map(cur);
      for (const m of result.matches) next.set(m.paymentId, m.utr);
      return next;
    });
    setPastedLines(parsed.lines);
    setMatchInfo({
      matched: result.matches.length,
      leftReceipts: result.unmatchedPaymentIds.length,
      leftLines: result.unmatchedLineIndexes.map((i) => parsed.lines[i]!),
      bad: parsed.badLines.length,
    });
  };

  const useLinesTotal = () => {
    const sum = pastedLines.reduce((s, l) => s + l.amountPaise, 0n);
    setTotal(paiseToRupeeText(sum).replace(/,/g, ''));
  };

  const tickedCount = view.receipts.filter((r) => ticks.has(r.paymentId)).length;

  return (
    <div className="space-y-6">
      {frozen && (
        <p
          className="flex items-center gap-2 rounded-2xl bg-emerald-50 p-4 text-lg font-semibold text-emerald-950 ring-1 ring-emerald-600/25 ring-inset"
          role="status"
          data-testid="upi-reconciled"
        >
          <CheckCircle2 aria-hidden className="size-6 shrink-0 text-money" />
          {t('upiReconciled', {
            name: view.reconciledByName ?? '',
            at: view.reconciledAt ? formatDateTime(view.reconciledAt) : '',
          })}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <section
            aria-labelledby="receipts-h"
            className="overflow-hidden rounded-2xl border bg-card shadow-card"
          >
            <CardHead
              id="receipts-h"
              title={t('upiReceipts')}
              note={
                view.receipts.length > 0 &&
                t('tickedCount', { ticked: tickedCount, total: view.receipts.length })
              }
            />
            {view.receipts.length === 0 ? (
              <p className="px-5 py-6 text-center text-muted-foreground">{t('upiNone')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full" data-testid="upi-receipts">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-sm text-muted-foreground">
                      <th className="w-14 py-2 pl-3 font-medium">
                        <span className="sr-only">{t('seen')}</span>
                      </th>
                      <th className="px-3 py-2 font-medium">{t('receipt')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('amount')}</th>
                      <th className="px-3 py-2 font-medium">{t('utrDigits')}</th>
                      <th className="px-3 py-2 font-medium">{t('payerName')}</th>
                      <th className="px-3 py-2 font-medium">{t('statementUtr')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {view.receipts.map((r) => {
                      const on = ticks.has(r.paymentId);
                      return (
                        <tr
                          key={r.paymentId}
                          className={cn('transition-colors', on && 'bg-emerald-50/70')}
                          data-testid="upi-row"
                        >
                          <td className="p-0">
                            <label className="flex min-h-14 cursor-pointer items-center justify-center has-disabled:cursor-default">
                              <input
                                type="checkbox"
                                className="size-5 accent-emerald-700"
                                disabled={frozen}
                                aria-label={t('tick', { number: r.receiptNumber })}
                                checked={on}
                                onChange={(e) =>
                                  setTicks((cur) => {
                                    const next = new Map(cur);
                                    if (e.target.checked)
                                      next.set(r.paymentId, cur.get(r.paymentId) ?? null);
                                    else next.delete(r.paymentId);
                                    return next;
                                  })
                                }
                              />
                            </label>
                          </td>
                          <td className="px-3 py-2">
                            <span className="block font-semibold tabular-nums">
                              {r.receiptNumber}
                            </span>
                            <span className="block text-sm text-muted-foreground">
                              {when(r.receivedAt)} · {r.receivedByName}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-medium tabular-nums">
                            {formatINR(r.amountPaise)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {r.upiRef ? (
                              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-sm">
                                …{r.upiRef}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2">{r.upiPayerName ?? ''}</td>
                          <td className="px-3 py-2 font-mono text-sm tabular-nums">
                            {ticks.get(r.paymentId) ?? ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {!frozen && (
            <section
              aria-labelledby="paste-h"
              className="overflow-hidden rounded-2xl border bg-card shadow-card"
            >
              <CardHead id="paste-h" title={t('pasteTitle')} />
              <div className="space-y-3 p-5">
                <p className="text-muted-foreground">{t('pasteHelp')}</p>
                <textarea
                  rows={4}
                  data-testid="upi-paste"
                  aria-label={t('pasteTitle')}
                  className="w-full rounded-lg border border-input bg-card px-3 py-2 font-mono text-base shadow-xs outline-none placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15"
                  value={paste}
                  placeholder={'412345678901  500.00\n512345678902  1,250.00'}
                  onChange={(e) => setPaste(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="upi-match"
                    disabled={paste.trim() === ''}
                    onClick={matchPasted}
                  >
                    {t('matchByUtr')}
                  </Button>
                  {pastedLines.length > 0 && (
                    <Button type="button" variant="ghost" onClick={useLinesTotal}>
                      {t('useLinesTotal')}
                    </Button>
                  )}
                </div>
                {matchInfo && (
                  <div
                    aria-live="polite"
                    className="space-y-1 rounded-xl bg-muted/60 p-3"
                    data-testid="upi-match-result"
                  >
                    <p className="font-semibold">
                      {t('matchResult', {
                        matched: matchInfo.matched,
                        left: matchInfo.leftReceipts,
                      })}
                    </p>
                    {matchInfo.bad > 0 && (
                      <p className="text-destructive">{t('badLines', { count: matchInfo.bad })}</p>
                    )}
                    {matchInfo.leftLines.length > 0 && (
                      <p className="text-sm">
                        {t('leftLines', {
                          lines: matchInfo.leftLines
                            .map((l) => `${l.utr} ${formatINR(l.amountPaise)}`)
                            .join(', '),
                        })}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-20">
          <section
            aria-labelledby="totals-h"
            className="space-y-4 rounded-2xl border bg-card p-5 shadow-raised"
            aria-live="polite"
          >
            <h2 id="totals-h" className="eyebrow">
              {t('upiTotals')}
            </h2>
            <dl className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t('systemTotal')}</dt>
                <dd className="text-lg font-semibold tabular-nums" data-testid="upi-system">
                  {formatINR(view.systemTotalPaise)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t('tickedTotal')}</dt>
                <dd className="tabular-nums" data-testid="upi-ticked">
                  {formatINR(tickedTotal)}
                </dd>
              </div>
            </dl>
            <div className="space-y-2">
              <Label htmlFor="upi-statement">{t('statementTotal')}</Label>
              <MoneyInput
                id="upi-statement"
                data-testid="upi-statement"
                size="lg"
                disabled={frozen}
                value={total}
                onChange={setTotal}
                words={statement > 0n ? amountWords(statement, locale) : null}
              />
            </div>
            <div
              className={cn(
                'flex items-baseline justify-between gap-4 rounded-xl px-4 py-3 ring-1 ring-inset',
                differenceTone(entered ? difference : null),
              )}
            >
              <span className="font-medium">{t('difference')}</span>
              <span className="text-lg">
                {entered ? (
                  <DifferenceText paise={difference} testId="upi-difference" />
                ) : (
                  <span className="text-base text-muted-foreground" data-testid="upi-difference">
                    —
                  </span>
                )}
              </span>
            </div>
            {entered && difference !== 0n && (
              <div className="space-y-2">
                <Label htmlFor="upi-reason">{t('upiReasonLabel')}</Label>
                <Input
                  id="upi-reason"
                  data-testid="upi-reason"
                  maxLength={200}
                  disabled={frozen}
                  value={reason}
                  placeholder={t('upiReasonPlaceholder')}
                  aria-invalid={(reasonMissing && reason !== '') || undefined}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            )}
            <FormStatus
              error={confirming ? null : error}
              success={saved ? t('upiSaved') : null}
              className="empty:hidden"
            />
            {!frozen && (
              <div className="space-y-2">
                <Button
                  size="lg"
                  className="w-full"
                  data-testid="upi-complete"
                  disabled={blockedBy !== null || save.isPending}
                  aria-describedby={blockedBy ? 'upi-blocked' : undefined}
                  onClick={() => {
                    setError(null);
                    setConfirming(true);
                  }}
                >
                  {t('completeUpi')}
                </Button>
                {blockedBy && (
                  <p id="upi-blocked" className="text-center text-sm text-muted-foreground">
                    {blockedBy}
                  </p>
                )}
                <Button
                  size="lg"
                  variant="ghost"
                  className="w-full"
                  data-testid="upi-save"
                  disabled={save.isPending}
                  onClick={() => run(false)}
                >
                  {t('saveDraft')}
                </Button>
              </div>
            )}
          </section>
        </aside>
      </div>

      <ConfirmMoneyDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmUpiTitle', { date })}
        amountText={formatINR(statement)}
        words={amountWords(statement, locale)}
        confirmLabel={t('confirmUpi')}
        cancelLabel={t('back')}
        closeLabel={t('back')}
        onConfirm={() => run(true)}
        pending={save.isPending}
        error={error}
      >
        <p className="text-lg">
          {t('confirmUpiHelp', {
            system: formatINR(view.systemTotalPaise),
            difference: formatINR(difference < 0n ? -difference : difference),
          })}
        </p>
      </ConfirmMoneyDialog>
    </div>
  );
}
