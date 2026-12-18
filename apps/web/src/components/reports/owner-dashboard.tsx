'use client';

import { formatDate, formatINR } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { useSession } from '../auth/session-provider';
import { Tile } from './report-table';

/** The owner's page refreshes by itself once a minute while it is open. */
const REFRESH_MS = 60_000;

/** Line of 30 daily values; the figures beside it carry the information, the line shows the shape. */
function Trend({ values, label, testId }: { values: number[]; label: string; testId: string }) {
  const max = Math.max(1, ...values);
  const w = 300;
  const h = 70;
  const xy = values.map(
    (v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 4 - (v / max) * (h - 8)] as const,
  );
  const pts = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = xy.at(-1);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={label}
      className="h-20 w-full overflow-visible text-primary"
      data-testid={testId}
      preserveAspectRatio="none"
    >
      <polygon points={`0,${h} ${pts} ${w},${h}`} className="fill-primary/10" />
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      {last && <circle cx={last[0]} cy={last[1]} r="3.5" fill="currentColor" />}
    </svg>
  );
}

/** `+12%` / `−5%` against a base; blank when there is no base to compare with. */
function change(now: bigint | number, base: bigint | number): string | null {
  const n = Number(now);
  const b = Number(base);
  if (b <= 0) return null;
  const pct = Math.round(((n - b) / b) * 100);
  return `${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%`;
}

/**
 * Owner dashboard (RPT-02, docs/20 §3): read-only, one column, big numbers, for the owner's phone.
 * Today (OPD by doctor, who is waiting, collection by mode, discounts, cancellations with names),
 * the last 30 days, this month against last month, and what needs attention. Phase 2 tiles
 * (admissions, deliveries, beds, pharmacy, lab) join when those modules exist.
 */
