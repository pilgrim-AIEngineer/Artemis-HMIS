'use client';

import { Button } from '@hmis/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@hmis/ui/components/dialog';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useSession } from '@/components/auth/session-provider';
import { isTyping, useShortcut } from '@/lib/use-shortcut';

/**
 * `Esc` on an entry form: the first press leaves the field being typed in, the next goes back to
 * `href`, asking first when the user has changed something (docs/05 §1.9). Does nothing while the
 * screen is locked; an open dialog keeps its own Esc.
 */
export function BackOnEsc({ href, isChanged }: { href: string; isChanged: () => boolean }) {
  const t = useTranslations('common');
  const router = useRouter();
  const { locked } = useSession();
  const [asking, setAsking] = useState(false);
  /** Where the user was when pressing Esc, so that "Keep typing" puts the cursor back there. */
  const lastFocus = useRef<HTMLElement | null>(null);
  const keepButton = useRef<HTMLButtonElement>(null);

  useShortcut(
    'Escape',
    () => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && el !== document.body) lastFocus.current = el;
      if (isTyping(el)) el.blur();
      else if (isChanged()) setAsking(true);
      else router.push(href);
    },
    !locked,
  );

  return (
    <Dialog open={asking && !locked} onOpenChange={setAsking}>
      <DialogContent
        closeLabel={t('close')}
        className="max-w-lg"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          keepButton.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          lastFocus.current?.focus();
        }}
      >
        <DialogTitle>{t('discard.title')}</DialogTitle>
        <DialogDescription>{t('discard.help')}</DialogDescription>
        <div className="flex flex-wrap justify-end gap-3">
          <Button ref={keepButton} type="button" variant="outline" onClick={() => setAsking(false)}>
            {t('discard.keep')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setAsking(false);
              router.push(href);
            }}
          >
            {t('discard.confirm')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
