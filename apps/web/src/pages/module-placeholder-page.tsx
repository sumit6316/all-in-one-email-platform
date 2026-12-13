import { ArrowLeft, Blocks } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getNavItem, type SectionId } from "@/config/navigation"

interface ModulePlaceholderPageProps {
  section: SectionId
  onNavigate: (section: SectionId) => void
}

export function ModulePlaceholderPage({
  section,
  onNavigate,
}: ModulePlaceholderPageProps) {
  const item = getNavItem(section)
  const Icon = item.icon

  return (
    <div className="mx-auto max-w-[760px]">
      <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
        Workspace module
      </p>

      <div className="mt-2.5 flex items-center gap-3">
        <span
          className="grid size-10 shrink-0 place-items-center rounded-[9px] border border-line bg-card text-clay-strong"
          aria-hidden="true"
        >
          <Icon className="size-[19px]" strokeWidth={1.75} />
        </span>
        <h2 className="text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">
          {item.label}
        </h2>
      </div>

      <p className="mt-2.5 max-w-lg text-body leading-relaxed text-ink-soft">
        {item.description}
      </p>

      <div className="mt-7 overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <span
            className="grid size-10 place-items-center rounded-full border border-line bg-paper text-ink-soft"
            aria-hidden="true"
          >
            <Blocks className="size-[18px]" strokeWidth={1.75} />
          </span>
          <p className="mt-4 text-heading font-medium text-foreground">
            This module is still being built
          </p>
          <p className="mt-1.5 max-w-sm text-caption leading-relaxed text-ink-soft">
            The overview is the working module in this preview. This area will
            be enabled as its backend contract is confirmed.
          </p>
          <Button
            onClick={() => onNavigate("overview")}
            className="mt-5 h-9 gap-1.5 rounded-lg bg-ink px-3 text-caption text-primary-foreground hover:bg-ink/90"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
            Back to overview
          </Button>
        </div>

        <div className="flex items-center justify-between border-t border-line bg-paper/60 px-4 py-2.5 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
          <span>Relay · {item.label}</span>
          <span>Preview build</span>
        </div>
      </div>
    </div>
  )
}
