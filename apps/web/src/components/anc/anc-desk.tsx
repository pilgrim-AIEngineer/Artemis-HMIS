'use client';

import { Input } from '@hmis/ui/components/input';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { ChevronRight, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { formatDate } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import { useAgeText } from '@/lib/use-age-text';
import { useDebounced } from '@/lib/use-debounced';
import { useTRPC } from '@/trpc/client';
import { GaTrack, Monogram, RiskChips, SignOffBanner } from './anc-common';

/**
 * ANC desk (OPD-05): find a woman by name, mobile or UHID and open her ANC card, or pick one of
 * the active pregnancies (soonest EDD first). Keyboard: type, ↑/↓, Enter.
 */
export function AncDesk() {
  const t = useTranslations('anc');
  const locale = useLocale();
  const trpc = useTRPC();
  const router = useRouter();
  const ageText = useAgeText();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q.trim(), 150);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const list = useQuery(trpc.anc.active.queryOptions());
  const rules = useQuery(trpc.anc.rules.queryOptions());
  const search = useQuery(
    trpc.patients.search.queryOptions(debounced ? { q: debounced } : skipToken, {
      placeholderData: keepPreviousData,
    }),
  );
  const rows = debounced ? (search.data?.rows ?? []).filter((r) => r.sex !== 'M') : [];
  const open = (patientId: string) => router.push(`/assistant/anc/${patientId}`);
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

  const overdue = list.data?.filter((p) => p.nextVisit?.overdue).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
          {t('deskTitle')}
        </h1>
        <p className="text-muted-foreground">{t('deskHint')}</p>
      </div>
      {rules.data && <SignOffBanner signedOff={rules.data.signedOff} />}

      <div className="space-y-2">
        <label htmlFor="anc-search" className="font-medium">
          {t('search')}
        </label>
        <div className="relative">
          <Search
            aria-hidden
            className="absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="anc-search"
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            autoComplete="off"
            className="h-14 rounded-xl pl-12 text-lg shadow-card"
            placeholder={t('searchHint')}
          />
        </div>
        {debounced && search.data && rows.length === 0 && (
          <p className="rounded-xl border border-dashed bg-card px-4 py-3 text-muted-foreground">
            {t('noPatient')}
          </p>
        )}
        {rows.length > 0 && (
          <ul
            className="divide-y overflow-hidden rounded-2xl border bg-card shadow-raised"
            data-testid="anc-search-results"
          >
            {rows.map((r, i) => {
              const name = locale === 'hi' && r.nameHi ? r.nameHi : r.fullName;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => open(r.id)}
                    aria-current={i === active || undefined}
                    className="relative flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:bg-accent/70 aria-[current]:bg-accent/70 aria-[current]:before:absolute aria-[current]:before:inset-y-0 aria-[current]:before:left-0 aria-[current]:before:w-1 aria-[current]:before:bg-primary"
                  >
                    <Monogram name={r.fullName} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{name}</span>
                      <span className="block text-sm text-muted-foreground">
                        {ageText(r.dob)} · {r.uhid}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="size-5 text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <section aria-labelledby="anc-active" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="anc-active" className="text-xl font-semibold tracking-tight">
            {t('activeTitle')}
            {list.data && (
              <span className="ml-2 rounded-full bg-muted px-2 py-0.5 align-middle text-sm font-medium text-muted-foreground tabular-nums">
                {list.data.length}
              </span>
            )}
          </h2>
          {overdue > 0 && (
            <p className="text-sm font-medium text-red-700">
              {t('overdueCount', { count: overdue })}
            </p>
          )}
        </div>
        {list.isError && (
          <p
            role="alert"
            className="rounded-2xl bg-red-50 p-4 text-red-950 ring-1 ring-red-600/25 ring-inset"
          >
            {t('loadFailed')}
          </p>
        )}
        {list.isPending && <div className="h-48 animate-pulse rounded-2xl bg-muted" aria-busy />}
        {list.data && list.data.length === 0 ? (
          <p className="rounded-2xl border border-dashed bg-card p-8 text-center text-muted-foreground">
            {t('nobodyActive')}
          </p>
        ) : (
          list.data && (
            <ul
              className="divide-y overflow-hidden rounded-2xl border bg-card shadow-card"
              data-testid="anc-active-list"
            >
              {list.data.map((p) => {
                const name = locale === 'hi' && p.nameHi ? p.nameHi : p.fullName;
                return (
                  <li key={p.id}>
                    <Link
                      href={`/assistant/anc/${p.patientId}`}
                      className="group flex items-center gap-4 px-4 py-3.5 outline-none hover:bg-muted/40 focus-visible:bg-accent/70"
                    >
                      <Monogram name={p.fullName} />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                          <span className="truncate text-lg font-semibold">{name}</span>
                          <span className="text-sm text-muted-foreground">
                            {p.uhid} · {p.gpalText}
                          </span>
                        </div>
                        <div className="flex max-w-md items-center gap-3">
                          <span className="w-20 shrink-0 text-sm font-semibold tabular-nums">
                            {p.gaLabel}
                          </span>
                          <GaTrack days={p.gaDays} className="flex-1" />
                          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                            {t('edd')} {formatDate(p.eddFinal)}
                          </span>
                        </div>
                        {p.risks.length > 0 && <RiskChips risks={p.risks} />}
                      </div>
                      {p.nextVisit && (
                        <div className="hidden shrink-0 text-right sm:block">
                          <p className="text-xs text-muted-foreground">{t('nextVisit')}</p>
                          <p
                            className={cn(
                              'text-sm font-medium tabular-nums',
                              p.nextVisit.overdue && 'text-red-700',
                            )}
                          >
                            {formatDate(p.nextVisit.date)}
                          </p>
                          {p.nextVisit.overdue && (
                            <span className="mt-0.5 inline-block rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-red-600/25 ring-inset">
                              {t('state.overdue')}
                            </span>
                          )}
                        </div>
                      )}
                      <span className="sr-only">{t('openCard')}</span>
                      <ChevronRight
                        aria-hidden
                        className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )
        )}
      </section>
    </div>
  );
}
