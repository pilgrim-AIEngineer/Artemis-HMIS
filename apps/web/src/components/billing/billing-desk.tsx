'use client';

import { formatINR } from '@hmis/shared';
import { Input } from '@hmis/ui/components/input';
import { cn } from '@hmis/ui/lib/utils';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ReceiptIndianRupee, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDebounced } from '@/lib/use-debounced';
import { useTRPC } from '@/trpc/client';
import { BillStatusChip } from './bill-screen';

/**
 * Billing desk (BIL-01, docs/05 §1.5): bills waiting for money, newest first, with a search box
 * focused on load (UHID, mobile, name or visit number). ↑/↓ move, Enter opens the bill.
 */
export function BillingDesk({ actions }: { actions?: ReactNode }) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const trpc = useTRPC();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q.trim(), 200);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const pending = useQuery(
    trpc.billing.pending.queryOptions(
      { q: debounced || undefined },
      { placeholderData: keepPreviousData, refetchInterval: 15_000 },
    ),
  );
  const rows = pending.data ?? [];
  useEffect(() => input.current?.focus(), []);

  const open = (id: string) => router.push(`/billing/bills/${id}`);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && rows[active]) {
      e.preventDefault();
      open(rows[active].id);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('deskTitle')}
          </h1>
          {/* The desk lists at most 50 bills (pendingBills): a fuller list would undercount. */}
          {!debounced && rows.length > 0 && rows.length < 50 && (
            <p className="text-muted-foreground tabular-nums" data-testid="desk-summary">
              {t('deskSummary', {
                count: rows.length,
                amount: formatINR(rows.reduce((sum, r) => sum + BigInt(r.balancePaise), 0n)),
              })}
            </p>
          )}
        </div>
        {actions}
      </div>
      <div className="relative max-w-3xl">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={input}
          type="search"
          role="combobox"
          autoComplete="off"
          aria-label={t('search')}
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${listId}-${rows[active].id}` : undefined}
          placeholder={t('searchPlaceholder')}
          className="min-h-14 rounded-xl pl-12 text-lg shadow-sm"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div aria-live="polite">
        {pending.isPending ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex max-w-3xl items-center gap-4 rounded-2xl border border-dashed border-border-strong bg-card/60 p-6">
            <span
              aria-hidden
              className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
            >
              <ReceiptIndianRupee className="size-5" />
            </span>
            <p className="text-muted-foreground">
              {debounced ? t('noMatch') : t('nothingPending')}
            </p>
          </div>
        ) : (
          <ul
            id={listId}
            role="listbox"
            aria-label={t('pendingList')}
            className="divide-y overflow-hidden rounded-2xl border bg-card shadow-card"
          >
            {rows.map((r, i) => (
              <li
                key={r.id}
                id={`${listId}-${r.id}`}
                role="option"
                aria-selected={i === active}
                onClick={() => open(r.id)}
                onMouseMove={() => i !== active && setActive(i)}
                className={cn(
                  'relative grid min-h-16 cursor-pointer grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors duration-100 md:grid-cols-[2fr_1.5fr_auto_auto]',
                  i === active &&
                    'bg-accent/70 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary',
                )}
              >
                <div className="min-w-0">
                  <p className="truncate text-[1.0625rem] font-semibold tracking-tight">
                    {locale === 'hi' && r.patientNameHi ? r.patientNameHi : r.patientName}
                  </p>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {r.uhid}
                    {r.mobile && ` · ••••${r.mobile.slice(-4)}`}
                  </p>
                </div>
                <p className="hidden truncate text-[0.9375rem] text-muted-foreground md:block">
                  {r.encounterNumber} · {r.doctorName}
                  {r.tokenNo !== null && ` · ${t('tokenNo', { token: r.tokenNo })}`}
                </p>
                <BillStatusChip status={r.status} />
                <p className="text-right text-lg font-bold tracking-tight tabular-nums">
                  {formatINR(r.balancePaise)}
                  <span className="block text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t('due')}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
