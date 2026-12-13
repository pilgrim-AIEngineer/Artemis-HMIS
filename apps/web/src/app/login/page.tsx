import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LoginFlow, type LoginStep } from '@/components/auth/login-flow';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { getPageSession } from '@/server/auth/page-session';

const NOTICES = ['pinLockedOut', 'signedOut'] as const;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await getPageSession();
  if (auth && (auth.state === 'active' || auth.state === 'locked')) redirect('/');
  const step: LoginStep =
    auth?.state === 'mfa_pending'
      ? 'totp'
      : auth?.state === 'password_change'
        ? 'password'
        : 'credentials';
  const raw = (await searchParams).notice;
  const notice = NOTICES.find((n) => n === raw) ?? null;
  const t = await getTranslations('app');
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside
        aria-hidden
        className="relative hidden overflow-hidden bg-[oklch(0.3_0.11_268)] text-white lg:flex lg:flex-col lg:justify-between lg:p-12"
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              'radial-gradient(60rem 40rem at 0% 0%, oklch(0.55 0.2 266 / 0.9), transparent 60%), radial-gradient(40rem 30rem at 100% 100%, oklch(0.6 0.15 200 / 0.6), transparent 60%)',
          }}
        />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              'linear-gradient(to right, white 1px, transparent 1px), linear-gradient(to bottom, white 1px, transparent 1px)',
            backgroundSize: '44px 44px',
          }}
        />
        <div className="relative flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-white/15 text-lg font-bold ring-1 ring-white/25 backdrop-blur">
            {t('name').slice(0, 1)}
          </span>
          <span className="text-xl font-semibold tracking-tight">{t('name')}</span>
        </div>
        <p className="relative max-w-sm text-3xl leading-snug font-semibold tracking-tight text-balance">
          {t('title')}
        </p>
      </aside>
      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center justify-between gap-4 px-6 py-4 lg:justify-end">
          <span className="flex items-center gap-2.5 lg:hidden">
            <span
              aria-hidden
              className="grid size-8 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
            >
              {t('name').slice(0, 1)}
            </span>
            <span className="text-lg font-semibold tracking-tight">{t('name')}</span>
          </span>
          <LocaleSwitcher />
        </header>
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 pb-16">
          <p className="mb-6 text-center text-lg text-muted-foreground lg:sr-only">{t('title')}</p>
          <LoginFlow initialStep={step} notice={notice} />
        </main>
      </div>
    </div>
  );
}
