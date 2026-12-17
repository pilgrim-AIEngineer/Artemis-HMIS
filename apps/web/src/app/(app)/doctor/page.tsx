import { doctorProfile, encounter, prescription } from '@hmis/db/schema';
import { Button } from '@hmis/ui/components/button';
import { and, count, eq, inArray } from 'drizzle-orm';
import { ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { QueueBoard } from '@/components/queue/queue-board';
import { requirePagePermission } from '@/server/auth/page-session';
import { getDb } from '@/server/db';

/** Doctor home: the doctor room's queue (REG-04) and the Rx verification queue (OPD-02). */
export default async function Page() {
  const auth = await requirePagePermission('patient.view');
  const t = await getTranslations('rx.verify');
  const db = getDb();
  // A signed-in doctor opens on their own column and sees how many typed Rx wait for them
  // (the same filter as the verification queue: restricted visits never count here).
  const own = await db
    .select({ id: doctorProfile.id })
    .from(doctorProfile)
    .where(
      and(eq(doctorProfile.facilityId, auth.facilityId), eq(doctorProfile.userId, auth.userId)),
    );
  const canVerify = auth.permissions.has('rx.verify');
  const [toCheck] =
    canVerify && own.length > 0
      ? await db
          .select({ n: count() })
          .from(prescription)
          .innerJoin(encounter, eq(encounter.id, prescription.encounterId))
          .where(
            and(
              eq(prescription.facilityId, auth.facilityId),
              inArray(
                prescription.doctorId,
                own.map((o) => o.id),
              ),
              eq(prescription.needsVerification, true),
              eq(prescription.status, 'final'),
              eq(encounter.isRestricted, false),
            ),
          )
      : [];
  const pending = toCheck?.n ?? 0;
  return (
    <QueueBoard
      mode="room"
      ownDoctorId={own[0]?.id ?? null}
      headerActions={
        canVerify && (
          <Button asChild variant="outline">
            <Link href="/doctor/verify">
              <ClipboardCheck aria-hidden />
              {t('title')}
              {pending > 0 && (
                <span className="ml-1 rounded-full bg-primary px-2 py-0.5 text-sm font-semibold text-primary-foreground tabular-nums">
                  {pending}
                </span>
              )}
            </Link>
          </Button>
        )
      }
    />
  );
}
