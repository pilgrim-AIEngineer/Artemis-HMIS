'use client';

import { formatDate } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { Section, type PregnancyView } from './anc-common';

const TONE: Record<string, string> = {
  overdue: 'bg-red-50 text-red-800 ring-red-600/25',
  due: 'bg-amber-50 text-amber-900 ring-amber-600/30',
  done: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
  skipped: 'bg-muted text-muted-foreground ring-border',
  upcoming: 'bg-card text-muted-foreground ring-border',
};

/** Left edge of a row: the colour of what needs doing. */
const EDGE: Record<string, string> = {
  overdue: 'before:bg-red-500',
  due: 'before:bg-amber-500',
  done: 'before:bg-emerald-500',
  skipped: 'before:bg-transparent',
  upcoming: 'before:bg-transparent',
};

/**
 * Tests, scans, Td doses and supplements with their state (docs/11 §3.4): due, overdue, done or
 * later. "Done" is ticked by hand here, or by itself when the matching order is completed. The
 * schedule is the draft of docs/33 §4 until the gynaecologist signs it off.
 */
export function ScheduleSection({ v, canEdit }: { v: PregnancyView; canEdit: boolean }) {
  const t = useTranslations('anc');
  const locale = useLocale();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mark = useMutation(
    trpc.anc.markSchedule.mutationOptions({
      onSuccess: () => {
        setError(null);
        void qc.invalidateQueries({ queryKey: [['anc']] });
      },
      onError: (e) => setError(errorText(e)),
    }),
  );
  const items = v.schedule.filter((s) => s.state !== 'not_applicable');
  const set = (code: string, status: 'done' | 'skipped' | 'due') =>
    mark.mutate({ pregnancyId: v.id, code, status, doneDate: null });
  const count = (state: string) => items.filter((s) => s.state === state).length;

  return (
    <Section
      id="anc-schedule"
      title={t('schedule.title')}
      note={t('schedule.counts', {
        overdue: count('overdue'),
        due: count('due'),
        done: count('done'),
      })}
    >
      <ul className="grid gap-2 lg:grid-cols-2" data-testid="anc-schedule-list">
        {items.map((s) => (
          <li
            key={s.code}
            data-code={s.code}
            data-state={s.state}
            className={cn(
              'relative flex flex-wrap items-center gap-x-3 gap-y-1 overflow-hidden rounded-xl border bg-card py-2 pr-2 pl-4',
              'before:absolute before:inset-y-0 before:left-0 before:w-1',
              EDGE[s.state],
              (s.state === 'done' || s.state === 'skipped') && 'bg-muted/40',
            )}
          >
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  'font-medium',
                  s.state === 'skipped' && 'text-muted-foreground line-through',
                )}
              >
                {locale === 'hi' ? s.labelHi : s.label}
              </p>
              <p className="text-sm text-muted-foreground">
                {s.state === 'done' && s.doneDate
                  ? `${formatDate(s.doneDate)}${s.source === 'order' ? ` · ${t('schedule.byOrder')}` : ''}`
                  : s.windowFrom
                    ? `${formatDate(s.windowFrom)}${s.windowTo ? ` – ${formatDate(s.windowTo)}` : ''}`
                    : t('schedule.afterTd1')}
              </p>
            </div>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                TONE[s.state],
              )}
            >
              {s.state === 'overdue' ? '▲ ' : ''}
              {t(`state.${s.state as 'due'}`)}
            </span>
            {canEdit && v.active && (
              <span className="flex gap-1">
                {s.state === 'done' || s.state === 'skipped' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={mark.isPending}
                    onClick={() => set(s.code, 'due')}
                    aria-label={t('schedule.undoFor', { name: s.label })}
                  >
                    {t('schedule.undo')}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={mark.isPending}
                      onClick={() => set(s.code, 'done')}
                      aria-label={t('schedule.doneFor', { name: s.label })}
                    >
                      <Check aria-hidden />
                      {t('schedule.done')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={mark.isPending}
                      onClick={() => set(s.code, 'skipped')}
                      aria-label={t('schedule.skipFor', { name: s.label })}
                    >
                      {t('schedule.skip')}
                    </Button>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      <FormStatus error={error} className="empty:hidden" />
    </Section>
  );
}
