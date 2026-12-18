'use client';

import {
  formatRange,
  fromAgeDays,
  isNumericResultType,
  LAB_AGE_UNITS,
  LAB_RESULT_TYPES,
  toAgeDays,
  type LabResultType,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { FieldMessage, Label } from '@hmis/ui/components/label';
import { Checkbox, Select } from '@hmis/ui/components/select';
import { cn } from '@hmis/ui/lib/utils';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { useFieldError } from '@/lib/use-error-text';
import { draftToInput, emptyRange, type ParamDraft, type RangeDraft } from './setup-draft';

/** Label + control + translated error, the control rendered by `children(id)`. */
export function Field({
  label,
  error,
  className,
  children,
}: {
  label: string;
  error?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  const fieldError = useFieldError();
  const message = fieldError(error);
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id} className="text-sm">
        {label}
      </Label>
      {children(id)}
      {message && <FieldMessage>{message}</FieldMessage>}
    </div>
  );
}

const small = 'min-h-10 rounded-lg px-2.5 text-[0.95rem]';

/** "Women · 12 y and over · 3rd trimester" style label of who a range applies to. */
function useWho() {
  const t = useTranslations('lab.setup.range');
  const tUnit = useTranslations('lab.setup.ageUnit');
  return (r: RangeDraft) => {
    const parts: string[] = [];
    if (r.sex !== 'any') parts.push(t(`sexLabel.${r.sex}`));
    const min = Number(r.ageMin || 0);
    const max = r.ageMax.trim() === '' ? null : Number(r.ageMax);
    const minText = `${min} ${tUnit(r.ageMinUnit)}`;
    if (max !== null)
      parts.push(t('ageBetween', { from: minText, to: `${max} ${tUnit(r.ageMaxUnit)}` }));
    else if (min > 0) parts.push(t('ageFrom', { from: minText }));
    if (r.trimester) parts.push(t(`trimesterLabel.${r.trimester}`));
    return parts.length ? parts.join(' · ') : t('everyone');
  };
}

