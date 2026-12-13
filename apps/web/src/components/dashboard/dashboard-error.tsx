import { RefreshCw, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"

interface DashboardErrorProps {
  message: string | null
  onRetry: () => void
}

export function DashboardError({ message, onRetry }: DashboardErrorProps) {
  return (
    <div
      role="alert"
      className="mx-auto mt-8 w-full max-w-md rounded-[10px] border border-line bg-card px-6 py-10 text-center sm:px-8"
    >
      <span className="mx-auto grid size-10 place-items-center rounded-[8px] bg-clay-soft text-clay-strong">
        <TriangleAlert
          className="size-[18px]"
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </span>
      <p className="mt-4 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
        Connection issue
      </p>
      <h2 className="mt-2 text-[22px] font-medium tracking-[-0.02em] text-foreground">
        Dashboard unavailable
      </h2>
      <p className="mx-auto mt-2 max-w-sm text-body leading-relaxed text-ink-soft">
        {message ??
          "We could not load your workspace data. Your data is safe — try again in a moment."}
      </p>
      <Button
        onClick={onRetry}
        className="mt-5 h-9 gap-1.5 rounded-lg bg-ink px-3 text-caption text-primary-foreground hover:bg-ink/90"
      >
        <RefreshCw className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
        Try again
      </Button>
    </div>
  )
}
