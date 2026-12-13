import { alertKindMeta } from "@/config/alert-kinds"
import { cn } from "@/lib/utils"
import type { AlertKind } from "@/types/dashboard"

export function AlertKindBadge({
  kind,
  className,
}: {
  kind: AlertKind
  className?: string
}) {
  const meta = alertKindMeta[kind]
  const Icon = meta.icon

  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-label font-medium whitespace-nowrap",
        meta.badgeClassName,
        className,
      )}
    >
      <Icon className="size-3" strokeWidth={2} aria-hidden="true" />
      {meta.label}
    </span>
  )
}