export function OwnerDashboard() {
  const t = useTranslations('reports.dashboard');
  const tMode = useTranslations('reports.mode');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const { me } = useSession();
  const q = useQuery({ ...trpc.reports.dashboard.queryOptions(), refetchInterval: REFRESH_MS });
  const d = q.data;

  if (q.isPending) return <div className="h-96 animate-pulse rounded-2xl bg-muted" aria-busy />;
  if (!d) return <FormStatus error={errorText(q.error)} />;

  const money = (p: bigint) => formatINR(p, { decimals: 'auto' });
  const opdChange = change(d.month.opd, d.month.prevSamePeriod.opd);
  const revChange = change(d.month.netPaise, d.month.prevSamePeriod.netPaise);

  // The links lead to day-end screens; offer them only to someone who may open those.
  const canClose = me.permissions.includes('billing.dayclose.facility');
  const closes = d.alerts.filter((a) => a.kind === 'dayCloseDifference');
  const upiDays = d.alerts
    .filter((a) => a.kind === 'upiPending')
    .map((a) => a.ref)
    .sort();
  const alertCount = closes.length + (upiDays.length > 0 ? 1 : 0);
  // `2026-12-17 · Demo reception` → `17-Dec-2026 · Demo reception`
  const closeRef = (ref: string) => {
    const m = /^(\d{4}-\d{2}-\d{2})(.*)$/.exec(ref);
    return m ? { date: m[1]!, text: `${formatDate(m[1]!)}${m[2]}` } : { date: null, text: ref };
  };
  const doctorMax = Math.max(1, ...d.opdToday.byDoctor.map((x) => x.count));
  const card = 'overflow-hidden rounded-2xl border bg-card shadow-card';
  const h2 = 'text-lg font-semibold tracking-tight';

  return (
    <div className="mx-auto max-w-xl space-y-6 lg:max-w-none" data-testid="owner-dashboard">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('title')}
          </h1>
          <p className="text-muted-foreground" data-testid="dashboard-date">
            {formatDate(d.today)}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
          data-testid="dashboard-refresh"
        >
          <RefreshCw aria-hidden className={cn(q.isFetching && 'animate-spin')} />
          {t('refresh')}
        </Button>
      </div>
      {q.isError && <FormStatus error={errorText(q.error)} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
        <section
          aria-labelledby="alerts-h"
          className={cn(card, 'lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1')}
          data-testid="dashboard-alerts"
        >
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <h2 id="alerts-h" className={h2}>
              {t('alerts')}
            </h2>
            {alertCount > 0 && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 tabular-nums ring-1 ring-amber-600/30 ring-inset">
                {alertCount}
              </span>
            )}
          </div>
          {alertCount === 0 ? (
            <p className="flex items-center gap-2 px-4 py-4 text-money">
              <CircleCheck aria-hidden className="size-5" />
              {t('noAlerts')}
            </p>
          ) : (
            <ul className="divide-y">
              {closes.map((a, i) => {
                const ref = closeRef(a.ref);
                const short = (a.paise ?? 0n) < 0n;
                return (
                  <li
                    key={`${a.ref}-${i}`}
                    className="flex items-start gap-3 px-4 py-3"
                    data-testid="alert-item"
                  >
                    <TriangleAlert
                      aria-hidden
                      className={cn(
                        'mt-0.5 size-5 shrink-0',
                        short ? 'text-destructive' : 'text-amber-600',
                      )}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p>{t('alertDayClose', { ref: ref.text, amount: money(a.paise ?? 0n) })}</p>
                      {ref.date && canClose && (
                        <Link
                          href={`/billing/day-close/facility?date=${ref.date}`}
                          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {t('openDayClose')}
                          <ArrowRight aria-hidden className="size-4" />
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
              {upiDays.length > 0 && (
                <li className="flex items-start gap-3 px-4 py-3" data-testid="alert-item">
                  <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p>
                      {upiDays.length === 1
                        ? t('alertUpi', { date: formatDate(upiDays[0]!) })
                        : t('alertUpiMany', {
                            count: upiDays.length,
                            from: formatDate(upiDays[0]!),
                            to: formatDate(upiDays.at(-1)!),
                          })}
                    </p>
                    {canClose && (
                      <Link
                        href={`/billing/upi-reconciliation?date=${upiDays[0]}`}
                        className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {t('openUpi')}
                        <ArrowRight aria-hidden className="size-4" />
                      </Link>
                    )}
                  </div>
                </li>
              )}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-start-1">
          <section aria-labelledby="today-h" className="space-y-3">
            <h2 id="today-h" className={h2}>
              {t('today')}
            </h2>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Tile label={t('opdToday')} value={d.opdToday.total} testId="dash-opd" strong />
              <Tile label={t('waiting')} value={d.waiting} testId="dash-waiting" />
              <Tile
                label={t('collection')}
                value={money(d.collectionToday.netPaise)}
                testId="dash-net"
                strong
              />
              <Tile
                label={t('discounts')}
                value={money(d.discountsToday.totalPaise)}
                testId="dash-discounts"
              />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {d.opdToday.byDoctor.length > 0 && (
                <ul className={cn(card, 'divide-y')} data-testid="dash-doctors">
                  {d.opdToday.byDoctor.map((x) => (
                    <li key={x.doctor} className="space-y-1.5 px-4 py-2.5">
                      <div className="flex justify-between gap-3">
                        <span className="truncate">{x.doctor}</span>
                        <span className="font-semibold tabular-nums">{x.count}</span>
                      </div>
                      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary/70"
                          style={{ width: `${(x.count / doctorMax) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <ul className={cn(card, 'divide-y self-start')} data-testid="dash-modes">
                {(
                  [
                    ['cash', d.collectionToday.cashPaise],
                    ['upi', d.collectionToday.upiPaise],
                    ['card', d.collectionToday.cardPaise],
                    ['other', d.collectionToday.otherPaise],
                  ] as const
                )
                  .filter(([m, p]) => m !== 'other' || p !== 0n)
                  .map(([m, p]) => (
                    <li key={m} className="flex justify-between gap-3 px-4 py-2.5">
                      <span>{tMode(m)}</span>
                      <span
                        className={cn(
                          'font-semibold tabular-nums',
                          p === 0n && 'font-normal text-muted-foreground',
                        )}
                      >
                        {money(p)}
                      </span>
                    </li>
                  ))}
                {d.collectionToday.refundedPaise > 0n && (
                  <li className="flex justify-between gap-3 px-4 py-2.5 text-muted-foreground">
                    <span>{t('refunds')}</span>
                    <span className="tabular-nums">{money(d.collectionToday.refundedPaise)}</span>
                  </li>
                )}
              </ul>
            </div>
          </section>

          <section aria-labelledby="trend-h" className="space-y-3">
            <h2 id="trend-h" className={h2}>
              {t('trend')}
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              <div className={cn(card, 'p-4')}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{t('trendOpd')}</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {t('todayValue', { value: d.trend.at(-1)?.opd ?? 0 })}
                  </p>
                </div>
                <Trend
                  values={d.trend.map((x) => x.opd)}
                  label={t('trendOpd')}
                  testId="trend-opd"
                />
              </div>
              <div className={cn(card, 'p-4')}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{t('trendRevenue')}</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {t('todayValue', { value: money(d.trend.at(-1)?.netPaise ?? 0n) })}
                  </p>
                </div>
                <Trend
                  values={d.trend.map((x) => Number(x.netPaise))}
                  label={t('trendRevenue')}
                  testId="trend-revenue"
                />
              </div>
            </div>
          </section>

          <section aria-labelledby="month-h" className="space-y-3" data-testid="dash-month">
            <h2 id="month-h" className={h2}>
              {t('month')}
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <Tile label={t('monthOpd')} value={d.month.opd} testId="month-opd" />
              <Tile
                label={t('monthRevenue')}
                value={money(d.month.netPaise)}
                testId="month-revenue"
              />
            </div>
            <p className="text-muted-foreground" data-testid="month-compare">
              {t('monthCompare', {
                opd: d.month.prevSamePeriod.opd,
                revenue: money(d.month.prevSamePeriod.netPaise),
                opdChange: opdChange ?? '—',
                revenueChange: revChange ?? '—',
              })}
            </p>
            <p className="text-muted-foreground">
              {t('lastMonthTotal', {
                opd: d.month.prevFull.opd,
                revenue: money(d.month.prevFull.netPaise),
              })}
            </p>
          </section>

          <section aria-labelledby="cancel-h" className={card} data-testid="dash-cancellations">
            <h2 id="cancel-h" className={cn(h2, 'border-b px-4 py-3')}>
              {t('cancellations')}
            </h2>
            {d.cancellationsToday.length === 0 ? (
              <p className="px-4 py-4 text-muted-foreground">{t('noCancellations')}</p>
            ) : (
              <ul className="divide-y">
                {d.cancellationsToday.map((c) => (
                  <li
                    key={c.number}
                    className="space-y-0.5 px-4 py-2.5"
                    data-testid="cancellation-item"
                  >
                    <p className="flex justify-between gap-3">
                      <span className="font-semibold">{c.patientName}</span>
                      <span className="font-semibold tabular-nums">{money(c.amountPaise)}</span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {c.uhid} · {c.reasonLabel}
                      {c.issuedByName ? ` · ${c.issuedByName}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
