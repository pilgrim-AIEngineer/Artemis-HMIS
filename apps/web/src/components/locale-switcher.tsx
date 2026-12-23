'use client';

import { LOCALES, type Locale } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { FieldMessage } from '@hmis/ui/components/label';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { setLocale } from '@/app/actions';
import { useErrorText } from '@/lib/use-error-text';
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
  const errorText = useErrorText();
  const [error, setError] = useState<{ text: string } | null>(null);
  // Nothing typed is at stake here, so the message goes by itself: with the network, or after 10 s.
  useEffect(() => {
    if (!error) return;
    const clear = () => setError(null);
    const id = setTimeout(clear, 10_000);
    window.addEventListener('online', clear);
    return () => {
      clearTimeout(id);
      window.removeEventListener('online', clear);
    };
  }, [error]);

  const choose = (locale: Locale) =>
    startTransition(async () => {
      setError(null);
      // Uncaught, a rejection here would replace the whole page (and what is typed) by an error.
      try {
        if (signedIn) await save.mutateAsync({ locale });
        else await setLocale(locale);
      } catch (e) {
        // The server action only sets a cookie: it fails only when the server is out of reach.
        setError({ text: errorText(signedIn ? e : 'errors.offline') });
        return;
      }
      router.refresh();
    });

  return (
    <div role="group" aria-label={t('label')} className="flex flex-wrap gap-2">
      {LOCALES.map((locale) => (
        <Button
          key={locale}
          variant={locale === current ? 'secondary' : 'ghost'}
          aria-pressed={locale === current}
          lang={locale}
          disabled={pending}
          onClick={() => choose(locale)}
        >
          {t(locale)}
        </Button>
      ))}
      {error && (
        <FieldMessage role="alert" className="w-full max-w-64">
          {error.text}
        </FieldMessage>
      )}
    </div>
  );
}
