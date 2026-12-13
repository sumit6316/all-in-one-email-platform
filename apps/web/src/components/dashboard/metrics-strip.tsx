import { ArrowDownRight, ArrowUpRight, Clock3 } from "lucide-react"
import { Sparkline } from "@/components/common/sparkline"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { DashboardMetric } from "@/types/dashboard"

interface MetricsStripProps {
  metrics: DashboardMetric[]
}

const valueToneClasses = {
  ink: "text-foreground",
  sage: "text-foreground",
  gold: "text-gold-strong",
  clay: "text-clay-strong",
}

export function MetricsStrip({ metrics }: MetricsStripProps) {
  return (
    <section
      aria-labelledby="key-metrics-heading"
      className="overflow-hidden rounded-[10px] border border-line bg-card"
    >
      <h2 id="key-metrics-heading" className="sr-only">
        Key metrics
      </h2>
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric, index) => {
          const TrendIcon =
            metric.trend.direction === "up"
              ? ArrowUpRight
              : metric.trend.direction === "down"
                ? ArrowDownRight
                : Clock3

          return (
            <div
              key={metric.id}
              className={cn(
                "relative p-4 sm:p-5",
                index % 2 !== 0 && "border-l border-line",
                index >= 2 && "border-t border-line lg:border-t-0",
                index % 4 !== 0 && "lg:border-l lg:border-line",
              )}
            >
              <dt>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-caption font-medium text-ink-soft">
                    {metric.label}
                  </span>
                  <Sparkline values={metric.sparkline} tone={metric.tone} />
                </div>
              </dt>
              <dd className="mt-2.5">
                <span
                  className={cn(
                    "block text-[32px] leading-none font-medium tracking-[-0.045em] tabular-nums sm:text-[34px]",
                    valueToneClasses[metric.tone],
                  )}
                >
                  {formatNumber(metric.value)}
                </span>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta">
                  <span
                    className={cn(
                      "inline-flex items-center gap-0.5 font-medium",
                      metric.trend.direction === "up"
                        ? "text-sage-strong"
                        : metric.trend.direction === "down"
                          ? "text-clay-strong"
                          : "text-gold-strong",
                    )}
                  >
                    <TrendIcon
                      className="size-3"
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                    {metric.trend.value}
                  </span>
                  <span className="text-ink-muted">{metric.trend.label}</span>
                </div>
              </dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}
