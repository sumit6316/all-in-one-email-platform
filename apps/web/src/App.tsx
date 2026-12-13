import { useEffect, useRef, useState } from "react"
import { motion, useReducedMotion } from "framer-motion"
import { AppHeader } from "@/components/layout/app-header"
import { DesktopSidebar, MobileSidebar } from "@/components/layout/app-sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { getNavItem } from "@/config/navigation"
import { useHashRoute } from "@/hooks/use-hash-route"
import { useDashboard } from "@/hooks/use-dashboard"
import { ModulePlaceholderPage } from "@/pages/module-placeholder-page"
import { OverviewPage } from "@/pages/overview-page"
import { DashboardProvider } from "@/providers/dashboard-provider"

function AppShell() {
  const { section, navigate } = useHashRoute()
  const { pendingAlertCount } = useDashboard()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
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
            ) : (
              <ModulePlaceholderPage section={section} onNavigate={navigate} />
            )}
          </motion.div>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <TooltipProvider delayDuration={250}>
      <DashboardProvider>
        <AppShell />
      </DashboardProvider>
    </TooltipProvider>
  )
}
