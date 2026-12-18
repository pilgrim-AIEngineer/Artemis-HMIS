'use client';

import {
  closeVariance,
  countedCashPaise,
  formatDate,
  formatDateTime,
  formatINR,
  istDateString,
  NOTE_DENOMINATIONS,
  parseRupeeText,
  type Denominations,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { ConfirmMoneyDialog } from '@hmis/ui/components/confirm-money-dialog';
import { Input } from '@hmis/ui/components/input';
import { Label } from '@hmis/ui/components/label';
import { MoneyInput } from '@hmis/ui/components/money-input';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CheckCircle2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type KeyboardEvent } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { PrintButton } from '@/components/print/print-button';
import { PrintOnMount } from '@/components/print/print-on-mount';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import {
  amountWords,
  CardHead,
  DifferenceText,
  differenceTone,
  ModeTiles,
  signedINR,
} from './parts';

type Counts = Record<(typeof NOTE_DENOMINATIONS)[number], string>;
const EMPTY_COUNTS: Counts = { 500: '', 200: '', 100: '', 50: '', 20: '', 10: '' };

/** Whole non-negative number from a count field's text; empty = 0. */
const toCount = (s: string): number => (s === '' ? 0 : Number.parseInt(s, 10));

interface Done {
  dayCloseId: string;
  cashCountedPaise: string;
  differencePaise: string;
}

/**
 * Day-end close of the cashier's own counter (BIL-06, docs/12 §6): what the system expects for
 * cash, UPI and card since the last close, a denomination counter for the cash in the drawer,
 * the difference (a reason is required when it is not zero), and a confirmation. Enter moves to
 * the next count field; the last Enter reaches the close button. The close slip prints when done.
 */
