'use client';

import type { RxTemplateView } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { templateSummary } from './medicines-tab';

const selectClass =
  'min-h-11 rounded-lg border border-input bg-card px-2 text-base shadow-xs outline-none focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15';

/**
 * Rx templates list (OPD-08). New templates are made from a real prescription on the typing screen
 * ("Save as template"), so this page only shows them, puts them on the sheet or takes them out of
 * use with a reason (never deleted, AGENTS.md rule 4).
 */
export function TemplateManager() {
  const t = useTranslations('rx.tpl');
  const tRx = useTranslations('rx');
  const trpc = useTRPC();
  const [doctorId, setDoctorId] = useState<string>('');
  const list = useQuery(trpc.rxTemplates.list.queryOptions({ doctorId: doctorId || null }));
  const templates = list.data?.templates ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('manageTitle')}</h1>
          <p className="text-muted-foreground">{t('manageHint')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="block font-medium">{t('doctorFilter')}</span>
            <select
              className={selectClass}
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
            >
              <option value="">{t('allTemplates')}</option>
              {(list.data?.doctors ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.displayName}
                </option>
              ))}
            </select>
          </label>
          <Button asChild variant="outline">
            <Link href="/assistant/rx">{tRx('back')}</Link>
          </Button>
        </div>
      </div>
      {list.isLoading && <p className="text-lg text-muted-foreground">{tRx('loading')}</p>}
      {!list.isLoading && templates.length === 0 && (
        <p className="rounded-xl border border-dashed p-6 text-lg text-muted-foreground">
          {t('emptyList')}
        </p>
      )}
      <ul className="space-y-3">
        {templates.map((tpl) => (
          <TemplateCard key={tpl.id} tpl={tpl} />
        ))}
      </ul>
    </div>
  );
}

function TemplateCard({ tpl }: { tpl: RxTemplateView }) {
  const t = useTranslations('rx.tpl');
  const tRx = useTranslations('rx');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: trpc.rxTemplates.list.pathKey() });
  const save = useMutation(
    trpc.rxTemplates.save.mutationOptions({
      onSuccess: refresh,
      onError: (e) => setError(errorText(e)),
    }),
  );
  const cancel = useMutation(
    trpc.rxTemplates.cancel.mutationOptions({
      onSuccess: refresh,
      onError: (e) => setError(errorText(e)),
    }),
  );
  const { body } = tpl;
  return (
    <li
      className="space-y-3 rounded-xl border bg-card p-4 shadow-card"
      data-testid="rx-template-card"
    >
      <div className="flex flex-wrap items-baseline gap-3">
        <span className="rounded bg-primary px-2 py-0.5 font-mono text-lg font-semibold text-primary-foreground">
          {tpl.code}
        </span>
        <span className="text-xl font-semibold">{tpl.name}</span>
        <span className="text-muted-foreground">
          {tpl.doctorName ?? t('allDoctors')} · {templateSummary(tRx, tpl)}
        </span>
      </div>
      {body.items.length > 0 && (
        <ol className="list-decimal space-y-0.5 pl-6 text-lg">
          {body.items.map((i, n) => (
            <li key={n}>
              <span className="font-medium">{i.drugName}</span>{' '}
              <span className="text-muted-foreground tabular-nums">
                {[
                  i.doseText,
                  i.pattern ?? (i.frequencyCode ? tRx(`codes.${i.frequencyCode}`) : null),
                  i.timing ? tRx(`timings.${i.timing}`) : null,
                  i.durationValue && i.durationUnit
                    ? tRx(`durations.${i.durationUnit}`, { n: i.durationValue })
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {i.drugId && tpl.inactiveDrugIds.includes(i.drugId) && (
                <span className="ml-2 font-medium text-amber-900">{t('drugInactive')}</span>
              )}
            </li>
          ))}
        </ol>
      )}
      {(tpl.services.length > 0 || body.diagnosis || body.advice.length > 0) && (
        <dl className="grid gap-1 text-base sm:grid-cols-[10rem_1fr]">
          {tpl.services.length > 0 && (
            <>
              <dt className="font-medium">{t('partOrders')}</dt>
              <dd>{tpl.services.map((x) => x.name).join(', ')}</dd>
            </>
          )}
          {body.diagnosis && (
            <>
              <dt className="font-medium">{tRx('notes.diagnosis')}</dt>
              <dd>{body.diagnosis}</dd>
            </>
          )}
          {body.advice.length > 0 && (
            <>
              <dt className="font-medium">{tRx('notes.advice')}</dt>
              <dd>{body.advice.join('; ')}</dd>
            </>
          )}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-11 items-center gap-3 text-lg">
          <input
            type="checkbox"
            className="size-5"
            checked={tpl.showOnSheet}
            disabled={save.isPending}
            onChange={(e) =>
              save.mutate({
                id: tpl.id,
                code: tpl.code,
                name: tpl.name,
                doctorId: tpl.doctorId,
                showOnSheet: e.target.checked,
                body: tpl.body,
              })
            }
          />
          <Printer aria-hidden className="size-5" />
          {t('showOnSheet')}
        </label>
        {!cancelling ? (
          <Button type="button" variant="outline" onClick={() => setCancelling(true)}>
            <Trash2 aria-hidden />
            {t('remove')}
          </Button>
        ) : (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              cancel.mutate({ id: tpl.id, reason });
            }}
          >
            <label htmlFor={`tpl-reason-${tpl.id}`} className="font-medium">
              {t('removeReason')}
            </label>
            <Input
              id={`tpl-reason-${tpl.id}`}
              autoFocus
              className="w-72"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button type="submit" variant="destructive" disabled={reason.trim().length < 3}>
              {t('removeConfirm')}
            </Button>
            <Button type="button" variant="outline" onClick={() => setCancelling(false)}>
              {t('keep')}
            </Button>
          </form>
        )}
      </div>
      <FormStatus error={error} />
    </li>
  );
}
