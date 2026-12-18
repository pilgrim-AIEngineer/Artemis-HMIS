'use client';

import {
  addDays,
  formatDate,
  formatDateTime,
  istDateString,
  parseIsoDate,
  toCsv,
  toIsoDate,
  type CsvCell,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { Input } from '@hmis/ui/components/input';
import { Label } from '@hmis/ui/components/label';
import { Download, Printer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';

export interface DateRange {
  from: string;
  to: string;
}

/** Date range state for a report, starting at today (docs/20 §1: "default today"). */
export function useDateRange(): [DateRange, (r: DateRange) => void] {
  const [range, setRange] = useState<DateRange>(() => {
    const today = istDateString(new Date());
    return { from: today, to: today };
  });
  return [range, setRange];
}

const shift = (date: string, days: number) => toIsoDate(addDays(parseIsoDate(date), days));

/** Saves `rows` as a CSV file in the browser; nothing goes to the server. */
function download(rows: CsvCell[][], fileName: string) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Frame of every report (docs/20 §1): title, date range with quick picks, CSV export and an A4
 * print. Controls never print; the print gets a heading with the range and the print time.
 * `csv` is built from the data already on screen, so the export is exactly what the user sees.
 */
export function ReportShell({
  title,
  fileName,
  range,
  onRange,
  csv,
  asOf,
  children,
}: {
  title: string;
  fileName: string;
  /** Null for lists that are "as of now" (ANC register, vaccines due). */
  range: DateRange | null;
  onRange?: (r: DateRange) => void;
  csv: (() => CsvCell[][]) | null;
  asOf?: string;
  children: ReactNode;
}) {
  const t = useTranslations('reports');
  const [printedAt] = useState(() => new Date());
  const today = istDateString(printedAt);
  const subtitle = range
    ? range.from === range.to
      ? formatDate(range.from)
      : t('rangeLine', { from: formatDate(range.from), to: formatDate(range.to) })
    : asOf
      ? t('asOf', { date: formatDate(asOf) })
      : '';
  const quick: [string, DateRange][] = [
    ['today', { from: today, to: today }],
    ['yesterday', { from: shift(today, -1), to: shift(today, -1) }],
    ['last7', { from: shift(today, -6), to: today }],
    ['thisMonth', { from: `${today.slice(0, 8)}01`, to: today }],
  ];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{title}</h1>
        <div className="flex flex-wrap gap-3">
          {csv && (
            <Button
              variant="outline"
              data-testid="export-csv"
              onClick={() => download(csv(), `${fileName}-${range?.from ?? today}.csv`)}
            >
              <Download aria-hidden />
              {t('exportCsv')}
            </Button>
          )}
          <Button variant="outline" data-testid="print-report" onClick={() => window.print()}>
            <Printer aria-hidden />
            {t('print')}
          </Button>
        </div>
      </div>

      {range && onRange && (
        <div
          className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4 shadow-card print:hidden"
          data-testid="range-filter"
        >
          <div className="space-y-1">
            <Label htmlFor="report-from">{t('from')}</Label>
            <Input
              id="report-from"
              type="date"
              className="w-44"
              data-testid="report-from"
              value={range.from}
              onChange={(e) => onRange({ ...range, from: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-to">{t('to')}</Label>
            <Input
              id="report-to"
              type="date"
              className="w-44"
              data-testid="report-to"
              value={range.to}
              onChange={(e) => onRange({ ...range, to: e.target.value })}
            />
          </div>
          <div
            role="group"
            aria-label={t('quickLabel')}
            className="flex flex-wrap rounded-lg bg-muted p-0.5 ring-1 ring-border ring-inset"
          >
            {quick.map(([key, r]) => {
              const on = range.from === r.from && range.to === r.to;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onRange(r)}
                  data-testid={`range-${key}`}
                  className={cn(
                    'min-h-11 pressable rounded-md px-3.5 text-sm font-medium outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                    on
                      ? 'bg-card text-foreground shadow-xs ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`quick.${key as 'today'}`)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="hidden print:block">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p>{subtitle}</p>
        <p className="text-sm">{t('printedAt', { at: formatDateTime(printedAt) })}</p>
      </div>
      <p className="text-muted-foreground print:hidden" data-testid="report-subtitle">
        {subtitle}
      </p>

      {children}
    </div>
  );
}
