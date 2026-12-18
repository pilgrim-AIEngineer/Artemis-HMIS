'use client';

import type { CsvCell } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import type { ReactNode } from 'react';

/**
 * One column of a report table. `cell` is what the screen shows, `csv` what the export writes
 * (plain values, rupees as decimals), so a screen and its CSV can never drift apart.
 */
export interface Col<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  csv: (row: T) => CsvCell;
  right?: boolean;
}

export interface Footer<T> {
  label: string;
  /** Per column key; columns not listed stay blank. */
  cells: Partial<Record<string, { cell: ReactNode; csv: CsvCell }>>;
  /** `T` only ties the footer to its table's columns. */
  _row?: T;
}

/** Table of a report: sticky-free, scrolls sideways on a phone, prints as plain rules. */
export function ReportTable<T>({
  id,
  caption,
  columns,
  rows,
  footer,
  rowKey,
  empty,
}: {
  id: string;
  caption: string;
  columns: Col<T>[];
  rows: T[];
  footer?: Footer<T>;
  rowKey: (row: T, i: number) => string;
  empty: string;
}) {
  if (rows.length === 0) {
    return (
      <section
        aria-label={caption}
        className="overflow-hidden rounded-2xl border bg-card shadow-card"
        data-testid={`${id}-section`}
      >
        <h2 className="border-b px-4 py-3 text-lg font-semibold tracking-tight">{caption}</h2>
        <p className="px-4 py-6 text-center text-muted-foreground">{empty}</p>
      </section>
    );
  }
  return (
    <section
      aria-label={caption}
      className="overflow-hidden rounded-2xl border bg-card shadow-card print:overflow-visible print:rounded-none print:border-0 print:shadow-none"
      data-testid={`${id}-section`}
    >
      <h2 className="border-b px-4 py-3 text-lg font-semibold tracking-tight print:border-0 print:px-0">
        {caption}
      </h2>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-base print:text-xs" data-testid={id}>
          <thead>
            <tr className="border-b bg-muted/40 text-left text-sm text-muted-foreground print:bg-transparent print:text-xs">
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    'px-3 py-2 font-medium first:pl-4 last:pr-4',
                    c.right && 'text-right',
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={rowKey(r, i)}
                className="border-b last:border-0 hover:bg-muted/30"
                data-testid={`${id}-row`}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      'px-3 py-2 first:pl-4 last:pr-4',
                      c.right && 'text-right tabular-nums',
                    )}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && (
            <tfoot>
              <tr className="border-t bg-muted/40 font-semibold" data-testid={`${id}-total`}>
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cn(
                      'px-3 py-2.5 first:pl-4 last:pr-4',
                      c.right && 'text-right tabular-nums',
                    )}
                  >
                    {i === 0 ? footer.label : (footer.cells[c.key]?.cell ?? '')}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

/** A titled block of CSV rows for one table: title, header, rows, totals, then a blank line. */
export function csvSection<T>(
  title: string,
  columns: Col<T>[],
  rows: T[],
  footer?: Footer<T>,
): CsvCell[][] {
  const out: CsvCell[][] = [[title], columns.map((c) => c.header)];
  for (const r of rows) out.push(columns.map((c) => c.csv(r)));
  if (footer) {
    out.push(columns.map((c, i) => (i === 0 ? footer.label : (footer.cells[c.key]?.csv ?? ''))));
  }
  out.push([]);
  return out;
}

/** Big figure tile used at the top of a report and on the dashboard. */
export function Tile({
  label,
  value,
  testId,
  tone,
  strong,
}: {
  label: string;
  value: ReactNode;
  testId?: string;
  tone?: 'alert';
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border bg-card px-4 py-3.5 shadow-card',
        strong && 'bg-accent/40',
        tone === 'alert' && 'border-red-200 bg-red-50/70',
      )}
      data-testid={testId}
    >
      <p className={cn('eyebrow', tone === 'alert' && 'text-red-800')}>{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-[1.75rem]',
          tone === 'alert' && 'text-red-900',
        )}
      >
        {value}
      </p>
    </div>
  );
}
