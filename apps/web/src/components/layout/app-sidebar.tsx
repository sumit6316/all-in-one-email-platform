import { X } from "lucide-react"
import { Brand } from "@/components/common/brand"
import { StatusDot } from "@/components/common/status-dot"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { navigationGroups, type SectionId } from "@/config/navigation"
import { useDashboard } from "@/hooks/use-dashboard"
import { cn } from "@/lib/utils"

interface SidebarContentProps {
  activeSection: SectionId
  pendingAlertCount: number
  onNavigate?: () => void
  onClose?: () => void
}

function WorkspaceCard() {
  return (
    <div className="mx-3 mt-4 flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
      <span className="grid size-7 shrink-0 place-items-center rounded-[6px] bg-clay/15 text-[13px] font-semibold text-[#EDA17E]">
        V
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-caption leading-tight font-medium text-white/90">
          Vestra Labs
        </p>
        <p className="mt-0.5 text-meta leading-tight text-white/65">
          Outreach workspace
        </p>
      </div>
      <span className="rounded-[4px] border border-white/[0.09] px-1.5 py-0.5 font-mono text-label uppercase tracking-[0.08em] text-white/65">
        Scale
      </span>
    </div>
  )
}

function SidebarNav({
  activeSection,
  pendingAlertCount,
  onNavigate,
}: SidebarContentProps) {
  return (
    <nav aria-label="Primary navigation" className="px-3">
      <div className="space-y-5">
        {navigationGroups.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-2.5 font-mono text-label uppercase tracking-[0.12em] text-white/65">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon
                const isActive = item.id === activeSection
                const badgeValue =
                  item.badge === "pending-alerts"
                    ? pendingAlertCount
                    : item.badge

                return (
                  <li key={item.id}>
                    <a
                      href={`#/${item.id}`}
                      onClick={onNavigate}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "group relative flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body font-medium transition-colors",
                        isActive
                          ? "bg-white/[0.065] text-[#F7F6F2]"
                          : "text-white/70 hover:bg-white/[0.04] hover:text-white",
                      )}
                    >
                      {isActive && (
                        <span
                          className="absolute top-1/2 left-0 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-clay"
                          aria-hidden="true"
                        />
                      )}
                      <Icon
                        className={cn(
                          "size-[17px] shrink-0 transition-colors",
                          isActive
                            ? "text-clay"
                            : "text-white/65 group-hover:text-white/75",
                        )}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                      {badgeValue ? (
                        <span
                          className={cn(
                            "ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] px-1 font-mono text-label leading-none tabular-nums",
                            item.badge === "pending-alerts"
                              ? "bg-clay/15 text-[#EDA17E]"
                              : "bg-white/[0.08] text-white/75",
                          )}
                        >
                          {badgeValue}
                        </span>
                      ) : null}
                    </a>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  )
}

function AgentMiniCard() {
  const { snapshot } = useDashboard()
  const system = snapshot?.system
  const isPaused = system?.state === "paused"
  const isError = system?.state === "error"
  const sentPercentage = system
    ? Math.min(100, Math.round((system.sentToday / system.dailyCap) * 100))
    : 0

  return (
    <div className="rounded-lg border border-white/[0.07] bg-white/[0.03] p-3">
      <div className="flex items-center gap-2">
        <StatusDot
          tone={!system ? "neutral" : isError ? "clay" : isPaused ? "gold" : "sage"}
          pulse={Boolean(system) && !isPaused && !isError}
        />
        <span className="text-caption font-medium text-white/90">
          {!system
            ? "Connecting to agent…"
            : isError
              ? "Agent error"
              : isPaused
                ? "Sending paused"
                : "Agent running"}
        </span>
        <span className="ml-auto font-mono text-label text-white/65">
          {system ? `v${system.agentVersion}` : "—"}
        </span>
      </div>
      <p className="mt-1 text-meta leading-relaxed text-white/65">
        {!system
          ? "Waiting for system status"
          : isPaused
            ? "Automated sends are stopped"
            : `${system.sentToday} of ${system.dailyCap} sends used today`}
      </p>
      <div
        className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[0.08]"
        aria-hidden="true"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500",
            isPaused ? "bg-gold" : "bg-clay",
          )}
          style={{ width: `${sentPercentage}%` }}
        />
      </div>
    </div>
  )
}

function SidebarContent({
  activeSection,
  pendingAlertCount,
  onNavigate,
  onClose,
}: SidebarContentProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-sidebar-border px-5">
        <Brand />
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            className="text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      <WorkspaceCard />

      <div className="mt-6 min-h-0 flex-1 overflow-y-auto pb-4 [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
        <SidebarNav
          activeSection={activeSection}
          pendingAlertCount={pendingAlertCount}
          onNavigate={onNavigate}
        />
      </div>

      <div className="shrink-0 border-t border-sidebar-border p-3">
        <AgentMiniCard />
        <div className="mt-2 flex items-center justify-between px-1 font-mono text-label uppercase tracking-[0.12em] text-white/55">
          <span>Relay</span>
          <span>Preview build</span>
        </div>
      </div>
    </div>
  )
}

export function DesktopSidebar({
  activeSection,
  pendingAlertCount,
}: Pick<SidebarContentProps, "activeSection" | "pendingAlertCount">) {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] border-r border-sidebar-border bg-sidebar lg:block">
      <SidebarContent
        activeSection={activeSection}
        pendingAlertCount={pendingAlertCount}
      />
    </aside>
  )
}

interface MobileSidebarProps extends SidebarContentProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function MobileSidebar({
  open,
  onOpenChange,
  activeSection,
  pendingAlertCount,
}: MobileSidebarProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        showCloseButton={false}
        className="w-[280px] gap-0 border-r-sidebar-border bg-sidebar p-0 sm:max-w-[280px]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription>
            Relay workspace navigation and agent status.
          </SheetDescription>
        </SheetHeader>
        <SidebarContent
          activeSection={activeSection}
          pendingAlertCount={pendingAlertCount}
          onNavigate={() => onOpenChange(false)}
          onClose={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  )
}
