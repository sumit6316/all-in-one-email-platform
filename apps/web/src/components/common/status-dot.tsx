import { cn } from "@/lib/utils"

export type StatusTone = "sage" | "gold" | "clay" | "neutral"

const toneClasses: Record<StatusTone, string> = {
  sage: "bg-sage",
  gold: "bg-gold",
  clay: "bg-clay",
  neutral: "bg-muted-foreground/50",
}

interface StatusDotProps {
  tone?: StatusTone
  pulse?: boolean
  className?: string
}

export function StatusDot({
  tone = "sage",
  pulse = false,
  className,
}: StatusDotProps) {
  return (
    <span
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        toneClasses[tone],
        pulse && "animate-status",
        className,
      )}
      aria-hidden="true"
    />
  )
}
