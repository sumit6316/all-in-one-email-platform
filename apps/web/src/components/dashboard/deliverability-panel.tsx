import { Check, MailCheck, ShieldCheck } from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Panel } from "@/components/common/panel"
import { StatusDot } from "@/components/common/status-dot"
import { cn } from "@/lib/utils"
import type { DeliverabilitySummary } from "@/types/dashboard"

interface DeliverabilityPanelProps {
  deliverability: DeliverabilitySummary
}

export function DeliverabilityPanel({
  deliverability,
}: DeliverabilityPanelProps) {
  const isHealthy =
    deliverability.totalDomains > 0 &&
    deliverability.healthyDomains === deliverability.totalDomains

  return (
    <Panel
      title="Deliverability"
      action={
        deliverability.totalDomains > 0 ? (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-[4px] px-2 py-1 text-label font-medium",
              isHealthy
                ? "bg-sage-soft text-sage-strong"
                : "bg-gold-soft text-gold-strong",
            )}
          >
            <StatusDot tone={isHealthy ? "sage" : "gold"} />
            {isHealthy ? "Healthy" : "Attention"}
          </span>
        ) : null
      }
    >
      {deliverability.totalDomains === 0 ? (
        <EmptyState
          icon={MailCheck}
          title="No sending domains yet"
          description="Connect a domain to start monitoring inbox placement and authentication health."
          className="py-8"
        />
      ) : (
        <div className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-metric leading-none font-medium tracking-[-0.045em] tabular-nums text-foreground">
                {deliverability.inboxRate.toFixed(1)}%
              </p>
              <p className="mt-1.5 text-caption text-ink-soft">
                Inbox placement
              </p>
            </div>
            <span className="font-mono text-meta text-ink-muted">7 days</span>
          </div>

          <div className="mt-4 border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
                Sending domains
              </span>
              <span className="text-meta tabular-nums text-ink-muted">
                {deliverability.healthyDomains}/{deliverability.totalDomains}{" "}
                healthy
              </span>
            </div>
            <ul className="space-y-1.5">
              {deliverability.domains.map((domain) => (
                <li
                  key={domain.name}
                  className="flex items-center gap-2 text-caption"
                >
                  <StatusDot
                    tone={domain.healthy ? "sage" : "gold"}
                    className="size-1.5"
                  />
                  <span className="truncate font-mono text-foreground">
                    {domain.name}
                  </span>
                  {domain.healthy && (
                    <Check
                      className="ml-auto size-3 text-sage-strong"
                      strokeWidth={2}
                      aria-label="Healthy"
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>

          <p className="mt-3.5 flex items-start gap-1.5 text-meta leading-relaxed text-ink-soft">
            <ShieldCheck
              className="mt-px size-3.5 shrink-0 text-sage-strong"
              strokeWidth={1.9}
              aria-hidden="true"
            />
            {deliverability.note}
          </p>
        </div>
      )}
    </Panel>
  )
}
