import { cn } from "@/lib/utils"
import type { MetricTone } from "@/types/dashboard"

const toneClasses: Record<MetricTone, string> = {
  ink: "text-ink/35",
  sage: "text-sage",
  gold: "text-gold",
  clay: "text-clay",
}

interface SparklineProps {
  values: number[]
  tone?: MetricTone
  className?: string
}

export function Sparkline({ values, tone = "ink", className }: SparklineProps) {
  if (values.length < 2) {
    return <span className={cn("block h-[22px] w-16", className)} aria-hidden="true" />
  }

  const width = 64
  const height = 22
  const padding = 2.5
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1

  const points = values.map((value, index) => {
    const x = padding + (index / (values.length - 1)) * (width - padding * 2)
    const y = height - padding - ((value - min) / range) * (height - padding * 2)

    return [x, y] as const
  })

  const path = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ")
  const lastPoint = points[points.length - 1]

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("h-[22px] w-16 shrink-0", toneClasses[tone], className)}
      fill="none"
      aria-hidden="true"
    >
      <polyline
        points={path}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={lastPoint[0]}
        cy={lastPoint[1]}
        r="1.9"
        fill="currentColor"
      />
    </svg>
  )
}
