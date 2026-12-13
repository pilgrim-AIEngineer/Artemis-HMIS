'use client';

import { RX_TEMPLATE_CODE_RE, type RxTemplateView } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@hmis/ui/components/dialog';
import { Input } from '@hmis/ui/components/input';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { templateBodyFromState, type RxState, type TemplateParts } from './rx-state';

/**
 * "Save as template" (OPD-08): what is on screen becomes an Rx set with a short code the doctor
 * can tick on the sheet. Typing the code of an existing template replaces it (asked first).
 */
export function SaveTemplateDialog({
  open,
  onOpenChange,
  state,
  doctor,
  templates,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: RxState;
  doctor: { id: string; displayName: string };
  templates: readonly RxTemplateView[];
  onSaved: (code: string) => void;
}) {
  const t = useTranslations('rx.tpl');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [onSheet, setOnSheet] = useState(true);
  const [parts, setParts] = useState<TemplateParts>({
    medicines: true,
    orders: true,
    notes: true,
    followUp: true,
  });
  const [error, setError] = useState<string | null>(null);
  const upper = code.trim().toUpperCase();
  const existing = templates.find((x) => x.code === upper) ?? null;
  const save = useMutation(
    trpc.rxTemplates.save.mutationOptions({
      onSuccess: (r) => {
        setError(null);
        onSaved(r.code);
        onOpenChange(false);
      },
      onError: (e) => setError(errorText(e)),
    }),
  );
  const codeOk = RX_TEMPLATE_CODE_RE.test(code.trim());
  const submit = () => {
    if (!codeOk || name.trim().length < 2) {
      setError(t('formIncomplete'));
      return;
    }
    save.mutate({
      id: existing?.id ?? null,
      code: upper,
      name: name.trim(),
      doctorId: shared ? null : doctor.id,
      showOnSheet: onSheet,
      body: templateBodyFromState(state, parts, new Date()),
    });
  };
  const part = (k: keyof TemplateParts, label: string, count: number) => (
    <label className="flex min-h-11 items-center gap-3 text-lg">
      <input
        type="checkbox"
        className="size-5"
        checked={parts[k]}
        disabled={count === 0}
        onChange={(e) => setParts((p) => ({ ...p, [k]: e.target.checked }))}
      />
      {label} <span className="text-muted-foreground tabular-nums">({count})</span>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tc('close')}>
        <DialogTitle>{t('saveTitle')}</DialogTitle>
        <DialogDescription>{t('saveHint')}</DialogDescription>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1">
              <label htmlFor="tpl-code" className="text-lg font-medium">
                {t('code')}
              </label>
              <Input
                id="tpl-code"
                autoFocus
                autoComplete="off"
                maxLength={10}
                className="font-mono text-xl uppercase"
                placeholder="ANC2"
                value={code}
                aria-invalid={code.length > 0 && !codeOk}
                onChange={(e) => {
                  setCode(e.target.value);
                  const hit = templates.find((x) => x.code === e.target.value.trim().toUpperCase());
                  if (hit && !name) setName(hit.name);
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="tpl-name" className="text-lg font-medium">
                {t('name')}
              </label>
              <Input
                id="tpl-name"
                autoComplete="off"
                maxLength={80}
                placeholder={t('namePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
          <p className="text-muted-foreground">{t('codeHint')}</p>
          {existing && (
            <p
              role="status"
              className="rounded-md border-2 border-amber-600 bg-amber-50 p-3 text-amber-950"
            >
              {t('replaces', { code: existing.code, name: existing.name })}
            </p>
          )}

          <fieldset className="space-y-1">
            <legend className="text-lg font-semibold">{t('include')}</legend>
            {part('medicines', t('partMedicines'), state.rows.length)}
            {part('orders', t('partOrders'), state.orders.length)}
            {part(
              'notes',
              t('partNotes'),
              state.note.complaints.length +
                state.note.advice.length +
                (state.note.diagnosis ? 1 : 0) +
                (state.note.adviceText ? 1 : 0),
            )}
            {part('followUp', t('partFollowUp'), state.followUpDate ? 1 : 0)}
          </fieldset>

          <fieldset className="space-y-1">
            <legend className="text-lg font-semibold">{t('whose')}</legend>
            <label className="flex min-h-11 items-center gap-3 text-lg">
              <input
                type="radio"
                name="tpl-scope"
                className="size-5"
                checked={!shared}
                onChange={() => setShared(false)}
              />
              {t('onlyDoctor', { doctor: doctor.displayName })}
            </label>
            <label className="flex min-h-11 items-center gap-3 text-lg">
              <input
                type="radio"
                name="tpl-scope"
                className="size-5"
                checked={shared}
                onChange={() => setShared(true)}
              />
              {t('allDoctors')}
            </label>
          </fieldset>
          <label className="flex min-h-11 items-center gap-3 text-lg">
            <input
              type="checkbox"
              className="size-5"
              checked={onSheet}
              onChange={(e) => setOnSheet(e.target.checked)}
            />
            {t('showOnSheet')}
          </label>

          <FormStatus error={error} />
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" size="lg" disabled={save.isPending}>
              {existing ? t('replace') : t('save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
