import { useState } from "react"
import { Check, ChevronDown, LogOut, Settings, Waypoints } from "lucide-react"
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
import type { AuthMembership } from "@/types/auth"

interface UserMenuProps {
  onNavigate: (section: SectionId) => void
  account?: UserMenuAccount
  memberships: AuthMembership[]
  activeTenantId: string | null
  onSelectTenant: (tenantId: string) => Promise<void>
  onLogout?: () => void | Promise<void>
}

export interface UserMenuAccount {
  name: string
  email: string
  role: string
  workspace: string
}

export function UserMenu({
  onNavigate,
  account,
  memberships,
  activeTenantId,
  onSelectTenant,
  onLogout,
}: UserMenuProps) {
  const [switchingTenantId, setSwitchingTenantId] = useState<string | null>(null)
  const [tenantSwitchError, setTenantSwitchError] = useState<string | null>(null)
  const name = account?.name ?? currentUser.name
  const email = account?.email ?? currentUser.email
  const role = account?.role ?? currentUser.role
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-9 gap-2 rounded-lg px-1.5 hover:bg-accent"
          aria-label={`Account menu for ${name}`}
        >
          <PersonAvatar initials={account ? initials : currentUser.initials} tone="sage" />
          <span className="hidden text-left xl:block">
            <span className="block text-caption leading-tight font-medium text-foreground">
              {name}
            </span>
            <span className="mt-0.5 block text-meta leading-tight text-ink-muted">
              {role}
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
            {name}
          </span>
          <span className="mt-0.5 block truncate text-meta font-normal text-ink-soft">
            {email}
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
        {memberships.length > 1 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="px-2 py-1.5 text-meta text-ink-muted">
              Switch workspace
            </DropdownMenuLabel>
            {memberships.map((membership) => {
              const isActive = membership.tenant.id === activeTenantId
              return (
                <DropdownMenuItem
                  key={membership.id}
                  className="gap-2 px-2 py-2 text-caption"
                  disabled={Boolean(switchingTenantId) || isActive}
                  onSelect={() => {
                    setTenantSwitchError(null)
                    setSwitchingTenantId(membership.tenant.id)
                    void onSelectTenant(membership.tenant.id)
                      .catch((error: unknown) => {
                        setTenantSwitchError(
                          error instanceof Error ? error.message : "Workspace switch failed.",
                        )
                      })
                      .finally(() => setSwitchingTenantId(null))
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{membership.tenant.name}</span>
                  {isActive ? <Check className="size-3.5 text-sage-strong" aria-label="Current workspace" /> : null}
                </DropdownMenuItem>
              )
            })}
            {tenantSwitchError ? (
              <p className="px-2 py-1.5 text-meta text-destructive" role="alert">
                {tenantSwitchError}
              </p>
            ) : null}
          </>
        ) : null}
        {onLogout ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 px-2 py-2 text-caption text-destructive"
              onSelect={() => void onLogout()}
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              Sign out
            </DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
          {account ? `${account.workspace} · ${role}` : `${currentUser.workspace} · ${currentUser.plan}`}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
