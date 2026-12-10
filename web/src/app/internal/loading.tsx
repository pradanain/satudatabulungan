import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="internal-page-bg py-6" aria-busy="true" aria-label="Memuat workspace internal">
      <div className="internal-shell space-y-5">
        <div className="internal-surface p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-8 w-64" />
              <Skeleton className="h-4 w-80 max-w-full" />
            </div>
            <Skeleton className="h-10 w-36 rounded-xl" />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card key={`internal-kpi-${index + 1}`} className="p-5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-3 h-8 w-16" />
              <Skeleton className="mt-2 h-3.5 w-36" />
            </Card>
          ))}
        </div>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
            <Skeleton className="h-10 w-64 rounded-xl" />
            <Skeleton className="h-10 w-40 rounded-xl" />
          </div>
          <div className="space-y-2.5">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={`internal-row-${index + 1}`} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
