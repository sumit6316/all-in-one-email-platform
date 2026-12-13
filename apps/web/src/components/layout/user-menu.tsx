import { ChevronDown, Settings, Waypoints } from "lucide-react"
import { PersonAvatar } from "@/components/common/person-avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { SectionId } from "@/config/navigation"
import { currentUser } from "@/services/mock/workspace-service"

interface UserMenuProps {
  onNavigate: (section: SectionId) => void
}

export function UserMenu({ onNavigate }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-9 gap-2 rounded-lg px-1.5 hover:bg-accent"
          aria-label={`Account menu for ${currentUser.name}`}
        >
          <PersonAvatar initials={currentUser.initials} tone="sage" />
          <span className="hidden text-left xl:block">
            <span className="block text-caption leading-tight font-medium text-foreground">
              {currentUser.name}
            </span>
            <span className="mt-0.5 block text-meta leading-tight text-ink-muted">
              {currentUser.role}
            </span>
          </span>
          <ChevronDown
            className="hidden size-3.5 text-ink-soft xl:block"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        <DropdownMenuLabel className="px-2 py-2">
          <span className="block text-body font-medium text-foreground">
            {currentUser.name}
          </span>
          <span className="mt-0.5 block truncate text-meta font-normal text-ink-soft">
            {currentUser.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="gap-2 px-2 py-2 text-caption"
          onSelect={() => onNavigate("settings")}
        >
          <Settings className="size-3.5 text-ink-soft" aria-hidden="true" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem
          className="gap-2 px-2 py-2 text-caption"
          onSelect={() => onNavigate("agent")}
        >
          <Waypoints className="size-3.5 text-ink-soft" aria-hidden="true" />
          Agent configuration
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
          {currentUser.workspace} · {currentUser.plan}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
