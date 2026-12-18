import { TemplateManager } from '@/components/rx/template-manager';
import { requirePagePermission } from '@/server/auth/page-session';

/** Rx templates / "Rx sets" (OPD-08): list, put on the sheet, take out of use. */
export default async function Page() {
  await requirePagePermission('rx.template.manage');
  return <TemplateManager />;
}
