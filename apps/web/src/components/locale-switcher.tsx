'use client';

import { LOCALES, type Locale } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { setLocale } from '@/app/actions';
import { useTRPC } from '@/trpc/client';

/**
 * Language buttons. Signed in, the choice is saved as the user's language (docs/05 §1.8:
 * per-user); on the login screen it only sets the browser cookie.
 */
export function LocaleSwitcher({ signedIn = false }: { signedIn?: boolean }) {
  const t = useTranslations('language');
  const current = useLocale();
  const router = useRouter();
  const trpc = useTRPC();
  const [pending, startTransition] = useTransition();
  const save = useMutation(trpc.auth.setLanguage.mutationOptions());

  const choose = (locale: Locale) =>
    startTransition(async () => {
      if (signedIn) await save.mutateAsync({ locale });
      else await setLocale(locale);
      router.refresh();
    });

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="flex rounded-lg bg-muted p-0.5 ring-1 ring-border ring-inset"
    >
      {LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          aria-pressed={locale === current}
          lang={locale}
          disabled={pending}
          onClick={() => choose(locale)}
          className={cn(
            'min-h-11 pressable rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-4 focus-visible:ring-ring/25 disabled:opacity-60',
            locale === current
              ? 'bg-card text-foreground shadow-xs ring-1 ring-border'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(locale)}
        </button>
      ))}
    </div>
  );
}
