'use client';
import { formatDateTime } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { Section } from '@/components/section';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';

/**
 * What the patient agreed to (DPDP notice, D-9, #39): data use for treatment, recorded at
 * registration, and WhatsApp, which the desk can give or withdraw here at any time.
 */
export function PatientConsent({
  patientId,
  hasMobile,
  canEdit,
}: {
  patientId: string;
  hasMobile: boolean;
  canEdit: boolean;
}) {
  const t = useTranslations('reception.consent');
  const trpc = useTRPC();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const consents = useQuery(trpc.patients.consents.queryOptions({ patientId }));
  const change = useMutation(
    trpc.patients.setWhatsappConsent.mutationOptions({
      onSuccess: async (_, vars) => {
        setError(null);
        setDone(vars.granted ? t('whatsappGranted') : t('whatsappWithdrawn'));
        await qc.invalidateQueries({
          queryKey: trpc.patients.consents.queryKey({ patientId }),
        });
      },
      onError: (e) => {
        setDone(null);
        setError(errorText(e));
      },
    }),
  );

  if (consents.isPending) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (!consents.data) return null;
  const of = (kind: string) => consents.data.find((c) => c.kind === kind);
  const data = of('data_processing');
  const wa = of('whatsapp');
  const when = (c: typeof data) =>
    c?.at
      ? t('noted', { at: formatDateTime(c.at), by: c.capturedByName ?? t('unknownUser') })
      : null;

  return (
    <Section title={t('summaryTitle')}>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2" data-testid="patient-consent">
        <div>
          <dt className="text-sm text-muted-foreground">{t('dataProcessingLabel')}</dt>
          <dd className="text-lg">
            {data?.granted ? t('agreed') : t('notRecorded')}
            {data?.granted && (
              <span className="block text-sm text-muted-foreground">{when(data)}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('whatsappLabel')}</dt>
          <dd className="text-lg">
            {wa?.granted === true ? t('yes') : wa?.granted === false ? t('no') : t('notAsked')}
            {wa?.at && <span className="block text-sm text-muted-foreground">{when(wa)}</span>}
          </dd>
          {canEdit && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {wa?.granted ? (
                <Button
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ patientId, granted: false })}
                >
                  {t('withdrawWhatsapp')}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={change.isPending || !hasMobile}
                  onClick={() => change.mutate({ patientId, granted: true })}
                >
                  {t('giveWhatsapp')}
                </Button>
              )}
              {!hasMobile && !wa?.granted && (
                <span className="text-sm text-muted-foreground">{t('whatsappNeedsMobile')}</span>
              )}
              <FormStatus error={error} success={done} />
            </div>
          )}
        </div>
      </dl>
    </Section>
  );
}
