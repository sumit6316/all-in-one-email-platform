import { useState } from "react"
import { ArrowRight, LoaderCircle, LogOut } from "lucide-react"
import { BrandMark } from "@/components/common/brand"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/providers/auth-context"

export function TenantSelectionPage() {
  const auth = useAuth()
  const [selectingTenantId, setSelectingTenantId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function selectTenant(tenantId: string) {
    setSelectingTenantId(tenantId)
    setError(null)
    try {
      await auth.selectTenant(tenantId)
    } catch (selectionError) {
      setError(
        selectionError instanceof Error
          ? selectionError.message
          : "Could not select this workspace. Please try again.",
      )
    } finally {
      setSelectingTenantId(null)
    }
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
      <section className="w-full max-w-[480px]">
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <BrandMark />
          <span className="text-[20px] font-semibold tracking-[-0.03em] text-foreground">Relay</span>
        </div>
        <div className="rounded-2xl border border-line bg-card p-6 shadow-[0_12px_40px_rgba(36,37,34,0.07)] sm:p-8">
          <p className="mb-2 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
            Workspace access
          </p>
          <h1 className="text-display font-semibold tracking-[-0.03em] text-foreground">
            Choose a workspace
          </h1>
          <p className="mt-2 text-body text-ink-soft">
            Select the tenant whose data you want to open.
          </p>

          {error ? (
            <p className="mt-5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {auth.memberships.length > 0 ? (
            <ul className="mt-6 space-y-2">
              {auth.memberships.map((membership) => {
                const isSelecting = selectingTenantId === membership.tenant.id
                return (
                  <li key={membership.id}>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-auto min-h-16 w-full justify-between px-4 py-3 text-left"
                      disabled={selectingTenantId !== null}
                      onClick={() => void selectTenant(membership.tenant.id)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-body font-medium text-foreground">
                          {membership.tenant.name}
                        </span>
                        <span className="mt-0.5 block text-meta font-normal text-ink-muted">
                          {membership.role.name}
                        </span>
                      </span>
                      {isSelecting ? (
                        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <ArrowRight className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="mt-6 rounded-lg border border-line bg-background p-4 text-caption text-ink-soft">
              This account has no active workspace memberships. Contact your workspace administrator.
            </p>
          )}

          <Button
            type="button"
            variant="ghost"
            className="mt-5 w-full"
            onClick={() => void auth.logout()}
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </section>
    </main>
  )
}
