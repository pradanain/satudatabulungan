import { InternalPageHeader } from "@/components/internal/internal-page-header";
import {
  InternalReviewBoard,
  type ApprovalQueueItem,
} from "@/components/internal/internal-review-board";
import { InternalShell } from "@/components/internal/internal-shell";
import { Badge } from "@/components/ui/badge";
import { getWorkflowItems } from "@/lib/services/workflow-service";
import {
  getCkanPublications,
  mapPortalDatasetToPublication,
} from "@/lib/services/ckan-portal-api";
import { requireInternalSession } from "@/lib/utils/internal-auth-server";
import { hasPermission } from "@/lib/utils/internal-auth";

export const dynamic = "force-dynamic";

function normalizeOrg(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export default async function InternalWorkflowPage() {
  const session = await requireInternalSession("review");
  const datasetItems = await getWorkflowItems(session);

  const [books, news, infographics] = await Promise.all([
    getCkanPublications("publikasi").catch(() => []),
    getCkanPublications("news").catch(() => []),
    getCkanPublications("infografis").catch(() => []),
  ]);

  const allPublications = [...books, ...news, ...infographics].map(
    mapPortalDatasetToPublication
  );

  const canViewAllContent = hasPermission(session, "content.view_all");
  const sessionOrgNorm = normalizeOrg(session.organizationName || "");

  const visiblePublications = canViewAllContent
    ? allPublications
    : allPublications.filter((pub) => {
        if (
          pub.organizationId === session.organizationId ||
          pub.createdByUserId === session.username
        ) {
          return true;
        }
        const pubOrgNorm = normalizeOrg(pub.organizationName || "");
        return Boolean(
          sessionOrgNorm &&
            pubOrgNorm &&
            (pubOrgNorm.includes(sessionOrgNorm) || sessionOrgNorm.includes(pubOrgNorm))
        );
      });

  const mappedDatasets: ApprovalQueueItem[] = datasetItems.map((item) => ({
    id: `dataset-${item.id}`,
    slug: item.slug,
    kind: "dataset",
    href: `/internal/datasets/${item.slug}`,
    title: item.title,
    organization: item.organization,
    status: item.status,
    lastUpdated: item.lastUpdated,
    resourceCount: item.resourceCount,
    notes: item.notes,
  }));

  const mappedPublications: ApprovalQueueItem[] = visiblePublications.map((pub) => {
    const kind =
      pub.type === "news"
        ? "news"
        : pub.type === "infographic"
          ? "infographic"
          : "digital_publication";
    const href =
      kind === "news"
        ? `/internal/berita/${pub.slug}`
        : kind === "infographic"
          ? `/internal/infografis/${pub.slug}`
          : `/internal/buku-digital/${pub.slug}`;
    return {
      id: `pub-${pub.id}`,
      slug: pub.slug,
      kind,
      href,
      title: pub.title,
      organization: pub.organizationName,
      status: pub.status,
      lastUpdated: pub.updatedAt || pub.createdAt,
      resourceCount: pub.fileUrl || pub.imageUrl ? 1 : 0,
    };
  });

  const combinedItems = [...mappedDatasets, ...mappedPublications].sort((a, b) =>
    (b.lastUpdated || "").localeCompare(a.lastUpdated || "")
  );

  const pendingCount = combinedItems.filter(
    (item) =>
      item.status === "Submitted" ||
      item.status === "Under Review" ||
      item.status === "Approved"
  ).length;

  return (
    <InternalShell session={session} activeKey="review">
      <InternalPageHeader
        title={session.role === "produsen" ? "Status Approval" : "Approval"}
        description={
          session.role === "produsen"
            ? "Pantau seluruh pengajuan dataset dan publikasi OPD Anda sebelum tayang di portal publik."
            : "Tinjau dan setujui pengajuan dataset maupun publikasi dari OPD dalam satu tempat."
        }
        badges={
          <>
            <Badge variant="outline">{combinedItems.length} total data</Badge>
            {pendingCount > 0 && (
              <Badge className="bg-blue-600 text-white hover:bg-blue-700">
                {pendingCount} Submitted
              </Badge>
            )}
          </>
        }
      />

      <InternalReviewBoard items={combinedItems} role={session.role} />
    </InternalShell>
  );
}
