import { Radio } from "lucide-react"
import { useDashboard } from "@/hooks/use-dashboard"
import { API_MODE } from "@/services/api"

export function SettingsPage() {
  const { pipelineConnectionStatus } = useDashboard()
  const dailyCap: number | null = null

  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Agent module</p>
        <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">Settings</h2>
        <p className="mt-2 max-w-2xl text-body leading-relaxed text-ink-soft">Workspace connection and system summary (read-only).</p>
      </div>

      <div className="max-w-xl overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="border-b border-line px-5 py-4">
          <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-foreground">System / connection summary</h3>
          <p className="mt-1 text-caption text-ink-soft">Operational status for the current frontend session.</p>
        </div>
        <dl className="divide-y divide-line">
          <div className="flex items-center justify-between gap-4 px-5 py-3">
            <dt className="text-caption text-ink-soft">Active API mode</dt>
            <dd className="text-caption font-medium text-foreground">{API_MODE === "backend" ? "Connected Backend (configured)" : "Mock mode"}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-3">
            <dt className="text-caption text-ink-soft">SSE connection status</dt>
            <dd className="inline-flex items-center gap-1.5 text-caption font-medium text-foreground"><Radio className="size-3.5 text-ink-muted" aria-hidden="true" />{pipelineConnectionStatus}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-3">
            <dt className="text-caption text-ink-soft">Daily sending cap</dt>
            <dd className="text-caption font-medium text-foreground">{typeof dailyCap === "number" ? dailyCap : "Not exposed by backend / not configured"}</dd>
          </div>
        </dl>
      </div>
    </div>
  )
}
