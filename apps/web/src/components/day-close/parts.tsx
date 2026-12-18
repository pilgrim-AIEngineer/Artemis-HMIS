'use client';

import { amountInWords, formatINR, totalOfModes, type ModeTotals } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import { Banknote, CreditCard, QrCode, Sigma, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/** `+₹50.00` / `−₹50.00` / `₹0.00`: the sign says which way the cash is off. */
export const signedINR = (paise: bigint) =>
  paise === 0n
    ? formatINR(0n)
    : `${paise > 0n ? '+' : '−'}${formatINR(paise < 0n ? -paise : paise)}`;

/** Amount in words in the user's language (docs/05 §2). */
export const amountWords = (paise: bigint, locale: 'en' | 'hi') => amountInWords(paise, locale);

/** The difference of a close: green at zero, red when cash is short, amber when over. */
export function DifferenceText({ paise, testId }: { paise: bigint; testId?: string }) {
  const t = useTranslations('dayClose');
  return (
    <span
      data-testid={testId}
      className={cn(
        'font-semibold whitespace-nowrap tabular-nums',
        paise === 0n ? 'text-money' : paise < 0n ? 'text-destructive' : 'text-amber-700',
      )}
    >
      {signedINR(paise)}
      {paise < 0n && <span className="ml-1.5 text-[0.8em] font-medium">{t('short')}</span>}
      {paise > 0n && <span className="ml-1.5 text-[0.8em] font-medium">{t('over')}</span>}
    </span>
  );
}

/** Tint of a box that carries a difference: matches, short, over, or not yet known. */
export const differenceTone = (paise: bigint | null) =>
  paise === null
    ? 'bg-muted/60 ring-border'
    : paise === 0n
      ? 'bg-emerald-50 ring-emerald-600/25'
      : paise < 0n
        ? 'bg-red-50 ring-red-600/25'
        : 'bg-amber-50 ring-amber-600/30';

const MODE_ICON: Record<'cash' | 'upi' | 'card', LucideIcon> = {
  cash: Banknote,
  upi: QrCode,
  card: CreditCard,
};

/** Expected cash / UPI / card and the total, as one strip of figures. */
export function ModeTiles({ totals }: { totals: ModeTotals }) {
  const t = useTranslations('dayClose');
  const tiles: ['cash' | 'upi' | 'card', bigint][] = [
    ['cash', totals.cashPaise],
    ['upi', totals.upiPaise],
    ['card', totals.cardPaise],
  ];
  const total = totalOfModes(totals);
  return (
    <section
      aria-label={t('expected')}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-border shadow-card lg:grid-cols-4"
    >
      {tiles.map(([mode, paise]) => {
        const Icon = MODE_ICON[mode];
        return (
          <div key={mode} className="bg-card px-5 py-3.5" data-testid={`expected-${mode}`}>
            <p className="flex items-center gap-1.5 eyebrow">
              <Icon aria-hidden className="size-4" />
              {t(`mode.${mode}`)}
            </p>
            <p
              className={cn(
                'mt-1 text-2xl font-semibold tracking-tight tabular-nums',
                paise === 0n && 'text-muted-foreground',
              )}
            >
              {formatINR(paise)}
            </p>
          </div>
        );
      })}
      <div className="bg-accent/60 px-5 py-3.5" data-testid="expected-total">
        <p className="flex items-center gap-1.5 eyebrow text-accent-foreground">
          <Sigma aria-hidden className="size-4" />
          {t('total')}
        </p>
        <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums">{formatINR(total)}</p>
      </div>
    </section>
  );
}

/** A small heading line inside a card: title on the left, an optional note on the right. */
export function CardHead({ id, title, note }: { id?: string; title: string; note?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-5 py-3.5">
      <h2 id={id} className="text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {note && <div className="text-sm text-muted-foreground">{note}</div>}
    </div>
  );
}
