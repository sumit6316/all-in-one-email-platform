import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  action?: ReactNode
  className?: string
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center px-6 py-10 text-center",
        className,
      )}
    >
      <span className="mb-3 grid size-9 place-items-center rounded-full border border-line bg-paper text-ink-soft">
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <p className="text-body-lg font-medium text-foreground">{title}</p>
      <p className="mt-1.5 max-w-[300px] text-caption leading-relaxed text-ink-soft">
        {description}
      </p>
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  )
}
