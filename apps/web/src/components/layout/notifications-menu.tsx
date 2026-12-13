import { useState } from "react"
import {
  Bell,
  CalendarCheck,
  FilePenLine,
  Hourglass,
  MessageCircle,
  ShieldCheck,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { formatRelativeShort } from "@/lib/format"
import { getWorkspaceNotifications } from "@/services/mock/workspace-service"
import type { NotificationKind } from "@/types/workspace"

const notificationIcons: Record<NotificationKind, typeof Bell> = {
  reply: MessageCircle,
  approval: FilePenLine,
  meeting: CalendarCheck,
  limit: Hourglass,
  deliverability: ShieldCheck,
}

const notificationIconClasses: Record<NotificationKind, string> = {
  reply: "bg-sage-soft text-sage-strong",
  approval: "bg-gold-soft text-gold-strong",
  meeting: "bg-clay-soft text-clay-strong",
  limit: "bg-muted text-ink-soft",
  deliverability: "bg-sage-soft text-sage-strong",
}

export function NotificationsMenu() {
  const [notifications, setNotifications] = useState(getWorkspaceNotifications)
  const [open, setOpen] = useState(false)
  const unreadCount = notifications.filter(
    (notification) => !notification.read,
  ).length

  const markAllRead = () => {
    setNotifications((current) =>
      current.map((notification) => ({ ...notification, read: true })),
    )
  }

  const markRead = (id: string) => {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id ? { ...notification, read: true } : notification,
      ),
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-8 rounded-lg text-ink-soft hover:bg-accent hover:text-foreground"
          aria-label={
            unreadCount > 0
              ? `Notifications, ${unreadCount} unread`
              : "Notifications"
          }
        >
          <Bell className="size-4" strokeWidth={1.75} aria-hidden="true" />
          {unreadCount > 0 && (
            <span
              className="absolute top-[7px] right-[8px] size-1.5 rounded-full bg-clay ring-2 ring-background"
              aria-hidden="true"
            />
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(392px,calc(100vw-2rem))] gap-0 p-0"
      >
        <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold">Notifications</h2>
            {unreadCount > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-[4px] bg-clay/10 px-1 font-mono text-label text-clay-strong">
                {unreadCount}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={markAllRead}
            disabled={unreadCount === 0}
            className="text-meta font-medium text-ink-soft transition-colors hover:text-foreground disabled:cursor-default disabled:text-muted-foreground/60"
          >
            {unreadCount === 0 ? "All read" : "Mark all read"}
          </button>
        </div>

        <div className="max-h-[340px] overflow-y-auto">
          <ul className="divide-y divide-line/80">
            {notifications.map((notification) => {
              const Icon = notificationIcons[notification.kind]

              return (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => markRead(notification.id)}
                    className={cn(
                      "flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-accent/55",
                      !notification.read && "bg-clay/[0.025]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
                        notificationIconClasses[notification.kind],
                      )}
                      aria-hidden="true"
                    >
                      <Icon className="size-3.5" strokeWidth={1.9} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="text-caption font-medium text-foreground">
                          {notification.title}
                        </span>
                        <span className="shrink-0 font-mono text-meta text-ink-muted">
                          {formatRelativeShort(notification.occurredAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-caption leading-relaxed text-ink-soft">
                        {notification.description}
                      </span>
                    </span>
                    {!notification.read && (
                      <span
                        className="mt-2 size-1.5 shrink-0 rounded-full bg-clay"
                        aria-label="Unread"
                      />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  )
}
