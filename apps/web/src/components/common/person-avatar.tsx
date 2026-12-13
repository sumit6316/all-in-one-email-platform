import { cn } from "@/lib/utils"

export type PersonTone = "sage" | "clay" | "gold" | "neutral"

const toneClasses: Record<PersonTone, string> = {
  sage: "bg-sage-soft text-sage-strong",
  clay: "bg-clay-soft text-clay-strong",
  gold: "bg-gold-soft text-gold-strong",
  neutral: "bg-muted text-ink-soft",
}

interface PersonAvatarProps {
  initials: string
  tone?: PersonTone
  size?: "sm" | "md"
  className?: string
}

export function PersonAvatar({
  initials,
  tone = "neutral",
  size = "sm",
  className,
}: PersonAvatarProps) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full text-[13px] font-semibold tracking-[0.02em] ring-1 ring-ink/[0.04]",
        size === "sm" ? "size-8" : "size-9",
        toneClasses[tone],
        className,
      )}
      aria-hidden="true"
    >
      {initials}
    </span>
  )
}
