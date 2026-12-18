'use client';

import { formatDate } from '@hmis/shared';
import { PatientHeader, type PatientHeaderFlag } from '@hmis/ui/components/patient-header';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@hmis/ui/lib/utils';
import { useTranslations } from 'next-intl';
import { PrintButton } from '@/components/print/print-button';
import { useAgeText } from '@/lib/use-age-text';
import { useTRPC } from '@/trpc/client';
import { AncCreate } from './anc-create';
import { CloseSection } from './anc-close';
import {
  daysBetween,
  GaTrack,
  RiskChips,
  Section,
  SignOffBanner,
  today,
  type PatientAnc,
  type PregnancyView,
} from './anc-common';
import { DatingSection } from './anc-dating';
import { DetailsSection, HistorySection } from './anc-details';
import { ScheduleSection } from './anc-schedule';
import { VisitsSection } from './anc-visits';

/**
 * One woman's ANC card (OPD-05, docs/11 §3): summary with GA / EDD / G P A L / risk flags on every
 * screen, dating, visits, schedule, history and closing. Keyboard order follows the page top to
 * bottom; every action has a labelled button of at least 44 px.
 */
export function AncRecord({
  patientId,
  canEdit,
  canMtp,
}: {
  patientId: string;
  canEdit: boolean;
  canMtp: boolean;
}) {
  const t = useTranslations('anc');
  const tQ = useTranslations('queue');
  const ageText = useAgeText();
  const trpc = useTRPC();
  const data = useQuery(trpc.anc.forPatient.queryOptions({ patientId }));
  const rules = useQuery(trpc.anc.rules.queryOptions());

  if (data.isError) {
    return (
      <p
        role="alert"
        className="rounded-2xl bg-red-50 p-4 text-lg text-red-950 ring-1 ring-red-600/25 ring-inset"
      >
        {t('loadFailed')}
      </p>
    );
  }
  if (!data.data)
    return (
      <div className="h-64 animate-pulse rounded-2xl bg-muted" aria-busy>
        <span className="sr-only">{t('loading')}</span>
      </div>
    );
  const d: PatientAnc = data.data;
  const v = d.active;

  const flags: PatientHeaderFlag[] = [];
  if (v?.ga) flags.push({ label: `${t('ga')} ${v.ga.label}`, tone: 'warn' });
  if (v?.highRisk) flags.push({ label: t('highRisk'), tone: 'danger' });

  return (
    <div className="space-y-5">
      <PatientHeader
        name={d.patient.fullName}
        nameHi={d.patient.nameHi}
        ageSex={`${v ? ageText(v.patient.dob) : ''}${v ? ' / ' : ''}${tQ(`sex.${d.patient.sex as 'F' | 'M' | 'O'}`)}`}
        uhid={d.patient.uhid}
        mobileLast4={v?.patient.mobileLast4 ?? null}
        mobileLabel={t('mobile')}
        flags={flags}
      />
      {rules.data && <SignOffBanner signedOff={rules.data.signedOff} />}

      {!d.eligible && (
        <p
          role="alert"
          className="rounded-2xl bg-red-50 p-4 text-lg text-red-950 ring-1 ring-red-600/25 ring-inset"
        >
          {t('notEligible')}
        </p>
      )}

      {d.eligible && !v && (
        <>
          {canEdit ? (
            <AncCreate data={d} />
          ) : (
            <p className="rounded-2xl border border-dashed bg-card p-6 text-center text-lg text-muted-foreground">
              {t('noPregnancy')}
            </p>
          )}
        </>
      )}

      {v && (
        <>
          <Summary v={v} />
          <DatingSection
            key={`${v.dating.eddFinal}-${v.dating.scanDate}`}
            v={v}
            canEdit={canEdit}
          />
          <VisitsSection v={v} canEdit={canEdit} />
          <ScheduleSection v={v} canEdit={canEdit} />
          <DetailsSection
            key={`${v.bloodGroupRh}-${v.plurality}-${JSON.stringify(v.manualRisks)}`}
            v={v}
            canEdit={canEdit}
          />
          <HistorySection key={`${v.history.length}-${v.gpal.text}`} v={v} canEdit={canEdit} />
          {canEdit && <CloseSection v={v} canMtp={canMtp} />}
        </>
      )}

      {d.past.length > 0 && (
        <Section id="anc-past" title={t('past.title')}>
          <ul className="-my-2 divide-y" data-testid="anc-past-list">
            {d.past.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
              >
                <span>
                  {t('edd')} {formatDate(p.eddFinal)} ·{' '}
                  {t(`outcome.${p.status}` as 'outcome.delivered')}
                  {p.outcomeDate ? ` · ${formatDate(p.outcomeDate)}` : ''}
                </span>
                {canEdit && p.status !== 'closed' && (
                  <PrintButton
                    template="anc-card"
                    entityId={p.id}
                    label={t('printCard')}
                    variant="ghost"
                    size="sm"
                    shortcut={false}
                  />
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Summary({ v }: { v: PregnancyView }) {
  const t = useTranslations('anc');
  const next = v.nextVisit;
  const toEdd = daysBetween(today(), v.dating.eddFinal);
  return (
    <Section
      id="anc-summary"
      title={t('summary.title')}
      aside={
        <PrintButton template="anc-card" entityId={v.id} label={t('printCard')} variant="outline" />
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow">{t('ga')}</p>
              <p
                className="text-4xl font-semibold tracking-tight tabular-nums"
                data-testid="anc-ga"
              >
                {v.ga?.label ?? '—'}
              </p>
            </div>
            {v.ga && (
              <span className="mb-1 rounded-full bg-accent px-2.5 py-0.5 text-sm font-medium text-accent-foreground">
                {t(`trimester.${v.ga.trimester}`)}
              </span>
            )}
          </div>
          {v.ga && <GaTrack days={v.ga.days} />}
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow">{t('edd')}</p>
              <p className="text-xl font-semibold tabular-nums" data-testid="anc-edd">
                {formatDate(v.dating.eddFinal)}
              </p>
            </div>
            {v.ga && (
              <p
                className={cn(
                  'mb-0.5 text-sm font-medium',
                  toEdd < 0 ? 'text-amber-700' : 'text-muted-foreground',
                )}
              >
                {toEdd >= 0
                  ? t('daysToEdd', { count: toEdd })
                  : t('daysPastEdd', { count: -toEdd })}
              </p>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-4 sm:grid-cols-3">
          <Fact label={t('gpal.label')} value={v.gpal.text} />
          <Fact label={t('bloodGroup')} value={v.bloodGroupRh ?? t('notKnown')} />
          <Fact label={t('plurality.label')} value={t(`plurality.${v.plurality}`)} />
          <Fact label={t('booked')} value={formatDate(v.bookingDate)} />
          <Fact
            label={t('nextVisit')}
            value={next ? formatDate(next.date) : '—'}
            badge={next?.overdue ? t('state.overdue') : undefined}
            testId="anc-next-visit"
          />
          <Fact label={t('visits.title')} value={String(v.visits.length)} />
        </dl>
      </div>
      <div className="space-y-1.5 border-t pt-4">
        <p className="eyebrow">{t('risks')}</p>
        {v.risks.length === 0 ? (
          <p className="text-money" data-testid="anc-no-risks">
            {t('noRisks')}
          </p>
        ) : (
          <RiskChips risks={v.risks} />
        )}
      </div>
    </Section>
  );
}

function Fact({
  label,
  value,
  badge,
  testId,
}: {
  label: string;
  value: string;
  badge?: string;
  testId?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-lg font-medium tabular-nums" data-testid={testId}>
        {value}
        {badge && (
          <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 align-middle text-xs font-semibold text-red-800 ring-1 ring-red-600/25 ring-inset">
            {badge}
          </span>
        )}
      </dd>
    </div>
  );
}
