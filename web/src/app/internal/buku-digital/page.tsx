import Link from "next/link";
import { Plus } from "lucide-react";
import { InternalPageHeader } from "@/components/internal/internal-page-header";
import { InternalShell } from "@/components/internal/internal-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  ensureLocalDataSyncedToCkan,
  getMergedInternalPublicationsForType,
} from "@/lib/services/ckan-local-sync-service";
import { getCkanPublications, mapPortalDatasetToPublication } from "@/lib/services/ckan-portal-api";
import { isSameOrgId } from "@/lib/services/internal-store";
import { requireInternalSession } from "@/lib/utils/internal-auth-server";
import { hasPermission } from "@/lib/utils/internal-auth";
import { formatCompactNumber } from "@/lib/utils/formatters";
import { PublicationTable } from "@/app/internal/publications/publication-table";
import {
  PublicationStatusTabs,
  type PublicationStatusTab,
  countByTab,
  filterByTab,
} from "@/app/internal/publications/publication-status-tabs";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function InternalBukuDigitalPage({ searchParams }: PageProps) {
  const rawParams = await searchParams;
  const tabParam = typeof rawParams.tab === "string" ? rawParams.tab : "semua";
  const activeTab: PublicationStatusTab =
    ["semua", "draft", "diajukan", "diperiksa", "published"].includes(tabParam)
      ? (tabParam as PublicationStatusTab)
      : "semua";

  const session = await requireInternalSession("bukuDigital");
  ensureLocalDataSyncedToCkan();

  let rawBooks = [] as Awaited<ReturnType<typeof getCkanPublications>>;
  let loadError: string | null = null;
  try {
    rawBooks = await getCkanPublications("publikasi");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    console.error(`[internal/buku-digital] gagal memuat publikasi dari CKAN: ${reason}`);
    loadError =
      "Backend CKAN sedang tidak aktif. Menampilkan data buku digital lokal yang akan otomatis tersinkron ke CKAN saat server CKAN aktif.";
  }

  const allBooks = await getMergedInternalPublicationsForType(
    "digital_publication",
    rawBooks.map(mapPortalDatasetToPublication),
  );
  const normalizeOrg = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const sessionOrgNorm = normalizeOrg(session.organizationName || "");
  const allFiltered =
    hasPermission(session, "content.view_all")
      ? allBooks
      : allBooks.filter((pub) => {
          if (
            isSameOrgId(pub.organizationId, session.organizationId) ||
            pub.createdByUserId === session.username ||
            pub.createdByUserId === session.userId
          ) {
            return true;
          }
          const pubOrgNorm = normalizeOrg(pub.organizationName || "");
          return Boolean(sessionOrgNorm && pubOrgNorm && (pubOrgNorm.includes(sessionOrgNorm) || sessionOrgNorm.includes(pubOrgNorm)));
        });

  const tabCounts = countByTab(allFiltered);
  const publications = filterByTab(allFiltered, activeTab);

  const canCreate =
    hasPermission(session, "digital_publication.create_own_opd") ||
    hasPermission(session, "content.manage_all");

  return (
    <InternalShell session={session} activeKey="bukuDigital">
      <InternalPageHeader
        title="Buku Digital"
        description="Kelola publikasi buku digital untuk portal publik."
        badges={
          allFiltered.length > 0 ? (
            <Badge variant="outline">{formatCompactNumber(allFiltered.length)} Buku Digital</Badge>
          ) : null
        }
      />

      <Card className="flex flex-col shadow-sm border-[var(--color-border)]">
        {loadError ? (
          <div className="border-b border-[var(--color-border)] bg-amber-50/80 px-4 py-3 text-sm text-amber-800">
            {loadError}
          </div>
        ) : null}

        <PublicationStatusTabs
          activeTab={activeTab}
          basePath="/internal/buku-digital"
          counts={tabCounts}
        />

        <PublicationTable
          publications={publications}
          session={session}
          actionButton={
            canCreate ? (
              <Button asChild size="sm" className="gap-1.5 bg-[var(--color-primary)] hover:bg-[#8f1717] text-white">
                <Link href="/internal/buku-digital/new">
                  <Plus className="size-4" />
                  Tambah Buku Digital
                </Link>
              </Button>
            ) : undefined
          }
        />
      </Card>
    </InternalShell>
  );
}

