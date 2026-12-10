import { PortalHeroSkeleton } from "@/components/portal/portal-loading-shell";
import { PortalPageShell } from "@/components/portal/portal-page-shell";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PortalPageShell activeMenu="dataset">
      <PortalHeroSkeleton compact />

      <div className="grid items-stretch gap-3 lg:grid-cols-[1fr_auto]">
        <Skeleton className="h-12 w-full rounded-[24px] border border-(--color-border) bg-white lg:h-14" />
        <Skeleton className="h-12 w-24 rounded-2xl lg:h-14" />
      </div>

      <section
        className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]"
        aria-busy="true"
        aria-label="Memuat katalog dataset"
      >
        <aside className="hidden lg:block">
          <Card className="p-5">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="mt-2 h-4 w-full" />
            <Skeleton className="mt-1.5 h-4 w-4/5" />
            <div className="mt-6 space-y-5">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={`filter-skeleton-${index + 1}`} className="space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-11 w-full rounded-2xl" />
                </div>
              ))}
              <div className="flex gap-3 pt-2">
                <Skeleton className="h-11 flex-1 rounded-2xl" />
                <Skeleton className="h-11 flex-1 rounded-2xl" />
              </div>
            </div>
          </Card>
        </aside>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-4 w-72 max-w-full" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-10 w-36 rounded-xl" />
              <Skeleton className="h-10 w-28 rounded-xl" />
            </div>
          </div>

          <div className="mt-5 space-y-3.5">
            {Array.from({ length: 5 }).map((_, index) => (
              <Card
                key={`dataset-card-skeleton-${index + 1}`}
                className="overflow-hidden border-[#d2d9e4] bg-white p-5 shadow-none"
              >
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <Skeleton className="h-6 w-24 rounded-full" />
                    <Skeleton className="h-6 w-14 rounded-full" />
                  </div>
                  <Skeleton className="h-6 w-4/5" />
                  <Skeleton className="h-4 w-full" />
                  <div className="flex flex-wrap gap-4 pt-1">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-4 w-52" />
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
