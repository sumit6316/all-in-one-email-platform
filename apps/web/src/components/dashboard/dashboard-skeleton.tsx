import { Skeleton } from "@/components/ui/skeleton"

function PanelSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-card">
      <div className="flex h-12 items-center justify-between px-4 sm:px-5">
        <Skeleton className="h-4 w-32 bg-muted/80" />
        <Skeleton className="h-3 w-14 bg-muted/60" />
      </div>
      <div className="border-t border-line">
        {Array.from({ length: rows }).map((_, index) => (
          <div
            key={index}
            className="flex items-center gap-3 border-b border-line px-4 py-3.5 last:border-b-0 sm:px-5"
          >
            <Skeleton className="size-8 shrink-0 rounded-full bg-muted/80" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3 w-2/5 bg-muted/80" />
              <Skeleton className="h-3 w-4/5 bg-muted/60" />
            </div>
            <Skeleton className="h-3 w-10 bg-muted/50" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function DashboardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="space-y-6"
    >
      <span className="sr-only">Loading dashboard</span>

      <div aria-hidden="true">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Skeleton className="h-2.5 w-52 bg-muted/75" />
            <Skeleton className="mt-3 h-8 w-64 bg-muted/80" />
            <Skeleton className="mt-2.5 h-3 w-80 max-w-full bg-muted/60" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="size-8 rounded-lg bg-muted/70" />
            <Skeleton className="h-8 w-32 rounded-lg bg-muted/80" />
          </div>
        </div>

        <div className="mt-6 overflow-hidden rounded-[10px] border border-line bg-card">
          <div className="grid grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className={`p-4 sm:p-5 ${
                  index % 2 !== 0 ? "border-l border-line" : ""
                } ${index >= 2 ? "border-t border-line lg:border-t-0" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <Skeleton className="h-3 w-24 bg-muted/70" />
                  <Skeleton className="h-5 w-16 bg-muted/40" />
                </div>
                <Skeleton className="mt-3 h-8 w-24 bg-muted/80" />
                <Skeleton className="mt-2 h-3 w-28 bg-muted/50" />
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-5">
            <PanelSkeleton />
            <PanelSkeleton rows={5} />
          </div>
          <div className="space-y-5">
            <div className="overflow-hidden rounded-[10px] border border-line bg-card">
              <div className="flex h-12 items-center justify-between px-4 sm:px-5">
                <Skeleton className="h-4 w-28 bg-muted/80" />
                <Skeleton className="h-4 w-14 bg-muted/50" />
              </div>
              <div className="space-y-4 border-t border-line p-4 sm:p-5">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-9 rounded-lg bg-muted/80" />
                  <div className="space-y-2">
                    <Skeleton className="h-3 w-20 bg-muted/80" />
                    <Skeleton className="h-2.5 w-28 bg-muted/50" />
                  </div>
                </div>
                <Skeleton className="h-1.5 w-full bg-muted/60" />
                <Skeleton className="h-14 w-full bg-muted/40" />
                <Skeleton className="h-14 w-full bg-muted/40" />
                <Skeleton className="h-8 w-full rounded-lg bg-muted/70" />
              </div>
            </div>
            <PanelSkeleton rows={3} />
          </div>
        </div>
      </div>
    </div>
  )
}
