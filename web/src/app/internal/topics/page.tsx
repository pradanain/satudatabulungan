import { InternalPageHeader } from "@/components/internal/internal-page-header";
import { InternalShell } from "@/components/internal/internal-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { loadInternalPortalStore } from "@/lib/services/internal-store";
import { requireInternalSession } from "@/lib/utils/internal-auth-server";
import { TopicsTable } from "./topics-table";

export const dynamic = "force-dynamic";

export default async function InternalTopicsPage() {
  const session = await requireInternalSession("topics");
  const store = await loadInternalPortalStore();

  return (
    <InternalShell session={session} activeKey="topics">
      <InternalPageHeader
        title="Topik Dataset"
        description="Kelola topik, kode referensi, dan steward dataset untuk menjaga konsistensi master data."
        badges={<Badge variant="outline">{store.topics.length} topik</Badge>}
      />

      <Card className="flex flex-col shadow-sm border-[var(--color-border)]">
        <TopicsTable
          topics={store.topics}
          organizations={store.organizations}
          actionButton={
            <Badge variant="outline" className="border-slate-200 bg-slate-50 text-slate-600">
              Referensi Master Topik
            </Badge>
          }
        />
      </Card>
    </InternalShell>
  );
}
