import type { ActiveMenu } from "@/components/portal/portal-header";
import { PortalPageShell } from "@/components/portal/portal-page-shell";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface PortalHeroSkeletonProps {
  compact?: boolean;
}

export function PortalHeroSkeleton({ compact = false }: PortalHeroSkeletonProps) {
  return (
    <section aria-label="Memuat bagian header halaman">
      <Card className="overflow-hidden rounded-[28px] border-(--color-border) bg-white p-0 shadow-[0_12px_28px_rgba(33,41,52,0.08)]">
        <div
          className={
            compact
              ? "grid min-h-56 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]"
              : "grid min-h-[220px] lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]"
          }
        >
          <div className="flex flex-col justify-center space-y-3 bg-[linear-gradient(96deg,#ffffff_0%,#fffefb_44%,#f9f5e9_78%,#f5efdd_100%)] px-6 py-6 sm:px-8 sm:py-7">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-10 w-3/4 max-w-md" />
            <Skeleton className="h-4 w-full max-w-lg" />
            <Skeleton className="h-4 w-4/5 max-w-md" />
            {!compact && (
              <div className="flex gap-3 pt-2">
                <Skeleton className="h-10 w-36 rounded-2xl" />
                <Skeleton className="h-10 w-36 rounded-2xl" />
              </div>
            )}
          </div>
          <aside className="relative min-h-40 bg-[#f3f6fb] lg:min-h-56">
            <Skeleton className="absolute right-6 top-6 h-20 w-44 rounded-2xl bg-white/90" />
            <Skeleton className="absolute bottom-0 right-8 h-36 w-28 rounded-t-2xl" />
          </aside>
        </div>
      </Card>
    </section>
  );
}

interface PortalCatalogLoadingShellProps {
  activeMenu?: ActiveMenu;
  cardCount?: number;
  columns?: 2 | 3;
}

export function PortalCatalogLoadingShell({
  activeMenu = "none",
  cardCount = 6,
  columns = 3,
}: PortalCatalogLoadingShellProps) {
  const gridClass =
    columns === 2 ? "mt-5 grid gap-4 md:grid-cols-2" : "mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3";

  return (
    <PortalPageShell activeMenu={activeMenu}>
      <PortalHeroSkeleton compact />

      <section aria-busy="true" aria-label="Memuat konten">
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-2.5">
              <Skeleton className="h-8 w-56" />
              <Skeleton className="h-4 w-80 max-w-full" />
            </div>
            <Skeleton className="h-10 w-44 rounded-xl" />
          </div>

          <div className={gridClass}>
            {Array.from({ length: cardCount }).map((_, index) => (
              <Card
                key={`portal-skeleton-card-${index + 1}`}
                className="overflow-hidden border-[#d2d9e4] bg-white p-5 shadow-none"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-6 w-24 rounded-full" />
                    <Skeleton className="h-6 w-14 rounded-full" />
                  </div>
                  <Skeleton className="h-6 w-5/6" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                  <div className="flex items-center gap-3 pt-2">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-4 w-32" />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </Card>
      </section>
    </PortalPageShell>
  );
}
