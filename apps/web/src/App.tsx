import { useEffect, useRef, useState } from "react"
import { motion, useReducedMotion } from "framer-motion"
import { AppHeader } from "@/components/layout/app-header"
import { DesktopSidebar, MobileSidebar } from "@/components/layout/app-sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { getNavItem } from "@/config/navigation"
import { useHashRoute } from "@/hooks/use-hash-route"
import { useDashboard } from "@/hooks/use-dashboard"
import { PipelineTraceDrawer } from "@/components/pipeline/pipeline-trace-drawer"
import { AgentConfigPage } from "@/pages/agent-config-page"
import { AnalyticsPage } from "@/pages/analytics-page"
import { ConversationsPage } from "@/pages/conversations-page"
import { LeadsPage } from "@/pages/leads-page"
import { KnowledgeBasePage } from "@/pages/knowledge-base-page"
import { EmailAccountsPage } from "@/pages/email-accounts-page"
import { OverviewPage } from "@/pages/overview-page"
import { SettingsPage } from "@/pages/settings-page"
import { DashboardProvider } from "@/providers/dashboard-provider"
import { AuthProvider } from "@/providers/auth-provider"
import { useAuth } from "@/providers/auth-context"
import { AuthPage } from "@/pages/auth-page"
import { TenantSelectionPage } from "@/pages/tenant-selection-page"
import { API_MODE } from "@/services/http-client"

function AppShell() {
  const auth = useAuth()
  const { section, navigate } = useHashRoute()
  const { pendingAlertCount } = useDashboard()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [pipelineOpen, setPipelineOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  const mainRef = useRef<HTMLElement>(null)
  const currentSection = getNavItem(section)

  useEffect(() => {
    document.title = `${currentSection.label} · Relay`
  }, [currentSection.label])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [section])

  const skipToContent = () => {
    mainRef.current?.focus()
    mainRef.current?.scrollIntoView({ block: "start" })
  }

  return (
    <div className="min-h-svh bg-background">
      <a
        href="#main-content"
        onClick={(event) => {
          event.preventDefault()
          skipToContent()
        }}
        className="sr-only rounded-md bg-ink px-3 py-2 text-caption font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>

      <DesktopSidebar
        activeSection={section}
        pendingAlertCount={pendingAlertCount}
      />

      <MobileSidebar
        open={mobileNavOpen}
        onOpenChange={setMobileNavOpen}
        activeSection={section}
        pendingAlertCount={pendingAlertCount}
      />

      <div className="lg:pl-[264px]">
        <AppHeader
          section={section}
          onNavigate={navigate}
          onOpenMenu={() => setMobileNavOpen(true)}
          onOpenPipelineTrace={() => setPipelineOpen(true)}
          account={
            auth.user
              ? {
                  name: auth.user.name,
                  email: auth.user.email,
                  role:
                    auth.memberships.find(
                      (membership) => membership.tenant.id === auth.activeTenant?.id,
                    )?.role.name ?? "Member",
                  workspace: auth.activeTenant?.name ?? "",
                }
              : undefined
          }
          memberships={auth.memberships}
          activeTenantId={auth.activeTenant?.id ?? null}
          onSelectTenant={auth.selectTenant}
          onLogout={API_MODE === "backend" ? auth.logout : undefined}
        />

        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8"
        >
          <motion.div
            key={section}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            {section === "overview" ? (
              <OverviewPage onNavigate={navigate} />
            ) : section === "conversations" || section === "alerts" ? (
              <ConversationsPage initialFilter={section === "alerts" ? "needs_review" : "all"} />
            ) : section === "leads" ? (
              <LeadsPage />
            ) : section === "knowledge" ? (
              <KnowledgeBasePage />
            ) : section === "accounts" ? (
              <EmailAccountsPage />
            ) : section === "agent" ? (
              <AgentConfigPage />
            ) : section === "analytics" ? (
              <AnalyticsPage />
            ) : section === "settings" ? (
              <SettingsPage />
            ) : (
              <OverviewPage onNavigate={navigate} />
            )}
          </motion.div>
        </main>
      </div>

      <PipelineTraceDrawer open={pipelineOpen} onOpenChange={setPipelineOpen} />
    </div>
  )
}

function AuthenticatedApp() {
  const auth = useAuth()

  if (API_MODE === "mock") {
    return (
      <DashboardProvider>
        <AppShell />
      </DashboardProvider>
    )
  }

  if (auth.status === "restoring") {
    return (
      <main className="grid min-h-svh place-items-center bg-background px-4">
        <p className="text-caption text-ink-soft" role="status">Restoring your session…</p>
      </main>
    )
  }

  if (!auth.user) return <AuthPage />
  if (!auth.activeTenant) return <TenantSelectionPage />

  return (
    <DashboardProvider key={auth.activeTenant.id}>
      <AppShell />
    </DashboardProvider>
  )
}

export default function App() {
  return (
    <TooltipProvider delayDuration={250}>
      <AuthProvider>
        <AuthenticatedApp />
      </AuthProvider>
    </TooltipProvider>
  )
}