export function DayCloseScreen() {
  const t = useTranslations('dayClose');
  const locale = useLocale() === 'hi' ? 'hi' : 'en';
  const errorText = useErrorText();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const counter = useQuery(
    trpc.dayClose.counter.queryOptions(undefined, { refetchOnWindowFocus: true }),
  );
  const [counts, setCounts] = useState<Counts>(EMPTY_COUNTS);
  const [coins, setCoins] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  // One key per distinct request: a retry of the same close replays, a changed count is new.
  const attempt = useRef<{ sig: string; key: string } | null>(null);

  const open = counter.data?.open;
  const recent = counter.data?.recent ?? [];
  const den: Denominations = {
    n500: toCount(counts[500]),
    n200: toCount(counts[200]),
    n100: toCount(counts[100]),
    n50: toCount(counts[50]),
    n20: toCount(counts[20]),
    n10: toCount(counts[10]),
    coinsPaise: parseRupeeText(coins) ?? 0n,
  };
  const counted = countedCashPaise(den);
  const expected = open?.totals.cashPaise ?? 0n;
  const variance = closeVariance(expected, counted);
  // Before the first figure is typed the "difference" is just the expected cash: not a shortage.
  const untouched = coins === '' && Object.values(counts).every((c) => c === '');
  const notCounted = untouched && expected !== 0n;
  const reasonMissing = variance.reasonRequired && reason.trim().length < 3;
  const blockedBy = notCounted ? t('countFirst') : reasonMissing ? t('reasonFirst') : null;

  const closeOwn = useMutation(
    trpc.dayClose.closeOwn.mutationOptions({
      onSuccess: (r) => {
        setConfirming(false);
        setDone(r);
        void qc.invalidateQueries({ queryKey: trpc.dayClose.counter.queryKey() });
      },
      onError: (e) => {
        setError(errorText(e));
        // The expected figure moved (a payment came in while counting): show the new one.
        void qc.invalidateQueries({ queryKey: trpc.dayClose.counter.queryKey() });
      },
    }),
  );

  const submit = () => {
    if (!open || closeOwn.isPending) return;
    const input = {
      denominations: {
        n500: den.n500,
        n200: den.n200,
        n100: den.n100,
        n50: den.n50,
        n20: den.n20,
        n10: den.n10,
        coinsPaise: den.coinsPaise.toString(),
      },
      expectedCashPaise: expected.toString(),
      differenceReason: variance.reasonRequired ? reason.trim() : undefined,
    };
    const sig = JSON.stringify(input);
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() };
    setError(null);
    closeOwn.mutate({ ...input, idempotencyKey: attempt.current.key });
  };

  const next = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const target = fields.current[i + 1];
    if (target) target.focus();
    else document.getElementById('close-submit')?.focus();
  };

  if (counter.isPending)
    return <div className="h-64 animate-pulse rounded-2xl bg-muted" aria-busy />;
  if (!open) return <FormStatus error={errorText(counter.error)} />;

  const nextDay = open.closeDate > istDateString(new Date());
  const heading = (
    <div className="space-y-1.5">
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{t('title')}</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
        <p data-testid="close-period">
          {open.lastClosedAt
            ? t('since', { at: formatDateTime(open.lastClosedAt) })
            : t('sinceStart')}{' '}
          · {t('paymentCount', { count: open.paymentCount })}
        </p>
        <p
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ring-inset',
            nextDay
              ? 'bg-amber-50 text-amber-900 ring-amber-600/30'
              : 'bg-card text-foreground ring-border',
          )}
          data-testid="close-business-date"
          data-date={open.closeDate}
          data-next-day={nextDay ? 'true' : 'false'}
        >
          <CalendarDays aria-hidden className="size-4" />
          {nextDay
            ? t('nextDayNote', { date: formatDate(open.closeDate) })
            : t('businessDateLine', { date: formatDate(open.closeDate) })}
        </p>
      </div>
    </div>
  );

  if (done) {
    const diff = BigInt(done.differencePaise);
    return (
      <div className="space-y-6">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{t('title')}</h1>
        <section
          className="max-w-2xl space-y-4 rounded-2xl bg-emerald-50 p-6 text-emerald-950 ring-1 ring-emerald-600/25 ring-inset"
          role="status"
          data-testid="close-done"
        >
          <p className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
            <CheckCircle2 aria-hidden className="size-8 shrink-0 text-money" />
            {t('done', { counted: formatINR(BigInt(done.cashCountedPaise)) })}
          </p>
          <p className="text-lg">
            {t('differenceIs')} <DifferenceText paise={diff} testId="done-difference" />
          </p>
          <PrintOnMount key={done.dayCloseId} template="day-close" entityId={done.dayCloseId} />
          <PrintButton
            template="day-close"
            entityId={done.dayCloseId}
            label={t('printSlip')}
            variant="outline"
            shortcut={false}
          />
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {heading}
      <ModeTiles totals={open.totals} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <section
            aria-labelledby="count-h"
            className="overflow-hidden rounded-2xl border bg-card shadow-card"
          >
            <CardHead id="count-h" title={t('countCash')} note={t('countHint')} />
            <table className="w-full" data-testid="denominations">
              <thead className="sr-only">
                <tr>
                  <th>{t('note')}</th>
                  <th>{t('count')}</th>
                  <th>{t('amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {NOTE_DENOMINATIONS.map((v, i) => {
                  const line = BigInt(toCount(counts[v])) * BigInt(v) * 100n;
                  return (
                    <tr key={v}>
                      <th scope="row" className="w-28 py-1.5 pr-2 pl-5 text-left">
                        <span className="inline-flex min-w-16 justify-center rounded-md bg-emerald-50 px-2 py-1 text-base font-semibold text-emerald-900 tabular-nums ring-1 ring-emerald-700/20 ring-inset">
                          ₹{v}
                        </span>
                      </th>
                      <td className="py-1.5">
                        <span className="flex items-center gap-3">
                          <span aria-hidden className="text-muted-foreground">
                            ×
                          </span>
                          <Input
                            ref={(el) => {
                              fields.current[i] = el;
                            }}
                            inputMode="numeric"
                            autoFocus={i === 0}
                            autoComplete="off"
                            placeholder="0"
                            aria-label={t('countOf', { value: v })}
                            data-testid={`count-${v}`}
                            className="w-32 text-right text-lg tabular-nums"
                            value={counts[v]}
                            onChange={(e) => {
                              const s = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
                              if (s.length <= 6) setCounts((c) => ({ ...c, [v]: s }));
                            }}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={next(i)}
                          />
                        </span>
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-5 text-right text-lg tabular-nums',
                          line === 0n ? 'text-muted-foreground/70' : 'font-medium',
                        )}
                      >
                        {formatINR(line)}
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <th scope="row" className="py-1.5 pr-2 pl-5 text-left">
                    <span className="inline-flex min-w-16 justify-center rounded-md bg-muted px-2 py-1 text-base font-semibold ring-1 ring-border ring-inset">
                      {t('coins')}
                    </span>
                  </th>
                  <td className="py-1.5">
                    <span className="flex items-center gap-3">
                      <span aria-hidden className="invisible">
                        ×
                      </span>
                      <span className="w-32">
                        <MoneyInput
                          ref={(el: HTMLInputElement | null) => {
                            fields.current[NOTE_DENOMINATIONS.length] = el;
                          }}
                          aria-label={t('coinsTotal')}
                          data-testid="count-coins"
                          value={coins}
                          onChange={setCoins}
                          onFocus={(e) => e.target.select()}
                          onKeyDown={next(NOTE_DENOMINATIONS.length)}
                        />
                      </span>
                    </span>
                  </td>
                  <td
                    className={cn(
                      'py-1.5 pr-5 text-right text-lg tabular-nums',
                      den.coinsPaise === 0n ? 'text-muted-foreground/70' : 'font-medium',
                    )}
                  >
                    {formatINR(den.coinsPaise)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/40">
                  <th scope="row" colSpan={2} className="px-5 py-3 text-left font-semibold">
                    {t('countedCash')}
                  </th>
                  <td className="py-3 pr-5 text-right text-lg font-semibold tabular-nums">
                    {formatINR(counted)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </section>

          {recent.length > 0 && (
            <section
              aria-labelledby="recent-h"
              className="overflow-hidden rounded-2xl border bg-card shadow-card"
            >
              <CardHead id="recent-h" title={t('recent')} />
              <ul className="divide-y" data-testid="recent-closes">
                {recent.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                  >
                    <div>
                      <p className="font-medium">{formatDateTime(c.closedAt)}</p>
                      <p className="text-sm text-muted-foreground">
                        {t('recentLine', {
                          counted: formatINR(c.cashCountedPaise),
                          difference: signedINR(c.differencePaise),
                        })}
                      </p>
                    </div>
                    <PrintButton
                      template="day-close"
                      entityId={c.id}
                      label={t('printSlip')}
                      variant="ghost"
                      shortcut={false}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-20">
          <section
            aria-labelledby="result-h"
            className="space-y-4 rounded-2xl border bg-card p-5 shadow-raised"
            aria-live="polite"
          >
            <h2 id="result-h" className="eyebrow">
              {t('result')}
            </h2>
            <dl className="space-y-3">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t('expectedCash')}</dt>
                <dd className="text-lg tabular-nums" data-testid="expected-cash-line">
                  {formatINR(expected)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="font-medium">{t('countedCash')}</dt>
                <dd
                  className="text-3xl font-bold tracking-tight tabular-nums"
                  data-testid="counted-cash"
                >
                  {formatINR(counted)}
                </dd>
              </div>
              <div
                className={cn(
                  'flex items-baseline justify-between gap-4 rounded-xl px-4 py-3 ring-1 ring-inset',
                  differenceTone(notCounted ? null : variance.differencePaise),
                )}
              >
                <dt className="font-medium">{t('difference')}</dt>
                <dd className="text-xl">
                  {notCounted ? (
                    <span className="text-base text-muted-foreground" data-testid="difference">
                      {t('notCounted')}
                    </span>
                  ) : (
                    <DifferenceText paise={variance.differencePaise} testId="difference" />
                  )}
                </dd>
              </div>
            </dl>
            {variance.reasonRequired && !notCounted && (
              <div className="space-y-2">
                <Label htmlFor="difference-reason">{t('reasonLabel')}</Label>
                <Input
                  id="difference-reason"
                  data-testid="difference-reason"
                  maxLength={200}
                  value={reason}
                  placeholder={t('reasonPlaceholder')}
                  aria-invalid={(reasonMissing && reason !== '') || undefined}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            )}
            <FormStatus error={error} className="empty:hidden" />
            <Button
              id="close-submit"
              size="lg"
              className="w-full"
              data-testid="close-submit"
              disabled={blockedBy !== null || closeOwn.isPending}
              aria-describedby={blockedBy ? 'close-blocked' : undefined}
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
            >
              {t('closeCounter')}
            </Button>
            {blockedBy && (
              <p id="close-blocked" className="text-center text-sm text-muted-foreground">
                {blockedBy}
              </p>
            )}
          </section>
        </aside>
      </div>

      <ConfirmMoneyDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmTitle')}
        amountText={formatINR(counted)}
        words={amountWords(counted, locale)}
        confirmLabel={t('confirmClose')}
        cancelLabel={t('back')}
        closeLabel={t('back')}
        onConfirm={submit}
        pending={closeOwn.isPending}
        error={error}
      >
        <p className="text-lg" data-testid="confirm-summary">
          {t('confirmSummary', {
            expected: formatINR(expected),
            difference: signedINR(variance.differencePaise),
          })}
        </p>
      </ConfirmMoneyDialog>
    </div>
  );
}
