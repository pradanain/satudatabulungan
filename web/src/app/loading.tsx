import { PortalHeroSkeleton } from "@/components/portal/portal-loading-shell";
import { PortalPageShell } from "@/components/portal/portal-page-shell";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PortalPageShell activeMenu="beranda">
      <PortalHeroSkeleton />

      <div className="-mt-1 grid items-stretch gap-3 lg:grid-cols-[1fr_auto]">
        <Skeleton className="h-12 w-full rounded-[24px] bg-white border border-(--color-border) lg:h-14" />
        <Skeleton className="h-12 w-24 rounded-2xl lg:h-14" />
      </div>

      <section
        className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
        aria-busy="true"
        aria-label="Memuat statistik portal"
      >
        {Array.from({ length: 5 }).map((_, index) => (
          <Card
            key={`stat-skeleton-${index + 1}`}
            className="rounded-[24px] border-(--color-border) bg-white p-4 shadow-[0_10px_22px_rgba(33,41,52,0.08)]"
          >
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="size-10 rounded-xl" />
              <Skeleton className="h-1.5 w-14 rounded-full" />
            </div>
            <div className="mt-4 space-y-2.5">
              <Skeleton className="h-9 w-20" />
              <Skeleton className="h-3.5 w-28" />
            </div>
          </Card>
        ))}
      </section>

      <section className="space-y-4 pt-2" aria-label="Memuat topik data">
        <div className="flex flex-col items-center gap-2.5">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-1.5 w-19 rounded-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card
              key={`topic-skeleton-${index + 1}`}
              className="min-h-[170px] rounded-3xl border-(--color-border) bg-white p-5 shadow-[0_10px_22px_rgba(33,41,52,0.08)]"
            >
              <div className="flex items-start justify-between">
                <Skeleton className="size-11 rounded-2xl" />
                <Skeleton className="size-5 rounded-md" />
              </div>
              <div className="mt-6 space-y-2.5">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-7 w-14" />
              </div>
            </Card>
          ))}
        </div>
      </section>
    </PortalPageShell>
  );
}