export function ParameterCard({
  index,
  count,
  param: p,
  open,
  onToggle,
  onChange,
  onMove,
  onRemove,
  errors,
  codes,
  sections,
}: {
  index: number;
  count: number;
  param: ParamDraft;
  open: boolean;
  onToggle: () => void;
  onChange: (p: ParamDraft) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  errors: ReadonlyMap<string, string>;
  codes: string[];
  sections: string[];
}) {
  const t = useTranslations('lab.setup');
  const tType = useTranslations('admin.masters.enums.labResultType');
  const who = useWho();
  const at = `parameters.${index}`;
  const err = (k: string) => errors.get(`${at}.${k}`);
  const hasError = [...errors.keys()].some((k) => k === at || k.startsWith(`${at}.`));
  const numeric = isNumericResultType(p.resultType);
  const set = (patch: Partial<ParamDraft>) => onChange({ ...p, ...patch });
  const decimals = p.decimals === '' ? null : Number(p.decimals);

  // One-line summary of the ranges for the closed card.
  const input = draftToInput('', '', {
    sampleType: '',
    container: '',
    method: '',
    tatHours: '',
    isOutsourced: false,
    outsourceLab: '',
    parameters: [p],
  }).parameters[0]!;
  const summaries = input.ranges.map((r, i) => {
    const text = formatRange(
      {
        ...r,
        low: Number.isFinite(r.low) ? r.low : null,
        high: Number.isFinite(r.high) ? r.high : null,
        criticalLow: null,
        criticalHigh: null,
      },
      Number.isFinite(decimals) ? decimals : null,
    );
    return `${who(p.ranges[i]!)}: ${text ?? '—'}`;
  });
  const summary =
    p.resultType === 'option'
      ? p.options.map((o) => o.label).join(' / ') || t('noOptions')
      : p.resultType === 'formula' && p.formula
        ? `= ${p.formula}${summaries.length ? ` · ${summaries[0]}` : ''}`
        : summaries.length
          ? summaries.slice(0, 2).join(' · ') +
            (summaries.length > 2 ? ` · +${summaries.length - 2}` : '')
          : numeric
            ? t('noRange')
            : t('noNormalText');
  const needsRange = numeric && p.ranges.length === 0;

  return (
    <li
      className={cn(
        'rounded-2xl border bg-card shadow-card transition-shadow',
        open && 'shadow-raised',
        hasError && 'border-destructive/60',
      )}
      data-testid="lab-line"
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-1 text-left"
        >
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-180',
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">{p.name || t('newLine')}</span>
              {p.unit && <span className="text-sm text-muted-foreground">{p.unit}</span>}
              {p.section && <span className="eyebrow">{p.section}</span>}
            </span>
            <span
              className={cn(
                'block truncate text-sm',
                needsRange ? 'text-amber-800' : 'text-muted-foreground',
              )}
            >
              <span className="font-mono text-xs">{p.code || '—'}</span> · {tType(p.resultType)} ·{' '}
              {summary}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('moveUp')}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('moveDown')}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t('removeLine')} onClick={onRemove}>
            <Trash2 aria-hidden className="size-4" />
          </Button>
        </div>
      </div>

      {open && (
        <div className="space-y-5 border-t px-4 pt-4 pb-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
            <Field label={t('lineName')} error={err('name')}>
              {(id) => (
                <Input id={id} value={p.name} onChange={(e) => set({ name: e.target.value })} />
              )}
            </Field>
            <Field label={t('code')} error={err('code')}>
              {(id) => (
                <Input
                  id={id}
                  className="font-mono uppercase"
                  value={p.code}
                  onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                />
              )}
            </Field>
            <Field label={t('unit')} error={err('unit')}>
              {(id) => (
                <Input id={id} value={p.unit} onChange={(e) => set({ unit: e.target.value })} />
              )}
            </Field>
            <Field label={t('resultType')}>
              {(id) => (
                <Select
                  id={id}
                  value={p.resultType}
                  onChange={(e) => set({ resultType: e.target.value as LabResultType })}
                >
                  {LAB_RESULT_TYPES.map((x) => (
                    <option key={x} value={x}>
                      {tType(x)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('section')} error={err('section')}>
              {(id) => (
                <>
                  <Input
                    id={id}
                    list={`${id}-sections`}
                    value={p.section}
                    placeholder={t('sectionPlaceholder')}
                    onChange={(e) => set({ section: e.target.value })}
                  />
                  <datalist id={`${id}-sections`}>
                    {sections.map((x) => (
                      <option key={x} value={x} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            {numeric && (
              <>
                <Field label={t('decimals')} error={err('decimals')}>
                  {(id) => (
                    <Select
                      id={id}
                      value={p.decimals}
                      onChange={(e) => set({ decimals: e.target.value })}
                    >
                      <option value="">{t('decimalsAsTyped')}</option>
                      {[0, 1, 2, 3, 4].map((d) => (
                        <option key={d} value={String(d)}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t('delta')} error={err('deltaPercent')} className="xl:col-span-2">
                  {(id) => (
                    <div className="flex items-center gap-2">
                      <Input
                        id={id}
                        inputMode="numeric"
                        className="max-w-28"
                        value={p.deltaPercent}
                        onChange={(e) => set({ deltaPercent: e.target.value })}
                      />
                      <span className="text-sm text-muted-foreground">{t('deltaHint')}</span>
                    </div>
                  )}
                </Field>
              </>
            )}
          </div>

          {p.resultType === 'formula' && (
            <Field label={t('formula')} error={err('formula')}>
              {(id) => (
                <div className="space-y-1.5">
                  <Input
                    id={id}
                    className="font-mono"
                    value={p.formula}
                    placeholder="TC - HDL - TG / 5"
                    onChange={(e) => set({ formula: e.target.value })}
                  />
                  <p className="text-sm text-muted-foreground">
                    {t('formulaHint', {
                      codes: codes.filter((c) => c !== p.code.toUpperCase()).join(', ') || '—',
                    })}
                  </p>
                </div>
              )}
            </Field>
          )}

          {p.resultType === 'option' && (
            <OptionsEditor
              param={p}
              onChange={set}
              error={err('options')}
              at={at}
              errors={errors}
            />
          )}

          <RangesEditor param={p} onChange={set} at={at} errors={errors} numeric={numeric} />
        </div>
      )}
    </li>
  );
}

function OptionsEditor({
  param: p,
  onChange,
  error,
  at,
  errors,
}: {
  param: ParamDraft;
  onChange: (patch: Partial<ParamDraft>) => void;
  error?: string;
  at: string;
  errors: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('lab.setup');
  const fieldError = useFieldError();
  const setOpt = (i: number, patch: Partial<ParamDraft['options'][number]>) =>
    onChange({ options: p.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">{t('options')}</legend>
      <p className="text-sm text-muted-foreground">{t('optionsHint')}</p>
      <ul className="space-y-2">
        {p.options.map((o, i) => (
          <li key={i} className="flex flex-wrap items-center gap-3">
            <Input
              aria-label={t('optionLabel', { n: i + 1 })}
              className={cn(small, 'max-w-64')}
              value={o.label}
              aria-invalid={!!errors.get(`${at}.options.${i}.label`) || undefined}
              onChange={(e) => setOpt(i, { label: e.target.value })}
            />
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <Checkbox
                checked={o.abnormal}
                onChange={(e) => setOpt(i, { abnormal: e.target.checked })}
              />
              {t('optionAbnormal')}
            </label>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('removeOption')}
              onClick={() => onChange({ options: p.options.filter((_, j) => j !== i) })}
            >
              <X aria-hidden className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      {error && <FieldMessage>{fieldError(error)}</FieldMessage>}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onChange({ options: [...p.options, { label: '', abnormal: false }] })}
      >
        <Plus aria-hidden className="size-4" />
        {t('addOption')}
      </Button>
    </fieldset>
  );
}

function RangesEditor({
  param: p,
  onChange,
  at,
  errors,
  numeric,
}: {
  param: ParamDraft;
  onChange: (patch: Partial<ParamDraft>) => void;
  at: string;
  errors: ReadonlyMap<string, string>;
  numeric: boolean;
}) {
  const t = useTranslations('lab.setup');
  const tR = useTranslations('lab.setup.range');
  const tUnit = useTranslations('lab.setup.ageUnit');
  const fieldError = useFieldError();
  const who = useWho();
  const setRange = (i: number, patch: Partial<RangeDraft>) =>
    onChange({ ranges: p.ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const add = () => {
    const last = p.ranges.at(-1);
    // A new row usually continues the previous band: start where it ended.
    const next = emptyRange();
    if (last && last.ageMax.trim() !== '') {
      const days = toAgeDays(Number(last.ageMax), last.ageMaxUnit);
      const from = fromAgeDays(days);
      next.ageMin = String(from.value);
      next.ageMinUnit = from.unit;
      next.ageMaxUnit = from.unit;
      next.sex = last.sex;
    }
    onChange({ ranges: [...p.ranges, next] });
  };

  return (
    <fieldset className="space-y-3">
      <legend className="font-medium">{numeric ? t('ranges') : t('normalText')}</legend>
      <p className="text-sm text-muted-foreground">
        {numeric ? t('rangesHint') : t('normalTextHint')}
      </p>
      {p.ranges.length === 0 && numeric && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-600/20 ring-inset">
          {t('noRangeYet')}
        </p>
      )}
      <ol className="space-y-2">
        {p.ranges.map((r, i) => {
          const rat = `${at}.ranges.${i}`;
          const e = (k: string) => errors.get(`${rat}.${k}`);
          const message = [
            'ageMinDays',
            'ageMaxDays',
            'low',
            'high',
            'criticalLow',
            'criticalHigh',
            'textRange',
            'trimester',
          ]
            .map(e)
            .find(Boolean);
          const unitSelect = (
            value: string,
            onSel: (v: RangeDraft['ageMinUnit']) => void,
            label: string,
          ) => (
            <Select
              aria-label={label}
              className={cn(small, 'w-24 pr-7')}
              value={value}
              onChange={(ev) => onSel(ev.target.value as RangeDraft['ageMinUnit'])}
            >
              {LAB_AGE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {tUnit(u)}
                </option>
              ))}
            </Select>
          );
          return (
            <li
              key={r.key}
              className={cn(
                'rounded-xl bg-muted/40 p-3 ring-1 ring-border ring-inset',
                message && 'ring-destructive/50',
              )}
              data-testid="lab-range"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {i + 1}. {who(r)}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={tR('remove')}
                  onClick={() => onChange({ ranges: p.ranges.filter((_, j) => j !== i) })}
                >
                  <X aria-hidden className="size-4" />
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                <MiniField label={tR('sex')}>
                  {(id) => (
                    <Select
                      id={id}
                      className={cn(small, 'w-32 pr-7')}
                      value={r.sex}
                      onChange={(ev) => setRange(i, { sex: ev.target.value as RangeDraft['sex'] })}
                    >
                      <option value="any">{tR('sexAny')}</option>
                      <option value="F">{tR('sexLabel.F')}</option>
                      <option value="M">{tR('sexLabel.M')}</option>
                    </Select>
                  )}
                </MiniField>
                <MiniField label={tR('ageFromLabel')}>
                  {(id) => (
                    <div className="flex gap-1">
                      <Input
                        id={id}
                        inputMode="decimal"
                        className={cn(small, 'w-16')}
                        value={r.ageMin}
                        aria-invalid={!!e('ageMinDays') || undefined}
                        onChange={(ev) => setRange(i, { ageMin: ev.target.value })}
                      />
                      {unitSelect(
                        r.ageMinUnit,
                        (u) => setRange(i, { ageMinUnit: u }),
                        tR('ageFromUnit'),
                      )}
                    </div>
                  )}
                </MiniField>
                <MiniField label={tR('ageToLabel')}>
                  {(id) => (
                    <div className="flex gap-1">
                      <Input
                        id={id}
                        inputMode="decimal"
                        placeholder={tR('noLimit')}
                        className={cn(small, 'w-20')}
                        value={r.ageMax}
                        aria-invalid={!!e('ageMaxDays') || undefined}
                        onChange={(ev) => setRange(i, { ageMax: ev.target.value })}
                      />
                      {unitSelect(
                        r.ageMaxUnit,
                        (u) => setRange(i, { ageMaxUnit: u }),
                        tR('ageToUnit'),
                      )}
                    </div>
                  )}
                </MiniField>
                <MiniField label={tR('pregnancy')}>
                  {(id) => (
                    <Select
                      id={id}
                      className={cn(small, 'w-44 pr-7')}
                      value={r.trimester}
                      onChange={(ev) =>
                        setRange(i, { trimester: ev.target.value as RangeDraft['trimester'] })
                      }
                    >
                      <option value="">{tR('notPregnant')}</option>
                      {(['1', '2', '3'] as const).map((x) => (
                        <option key={x} value={x}>
                          {tR(`trimesterLabel.${x}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </MiniField>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
                {numeric && (
                  <>
                    <NumberBox
                      label={tR('low')}
                      value={r.low}
                      invalid={!!e('low')}
                      onChange={(v) => setRange(i, { low: v })}
                    />
                    <NumberBox
                      label={tR('high')}
                      value={r.high}
                      invalid={!!e('high')}
                      onChange={(v) => setRange(i, { high: v })}
                    />
                    <NumberBox
                      label={tR('criticalLow')}
                      value={r.criticalLow}
                      invalid={!!e('criticalLow')}
                      tone="critical"
                      onChange={(v) => setRange(i, { criticalLow: v })}
                    />
                    <NumberBox
                      label={tR('criticalHigh')}
                      value={r.criticalHigh}
                      invalid={!!e('criticalHigh')}
                      tone="critical"
                      onChange={(v) => setRange(i, { criticalHigh: v })}
                    />
                  </>
                )}
                <MiniField
                  label={numeric ? tR('printedAs') : tR('normalValue')}
                  className="min-w-48 flex-1"
                >
                  {(id) => (
                    <Input
                      id={id}
                      className={small}
                      value={r.textRange}
                      placeholder={
                        numeric ? tR('printedAsPlaceholder') : tR('normalValuePlaceholder')
                      }
                      aria-invalid={!!e('textRange') || undefined}
                      onChange={(ev) => setRange(i, { textRange: ev.target.value })}
                    />
                  )}
                </MiniField>
              </div>
              {message && <FieldMessage className="mt-2">{fieldError(message)}</FieldMessage>}
            </li>
          );
        })}
      </ol>
      <Button variant="ghost" size="sm" onClick={add}>
        <Plus aria-hidden className="size-4" />
        {numeric ? t('addRange') : t('addNormalText')}
      </Button>
    </fieldset>
  );
}

function MiniField({
  label,
  className,
  tone,
  children,
}: {
  label: string;
  className?: string;
  tone?: 'critical';
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn('space-y-1', className)}>
      <label
        htmlFor={id}
        className={cn(
          'block text-xs font-medium text-muted-foreground',
          tone === 'critical' && 'text-rose-700',
        )}
      >
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function NumberBox({
  label,
  value,
  invalid,
  tone,
  onChange,
}: {
  label: string;
  value: string;
  invalid: boolean;
  tone?: 'critical';
  onChange: (v: string) => void;
}) {
  return (
    <MiniField label={label} tone={tone}>
      {(id) => (
        <Input
          id={id}
          inputMode="decimal"
          className={cn(small, 'w-24 tabular-nums')}
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </MiniField>
  );
}
