import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

interface PanelProps {
  title: string
  count?: number
  action?: ReactNode
  headerAddon?: ReactNode
  children: ReactNode
  className?: string
}

export function Panel({
  title,
  count,
  action,
  headerAddon,
  children,
  className,
}: PanelProps) {
  return (
    <section
      className={cn(
        "overflow-hidden rounded-[10px] border border-line bg-card",
        className,
      )}
    >
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-heading font-semibold tracking-[-0.015em] text-foreground">
            {title}
          </h2>
          {typeof count === "number" && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-line bg-paper px-1 font-mono text-label leading-none text-ink-soft">
              {count}
            </span>
          )}
          {headerAddon}
        </div>
        {action}
      </header>
      <div className="border-t border-line">{children}</div>
    </section>
  )
}
