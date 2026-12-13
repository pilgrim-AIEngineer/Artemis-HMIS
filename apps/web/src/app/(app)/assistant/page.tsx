import { Button } from '@hmis/ui/components/button';
import { ArrowRight, Baby, ChevronRight, Layers, NotebookPen, Syringe } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { QueueBoard } from '@/components/queue/queue-board';
import { ScanToOpen } from '@/components/rx/transcription-list';
import { requirePagePermission } from '@/server/auth/page-session';

/**
 * Assistant home: the doctor room's queue (REG-04) with the Rx transcription entry on top
 * (OPD-02): scan the OPD sheet's QR, or open the "Seen — to transcribe" list.
 */
export default async function Page() {
  const auth = await requirePagePermission('patient.view');
  const t = await getTranslations('rx');
  const tAnc = await getTranslations('anc');
  const tPaeds = await getTranslations('paeds');
  const quick = [
    ...(auth.permissions.has('rx.template.manage')
      ? [
          {
            href: '/assistant/rx/templates',
            icon: Layers,
            title: t('tpl.manageLink'),
            hint: t('tpl.manageHint'),
          },
        ]
      : []),
    { href: '/assistant/anc', icon: Baby, title: tAnc('assistantLink'), hint: tAnc('deskHint') },
    {
      href: '/assistant/paeds',
      icon: Syringe,
      title: tPaeds('assistantLink'),
      hint: tPaeds('deskHint'),
    },
  ];
  return (
    <div className="space-y-8">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {auth.permissions.has('rx.transcribe') ? (
          <section
            aria-label={t('list.title')}
            className="flex flex-col justify-between gap-5 rounded-2xl border bg-card p-5 shadow-card"
          >
            <ScanToOpen />
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button asChild size="lg">
                <Link href="/assistant/rx">
                  <NotebookPen aria-hidden />
                  {t('list.title')}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
          </section>
        ) : (
          <div />
        )}
        <ul className="grid min-w-0 content-start gap-2">
          {quick.map(({ href, icon: Icon, title, hint }) => (
            <li key={href} className="min-w-0">
              <Link
                href={href}
                className="group flex min-h-16 pressable items-center gap-3.5 rounded-xl border bg-card px-4 py-3 shadow-card outline-none hover:border-primary/35 hover:shadow-raised focus-visible:ring-4 focus-visible:ring-ring/25"
              >
                <span
                  aria-hidden
                  className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/8 text-primary ring-1 ring-primary/15 ring-inset"
                >
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold tracking-tight">{title}</span>
                  <span className="block truncate text-sm text-muted-foreground">{hint}</span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-5 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-primary"
                />
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <QueueBoard mode="room" />
    </div>
  );
}
