const numberFormatter = new Intl.NumberFormat("en-US")

const relativeFormatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
})

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

export function formatNumber(value: number): string {
  return numberFormatter.format(value)
}

export function formatLongDate(date: Date = new Date()): string {
  return dateFormatter.format(date)
}

export function formatTime(iso: string): string {
  return timeFormatter.format(new Date(iso))
}

export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso))
}

/** Compact relative label for tight UI, e.g. "12m", "2h", "3d". */
export function formatRelativeShort(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const diffMinutes = Math.max(0, Math.round(diffMs / 60_000))

  if (diffMinutes < 1) return "now"
  if (diffMinutes < 60) return `${diffMinutes}m`

  const diffHours = Math.round(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours}h`

  return `${Math.round(diffHours / 24)}d`
}

/** Relative label with a unit, e.g. "12 minutes ago". */
export function formatRelative(iso: string): string {
  const diffMs = new Date(iso).getTime() - Date.now()
  const diffMinutes = Math.round(diffMs / 60_000)

  if (Math.abs(diffMinutes) < 1) return "just now"
  if (Math.abs(diffMinutes) < 60) {
    return relativeFormatter.format(diffMinutes, "minute")
  }

  const diffHours = Math.round(diffMinutes / 60)
  if (Math.abs(diffHours) < 24) {
    return relativeFormatter.format(diffHours, "hour")
  }

  return relativeFormatter.format(Math.round(diffHours / 24), "day")
}

export function getGreeting(date: Date = new Date()): string {
  const hour = date.getHours()

  if (hour < 12) return "Good morning"
  if (hour < 18) return "Good afternoon"

  return "Good evening"
}

export function formatUpdatedAt(iso: string): string {
  const relative = formatRelative(iso)

  return relative === "just now" ? "Updated just now" : `Updated ${relative}`
}
