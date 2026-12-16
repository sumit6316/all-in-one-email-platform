import { useEffect, useState } from "react"
import { Activity, Loader2, Menu, Pause, Play, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GlobalSearch } from "@/components/layout/global-search"
import { NotificationsMenu } from "@/components/layout/notifications-menu"
import { UserMenu } from "@/components/layout/user-menu"
import type { UserMenuAccount } from "@/components/layout/user-menu"
import type { AuthMembership } from "@/types/auth"
import { getNavItem, type SectionId } from "@/config/navigation"
import { useDashboard } from "@/hooks/use-dashboard"
import { cn } from "@/lib/utils"

interface AppHeaderProps {
  section: SectionId
  onNavigate: (section: SectionId) => void
  onOpenMenu: () => void
  onOpenPipelineTrace: () => void
  account?: UserMenuAccount
  memberships: AuthMembership[]
  activeTenantId: string | null
  onSelectTenant: (tenantId: string) => Promise<void>
  onLogout?: () => void | Promise<void>
}

export function AppHeader({
  section,
  onNavigate,
  onOpenMenu,
  onOpenPipelineTrace,
  account,
  memberships,
  activeTenantId,
  onSelectTenant,
  onLogout,
}: AppHeaderProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [pauseError, setPauseError] = useState<string | null>(null)
  const { snapshot, isUpdatingSystem, setSendingPaused, pipelineConnectionStatus, isSimulatingInbound, pipelineEvents } = useDashboard()
  const currentSection = getNavItem(section)
  const isPaused = snapshot?.system.state === "paused"

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setSearchOpen((current) => !current)
      }
    }

    window.addEventListener("keydown", onKeyDown)

    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const handlePauseToggle = async () => {
    if (!snapshot || isUpdatingSystem) return
    setPauseError(null)

    try {
      await setSendingPaused(!isPaused)
    } catch (error) {
      setPauseError(error instanceof Error ? error.message : "Could not update sending state.")
    }
  }

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line bg-background">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center gap-2 px-4 sm:px-6 lg:px-8">
          <Button
            variant="ghost"
            size="icon"
            className="-ml-1 rounded-lg text-ink-soft hover:bg-accent hover:text-foreground lg:hidden"
            onClick={onOpenMenu}
            aria-label="Open navigation"
          >
            <Menu className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
          </Button>

          <h1 className="min-w-0 truncate text-[18px] font-semibold tracking-[-0.015em] text-foreground">
            {currentSection.label}
          </h1>

          <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-keyshortcuts="Control+K Meta+K"
              className="hidden h-9 w-[248px] items-center gap-2 rounded-lg border border-line bg-card px-2.5 text-left text-caption text-ink-placeholder transition-colors hover:border-[#cfcbc1] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none md:flex"
            >
              <Search
                className="size-4 shrink-0"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span>Search workspace…</span>
              <kbd className="ml-auto rounded-[4px] border border-line bg-paper px-1.5 py-0.5 font-mono text-label leading-none text-ink-soft">
                ⌘K
              </kbd>
            </button>

            <Button
              variant="ghost"
              size="icon"
              className="rounded-lg text-ink-soft hover:bg-accent hover:text-foreground md:hidden"
              onClick={() => setSearchOpen(true)}
              aria-label="Search workspace"
              aria-keyshortcuts="Control+K Meta+K"
            >
              <Search
                className="size-4"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={onOpenPipelineTrace}
              className="h-9 gap-2 rounded-lg border-line bg-card px-2.5 text-caption font-medium text-ink-soft hover:bg-accent hover:text-foreground sm:px-3"
              aria-label="Open live agent trace and simulator"
              title="Live agent trace and inbound simulator"
            >
              <span className="relative flex size-4 items-center justify-center">
                <Activity className="size-4" strokeWidth={1.8} aria-hidden="true" />
                {(pipelineConnectionStatus === "connected" || isSimulatingInbound || pipelineEvents[pipelineEvents.length - 1]?.status === "running") ? (
                  <span className="absolute -top-0.5 -right-0.5 flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-sage opacity-60" />
                    <span className="relative inline-flex size-2 rounded-full bg-sage-strong" />
                  </span>
                ) : null}
              </span>
              <span className="hidden xl:inline">Live Agent Trace</span>
              <span className="hidden lg:inline xl:hidden">Trace</span>
            </Button>

            <div className="flex items-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handlePauseToggle()}
                disabled={!snapshot || isUpdatingSystem}
                aria-pressed={isPaused}
                aria-label={isPaused ? "Resume all sending" : "Pause all sending"}
                title={pauseError ?? (isPaused
                  ? "Resume outbound sending, follow-ups, and automation"
                  : "Pause outbound sending, follow-ups, and automation")}
                className={cn(
                  "h-9 gap-1.5 rounded-lg border-line bg-card px-2.5 text-caption font-medium sm:px-3",
                  isPaused
                    ? "text-gold-strong hover:bg-gold-soft/50"
                    : "text-ink-soft hover:bg-accent hover:text-foreground",
                )}
              >
                {isUpdatingSystem ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : isPaused ? (
                  <Play className="size-4" strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Pause className="size-4" strokeWidth={1.8} aria-hidden="true" />
                )}
                <span className="hidden lg:inline">
                  {isPaused ? "Resume sending" : "Pause sending"}
                </span>
              </Button>
              <span aria-live="polite" className="sr-only">
                {snapshot?.system.state === "error"
                  ? "Agent status is error."
                  : pauseError ?? (isPaused
                  ? "Outbound sending, follow-ups, and automation are paused."
                  : "Outbound sending, follow-ups, and automation are active.")}
              </span>
            </div>

            <NotificationsMenu />

            <div className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

            <UserMenu
              onNavigate={onNavigate}
              account={account}
              memberships={memberships}
              activeTenantId={activeTenantId}
              onSelectTenant={onSelectTenant}
              onLogout={onLogout}
            />
          </div>
        </div>
      </header>

      <GlobalSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onNavigate={onNavigate}
      />
    </>
  )
}
