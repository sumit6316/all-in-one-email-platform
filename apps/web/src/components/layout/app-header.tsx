import { useEffect, useState } from "react"
import { Menu, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GlobalSearch } from "@/components/layout/global-search"
import { NotificationsMenu } from "@/components/layout/notifications-menu"
import { UserMenu } from "@/components/layout/user-menu"
import { getNavItem, type SectionId } from "@/config/navigation"

interface AppHeaderProps {
  section: SectionId
  onNavigate: (section: SectionId) => void
  onOpenMenu: () => void
}

export function AppHeader({
  section,
  onNavigate,
  onOpenMenu,
}: AppHeaderProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const currentSection = getNavItem(section)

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

            <NotificationsMenu />

            <div className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

            <UserMenu onNavigate={onNavigate} />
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
