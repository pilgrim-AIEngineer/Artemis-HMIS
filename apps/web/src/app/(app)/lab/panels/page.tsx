import { PanelManager } from '@/components/lab/panel-manager';
import { requirePagePermission } from '@/server/auth/page-session';

export default async function LabPanelsPage() {
  await requirePagePermission('lab.master.manage');
  return <PanelManager />;
}
