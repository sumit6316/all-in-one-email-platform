import {
  CalendarCheck,
  FilePenLine,
  MessageCircle,
  UserMinus,
  type LucideIcon,
} from "lucide-react"
import type { PersonTone } from "@/components/common/person-avatar"
import type { AlertKind } from "@/types/dashboard"

export interface AlertKindMeta {
  label: string
  icon: LucideIcon
  badgeClassName: string
  avatarTone: PersonTone
}

export const alertKindMeta: Record<AlertKind, AlertKindMeta> = {
  interested: {
    label: "Interested",
    icon: MessageCircle,
    badgeClassName: "bg-sage-soft text-sage-strong",
    avatarTone: "sage",
  },
  meeting: {
    label: "Meeting request",
    icon: CalendarCheck,
    badgeClassName: "bg-clay-soft text-clay-strong",
    avatarTone: "clay",
  },
  approval: {
    label: "Approval needed",
    icon: FilePenLine,
    badgeClassName: "bg-gold-soft text-gold-strong",
    avatarTone: "gold",
  },
  "opt-out": {
    label: "Opt-out",
    icon: UserMinus,
    badgeClassName: "bg-muted text-ink-soft",
    avatarTone: "neutral",
  },
}
